import type { AgendaBlock, CalendarEventWithList, TaskOccurrence, TaskWithList } from '@/types'
import { AGENDA_SLOT_MINUTES, dayBounds, MINUTE, SLOT_MINUTES } from './agenda.ts'
import { isTaskDeadlineOverdue } from './calendar-items.ts'
import { addCalendarDays } from './today.ts'

type Interval = { start: number; end: number }
export type TimelineActivity = Interval & (
  | { kind: 'event'; id: string; event: CalendarEventWithList }
  | { kind: 'task'; id: string; block: AgendaBlock }
)
export type TimelineGap = Interval & { kind: 'gap' }
export type TimelineSegment = TimelineGap | (Interval & { kind: 'busy'; activities: TimelineActivity[] })
type TimelineScale = Array<{ instant: number; fraction: number }>
export type TimelineBox = { top: number; height: number; scale?: TimelineScale }

export function projectHomeTimeline(day: string, events: CalendarEventWithList[], blocks: AgendaBlock[]) {
  const { start, end } = dayBounds(day)
  const allDay = events.filter(event => event.all_day && event.starts_on && event.ends_on &&
    event.starts_on <= day && event.ends_on > day)

  const activities: TimelineActivity[] = []
  for (const event of events) {
    if (event.all_day || !event.starts_at) continue
    const startsAt = Date.parse(event.starts_at)
    const endsAt = event.ends_at ? Date.parse(event.ends_at) : startsAt
    if (startsAt >= end || endsAt < start || (endsAt === start && startsAt < start)) continue
    if (!Number.isFinite(startsAt) || !Number.isFinite(endsAt) || endsAt < startsAt) continue
    activities.push({
      kind: 'event', id: 'event:' + event.id, event,
      start: Math.max(start, startsAt), end: Math.min(end, endsAt),
    })
  }
  for (const block of blocks) {
    if (block.status === 'skipped' || block.occurrence?.cancelled || block.occurrence?.skipped) continue
    const startsAt = Date.parse(block.starts_at)
    const endsAt = block.ends_at ? Date.parse(block.ends_at) : startsAt + SLOT_MINUTES * MINUTE
    const clippedStart = Math.max(start, startsAt)
    const clippedEnd = Math.min(end, endsAt)
    if (!(clippedStart < clippedEnd)) continue
    activities.push({
      kind: 'task', id: 'task:' + (block.id ?? block.task_id + ':' + block.starts_at), block,
      start: clippedStart, end: clippedEnd,
    })
  }
  activities.sort((a, b) => a.start - b.start || b.end - a.end)

  const segments: TimelineSegment[] = []
  let cursor = start
  let group: Extract<TimelineSegment, { kind: 'busy' }> | undefined
  for (const activity of activities) {
    if (group && activity.start < group.end) {
      group.activities.push(activity)
      group.end = Math.max(group.end, activity.end)
    } else {
      if (activity.start > cursor) segments.push({ kind: 'gap', start: cursor, end: activity.start })
      group = { kind: 'busy', start: activity.start, end: activity.end, activities: [activity] }
      segments.push(group)
    }
    cursor = group.end
  }
  if (cursor < end) segments.push({ kind: 'gap', start: cursor, end })

  return { allDay, activities, segments }
}

export function timelineLastEnding(activities: readonly TimelineActivity[]) {
  return activities.reduce((latest, activity) => activity.end > latest.end ? activity : latest)
}

export function timelineThreadNeighbors(segments: readonly TimelineSegment[], index: number) {
  const previous = segments[index - 1]
  const next = segments[index + 1]
  return {
    from: previous?.kind === 'busy' ? timelineLastEnding(previous.activities) : undefined,
    to: next?.kind === 'busy' ? next.activities[0] : undefined,
  }
}

function timelineActivitiesOverlap(a: Interval, b: Interval) {
  return (a.start < b.end && b.start < a.end) || a.start === b.start
}

/** Allocate lanes for one occupied period, then expand each card into clear lanes to its right. */
export function layoutTimelineOverlap(segment: Extract<TimelineSegment, { kind: 'busy' }>) {
  const lanes: TimelineActivity[][] = []
  const columns = segment.activities.map(activity => {
    const available = lanes.findIndex(lane => !timelineActivitiesOverlap(lane.at(-1)!, activity))
    const column = available < 0 ? lanes.length : available
    ;(lanes[column] ??= []).push(activity)
    return { activity, column }
  })
  const duration = segment.end - segment.start
  const minCardHeight = 74
  const shortest = Math.min(...segment.activities.map(activity => activity.end - activity.start))
  const height = Math.max(timelineCardHeight(duration), Math.min(640, shortest > 0 ? duration / shortest * minCardHeight : 0))
  const cards = columns.map(({ activity, column }) => {
    let span = 1
    while (column + span < lanes.length && !lanes[column + span].some(other => timelineActivitiesOverlap(other, activity))) span++
    return {
      activity, column, span,
      top: duration ? (activity.start - segment.start) / duration : 0,
      height: duration ? (activity.end - activity.start) / duration : 0,
    }
  })
  const readable = shortest > 0 && shortest / duration * height >= minCardHeight - 0.01
  const fitted = readable ? undefined : fitOverlapCards(segment, cards, minCardHeight)
  return { cards, columns: lanes.length, height, readable, fitted }
}

type OverlapCard = { activity: TimelineActivity; column: number; span: number; top: number; height: number }

function fitOverlapCards(segment: Extract<TimelineSegment, { kind: 'busy' }>, cards: OverlapCard[], minHeight: number) {
  const endingAt = new Map<number, TimelineActivity[]>()
  const instants = new Set([segment.start, segment.end])
  for (const { activity } of cards) {
    instants.add(activity.start)
    instants.add(activity.end)
    const ending = endingAt.get(activity.end) ?? []
    ending.push(activity)
    endingAt.set(activity.end, ending)
  }
  const starts = new Map<number, number>()
  const ends = new Map<number, number>()
  const scale: TimelineScale = []
  const duration = segment.end - segment.start
  const pixelsPerMs = duration ? timelineCardHeight(duration) / duration : 0
  let previous = segment.start
  let offset = 0
  for (const instant of [...instants].sort((a, b) => a - b)) {
    offset += (instant - previous) * pixelsPerMs
    const ending = endingAt.get(instant) ?? []
    for (const activity of ending) {
      if (activity.start < instant) offset = Math.max(offset, starts.get(activity.start)! + minHeight)
    }
    starts.set(instant, offset)
    scale.push({ instant, fraction: offset })
    // A point commitment gets a readable slot without consuming any scheduled time.
    if (ending.some(activity => activity.start === instant)) {
      offset += minHeight
      scale.push({ instant, fraction: offset })
    }
    ends.set(instant, offset)
    previous = instant
  }
  return {
    height: offset,
    scale: scale.map(({ instant, fraction }) => ({ instant, fraction: fraction / offset })),
    cards: cards.map(card => {
      const { start, end } = card.activity
      const top = starts.get(start)!
      const bottom = start === end ? ends.get(end)! : starts.get(end)!
      return { ...card, top: top / offset, height: (bottom - top) / offset }
    }),
  }
}

export function timelineAvailableGap(gap: TimelineGap, now: number | null): TimelineGap {
  return now !== null && gap.start < now && now < gap.end ? { ...gap, start: now } : gap
}

export function timelineThreadHeight(ms: number) {
  const minutes = Number.isFinite(ms) ? Math.max(0, ms / MINUTE) : 0
  return minutes === 0 ? 12 : 32 + 76 * (1 - Math.exp(-Math.sqrt(minutes / 90)))
}

export function homeTimelineWeek(day: string, firstDay: number) {
  const weekday = new Date(day + 'T12:00:00').getDay()
  const offset = (weekday - firstDay + 7) % 7
  return Array.from({ length: 7 }, (_, index) => addCalendarDays(day, index - offset))
}

export function slotInGap(gap: TimelineGap, preferredStart: number, duration?: number) {
  const minimum = Math.max(SLOT_MINUTES * MINUTE, duration ?? 0)
  const step = 5 * MINUTE
  const earliest = Math.max(gap.start, preferredStart)
  if (gap.end - earliest < minimum) return null
  const rounded = Math.ceil(earliest / step) * step
  const start = gap.end - rounded >= minimum ? rounded : earliest
  return { start, end: Math.min(gap.end, start + (duration ?? AGENDA_SLOT_MINUTES * MINUTE)) }
}

export type DayTask = { task: TaskWithList; occurrence?: TaskOccurrence }
export type TaskPlanning = { task: TaskWithList; days: string[]; sessionOccurrences: Array<string | null> }

export function projectHomeTasks(
  day: string,
  planning: TaskPlanning[],
  occurrences: TaskOccurrence[],
  activities: TimelineActivity[],
  now: Date,
) {
  const occurrenceByTask = new Map(occurrences.map(occurrence => [occurrence.task_id, occurrence]))
  const blockedTasks = new Set(activities.flatMap(activity =>
    activity.kind === 'task' ? [activity.block.task_id] : [],
  ))
  const anytime: DayTask[] = []
  const unscheduled: DayTask[] = []
  const overdue: DayTask[] = []
  for (const { task, days, sessionOccurrences } of planning) {
    if (task.stashed || blockedTasks.has(task.id)) continue
    const occurrence = occurrenceByTask.get(task.id)
    if (occurrence && sessionOccurrences.includes(occurrence.id)) continue
    const plannedForDay = days.includes(day) || task.due_date === day || occurrence
    if (plannedForDay) {
      anytime.push({ task: occurrence ? { ...task, completed: occurrence.completed } : task, occurrence })
    } else if (task.completed || task.recurrence_rule) {
      continue
    } else if (isTaskDeadlineOverdue(task, now)) {
      overdue.push({ task })
    } else if (!days.length && !sessionOccurrences.length) {
      unscheduled.push({ task })
    }
  }
  return { anytime, unscheduled, overdue }
}

function rootMinutes(ms: number) {
  return Number.isFinite(ms) ? Math.sqrt(Math.max(0, ms / MINUTE)) : 0
}

export function timelineActivityHeight(ms: number) {
  return Math.max(34, 34 + 4.2 * (rootMinutes(ms) - Math.sqrt(5)))
}

const timelineCardSizes = [[0, 38], [15, 42], [30, 50], [60, 64], [120, 100], [240, 144], [480, 180]] as const

export function timelineCardHeight(ms: number) {
  const minutes = Number.isFinite(ms) ? Math.max(0, ms / MINUTE) : 0
  const upper = timelineCardSizes.findIndex(([duration]) => duration >= minutes)
  if (upper === 0) return timelineCardSizes[0][1]
  if (upper === -1) return timelineCardSizes[timelineCardSizes.length - 1][1]
  const [from, min] = timelineCardSizes[upper - 1]
  const [to, max] = timelineCardSizes[upper]
  const progress = (minutes - from) / (to - from)
  return min + (max - min) * progress ** 2 * (3 - 2 * progress)
}

export function timelineGapHeight(ms: number) {
  return Math.max(20, 10 + 4.2 * rootMinutes(ms))
}

export function timelinePosition(
  instant: number,
  segments: TimelineSegment[],
  geometry: TimelineBox[],
) {
  const pointIndex = segments.findIndex(({ start, end }) => start === end && start === instant)
  if (pointIndex >= 0) {
    const pointBox = geometry[pointIndex]
    return pointBox ? pointBox.top + pointBox.height / 2 : undefined
  }
  const index = segments.findIndex(({ start, end }) => start <= instant && instant < end)
  if (index >= 0) {
    const segment = segments[index]
    const box = geometry[index]
    if (!segment || !box) return undefined
    if (box.scale?.[0]?.instant === segment.start && box.scale.at(-1)?.instant === segment.end) {
      const next = box.scale.findIndex(stop => stop.instant >= instant)
      const stop = box.scale[next]
      if (stop.instant === instant) {
        const after = box.scale[next + 1]
        const fraction = after?.instant === instant ? (stop.fraction + after.fraction) / 2 : stop.fraction
        return box.top + box.height * fraction
      }
      const previous = box.scale[next - 1]
      return timelinePositionForRange(instant, previous.instant, stop.instant,
        box.top + box.height * previous.fraction, box.height * (stop.fraction - previous.fraction))
    }
    return timelinePositionForRange(instant, segment.start, segment.end, box.top, box.height)
  }

  const lastIndex = segments.length - 1
  const lastSegment = segments[lastIndex]
  const lastBox = geometry[lastIndex]
  if (lastSegment && lastBox && instant === lastSegment.end) {
    return timelinePositionForRange(instant, lastSegment.start, lastSegment.end, lastBox.top, lastBox.height)
  }
  return undefined
}

export function timelineScrollMapping(
  day: Interval,
  segments: TimelineSegment[],
  geometry: TimelineBox[],
  trackOffset: number,
  maxScroll: number,
) {
  return {
    instantAtScrollOffset(scrollTop: number) {
      return timelineInstantAtPosition(scrollTop - trackOffset, segments, geometry)
    },
    scrollTopForInstant(instant: number, viewportOffset = 0) {
      if (instant === day.start && viewportOffset === 0) return 0
      const position = timelinePosition(instant, segments, geometry)
      if (position === undefined) return undefined
      return Math.max(0, Math.min(maxScroll, trackOffset + position - viewportOffset))
    },
  }
}

/** Map a time through the actual rendered box for a time range. */
export function timelinePositionForRange(instant: number, start: number, end: number, top: number, height: number) {
  if (height <= 0) return undefined
  if (end <= start) return top + height / 2
  const progress = Math.max(0, Math.min(1, (instant - start) / (end - start)))
  return top + height * progress
}

export function timelineDayClock(clock: number, { start, end }: Interval) {
  const pastDay = clock >= end
  const now = clock >= start && !pastDay ? clock : null
  return { now, pastDay }
}

/** Inverse of timelinePositionForRange, using the same rendered range box. */
export function timelineInstantAtRangePosition(position: number, start: number, end: number, top: number, height: number, clamp = true) {
  if (height <= 0) return undefined
  if (end <= start) return start
  const rawProgress = (position - top) / height
  const progress = clamp ? Math.max(0, Math.min(1, rawProgress)) : rawProgress
  return start + (end - start) * progress
}

/** Convert a rendered track offset back to an instant using the same segment geometry. */
export function timelineInstantAtPosition(
  position: number,
  segments: TimelineSegment[],
  geometry: TimelineBox[],
) {
  if (!segments.length || segments.length !== geometry.length) return undefined

  let index = geometry.findIndex((box, candidate) => {
    const segment = segments[candidate]
    return Boolean(segment && position >= box.top && position <= box.top + box.height)
  })
  if (index < 0) {
    let distance = Number.POSITIVE_INFINITY
    geometry.forEach((box, candidate) => {
      const nextDistance = position < box.top
        ? box.top - position
        : position - (box.top + box.height)
      if (nextDistance < distance) {
        distance = nextDistance
        index = candidate
      }
    })
  }

  const segment = segments[index]
  const box = geometry[index]
  if (!segment || !box) return undefined
  if (box.height > 0 && box.scale?.[0]?.instant === segment.start && box.scale.at(-1)?.instant === segment.end) {
    const fraction = (position - box.top) / box.height
    if (fraction <= 0) return segment.start
    if (fraction >= 1) return segment.end
    const next = box.scale.findIndex(stop => stop.fraction >= fraction)
    const previous = box.scale[next - 1]
    const stop = box.scale[next]
    return timelineInstantAtRangePosition(fraction, previous.instant, stop.instant,
      previous.fraction, stop.fraction - previous.fraction)
  }
  return timelineInstantAtRangePosition(position, segment.start, segment.end, box.top, box.height)
}

/** Keep a gesture's snapped anchor stable after its rendered segment expands. */
export function timelineInstantFromAnchor(
  anchor: number,
  positionDelta: number,
  segmentStart: number,
  segmentEnd: number,
  renderedHeight: number,
) {
  if (renderedHeight <= 0 || segmentEnd <= segmentStart) return undefined
  const anchorOffset = (anchor - segmentStart) / (segmentEnd - segmentStart) * renderedHeight
  const progress = Math.max(0, Math.min(1, (anchorOffset + positionDelta) / renderedHeight))
  return segmentStart + (segmentEnd - segmentStart) * progress
}

export function snapTimelineInstant(instant: number, stepMinutes = 5) {
  const step = Math.max(1, stepMinutes) * MINUTE
  return Math.round(instant / step) * step
}

export const TIMELINE_DRAG_THRESHOLD = 5

export function timelineGestureActivated(distance: number, threshold = TIMELINE_DRAG_THRESHOLD) {
  return Math.abs(distance) >= threshold
}

export function timelineCreationDefaultDuration(kind: 'event' | 'task') {
  return (kind === 'event' ? 15 : 5) * MINUTE
}

export function timelineDurationAfterKindSwitch(currentDuration: number, nextKind: 'event' | 'task', durationTouched: boolean) {
  return durationTouched ? currentDuration : timelineCreationDefaultDuration(nextKind)
}

export function timelineCaptureSlot(
  gap: Interval,
  kind: 'event' | 'task',
  preferredStart = gap.start,
  duration = timelineCreationDefaultDuration(kind),
): Interval | null {
  const length = gap.end - gap.start
  const minimum = kind === 'task' ? MINUTE : Math.min(MINUTE, length)
  if (length <= 0 || length < minimum) return null
  const start = Math.max(gap.start, Math.min(gap.end - minimum, preferredStart))
  return { start, end: Math.min(gap.end, start + Math.max(minimum, duration)) }
}

export function timelineResizeRange(
  start: number,
  end: number,
  edge: 'start' | 'end',
  instant: number,
  stepMinutes = 5,
) {
  const snapped = snapTimelineInstant(instant, stepMinutes)
  const minimum = Math.min(Math.max(1, stepMinutes) * MINUTE, Math.max(0, end - start))
  if (edge === 'start') return { start: Math.min(snapped, end - minimum), end }
  return { start, end: Math.max(snapped, start + minimum) }
}

export function timelineDragRange(
  anchor: number,
  current: number,
  stepMinutes = 5,
) {
  const step = Math.max(1, stepMinutes) * MINUTE
  const snappedAnchor = snapTimelineInstant(anchor, stepMinutes)
  if (Math.abs(current - anchor) < step / 2) {
    return { start: snappedAnchor, end: snappedAnchor + step }
  }
  const snappedCurrent = snapTimelineInstant(current, stepMinutes)
  const start = Math.min(snappedAnchor, snappedCurrent)
  const end = Math.max(snappedAnchor, snappedCurrent)
  return end - start >= step ? { start, end } : { start, end: start + step }
}

export function timelineMoveRange(start: number, end: number, targetStart: number, stepMinutes = 5) {
  const nextStart = snapTimelineInstant(targetStart, stepMinutes)
  return { start: nextStart, end: nextStart + Math.max(0, end - start) }
}

export function timelinePointerOffset(position: number, top: number, height: number, duration: number) {
  if (height <= 0) return duration / 2
  const progress = Math.max(0, Math.min(1, (position - top) / height))
  return duration * progress
}

export function timelineDropAction(sourceKind: string | undefined, targetKind: string | undefined) {
  if (sourceKind === 'timeline-session' && targetKind === 'timeline-anytime') return 'move-to-anytime'
  if ((sourceKind === 'timeline-session' || sourceKind === 'task') && targetKind === 'timeline-unscheduled') return 'move-to-unscheduled'
  if ((sourceKind === 'timeline-session' || sourceKind === 'timeline-event' || sourceKind === 'task')
    && (targetKind === 'timeline-gap' || targetKind === 'timeline-track')) return 'schedule'
  return null
}

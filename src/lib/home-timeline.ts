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

const activitySize = [[0, 36], [15, 40], [30, 48], [60, 64], [120, 100], [240, 144], [480, 180]] as const
const gapSize = [[0, 20], [5, 20], [15, 24], [30, 30], [60, 36], [120, 40], [240, 44], [480, 48]] as const

function interpolatedHeight(ms: number, scale: ReadonlyArray<readonly [number, number]>) {
  const minutes = Math.max(0, ms / MINUTE)
  const upper = scale.findIndex(([duration]) => duration >= minutes)
  if (upper === 0) return scale[0][1]
  if (upper === -1) return scale[scale.length - 1][1]
  const [from, min] = scale[upper - 1]
  const [to, max] = scale[upper]
  const progress = (minutes - from) / (to - from)
  return min + (max - min) * progress ** 2 * (3 - 2 * progress)
}

export function timelineActivityHeight(ms: number) {
  return interpolatedHeight(ms, activitySize)
}

export function timelineGapHeight(ms: number) {
  return interpolatedHeight(ms, gapSize)
}

export function timelinePosition(
  instant: number,
  segments: TimelineSegment[],
  geometry: Array<{ top: number; height: number }>,
) {
  const index = segments.findIndex(({ start, end }) => start <= instant && instant < end)
  const segment = segments[index]
  const box = geometry[index]
  if (!segment || !box) return undefined
  return box.top + box.height * (instant - segment.start) / (segment.end - segment.start)
}

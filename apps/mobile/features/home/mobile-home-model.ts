import type { AgendaBlock, TaskOccurrence, TaskWithList } from '@planomy/types'
import {
  generateOccurrenceDateKeys,
  recurringSessionTimes,
} from '../../../../src/lib/recurrence.ts'
import { localTimeCandidates, MINUTE } from '../../../../src/lib/agenda.ts'
import { addCalendarDays, localDateKey } from '../../../../src/lib/today.ts'
import {
  projectHomeTasks,
  projectHomeTimeline,
  slotInGap,
  type TaskPlanning,
  type TimelineGap,
  type TimelineSegment,
} from '../../../../src/lib/home-timeline.ts'
import type { HomeSnapshot } from './model'

/** Keep the original interval for the active gap so capture and the scrubber share its bounds. */
export function remainingTimeline(segments: TimelineSegment[], now: number): TimelineSegment[] {
  return segments.flatMap((segment): TimelineSegment[] => {
    if (segment.kind === 'gap') return segment.end > now ? [segment] : []
    const activities = segment.activities.filter((item) => item.end > now || item.start >= now)
    if (!activities.length) return []
    if (activities.length === segment.activities.length) return [segment]
    return [{ ...segment, start: activities[0].start, activities }]
  })
}

export function todayCaptureSlot(gap: TimelineGap, day: string, now: number | null) {
  const current = now !== null && gap.start <= now && now < gap.end
  const availableFrom = current ? now : gap.start
  const morning = new Date(`${day}T09:00:00`).getTime()
  const preferred = !current && gap.start <= morning && morning < gap.end ? morning : availableFrom
  // Free intervals shorter than a scheduling block can still hold a short event or a task due time.
  return slotInGap(gap, preferred) ?? slotInGap(gap, availableFrom) ??
    (gap.end - availableFrom >= MINUTE ? { start: availableFrom, end: gap.end } : null)
}

function occurrenceForDay(task: TaskWithList, day: string, occurrences: TaskOccurrence[]) {
  const existing = occurrences.find((item) => item.task_id === task.id && item.occurrence_date === day)
  if (existing || !task.recurrence_rule || !generateOccurrenceDateKeys(task.recurrence_rule, day, addCalendarDays(day, 1)).includes(day)) return existing
  return {
    id: `projected:${task.id}:${day}`,
    task_id: task.id,
    user_id: task.user_id,
    occurrence_date: day,
    completed: false,
    skipped: false,
    cancelled: false,
    override_data: null,
    created_at: '',
    updated_at: '',
  } satisfies TaskOccurrence
}

function effectiveTask(task: TaskWithList, occurrence: TaskOccurrence | undefined) {
  const override = occurrence?.override_data
  return occurrence ? {
    ...task,
    ...(override ? {
      title: override.title ?? task.title,
      notes: override.notes ?? task.notes,
      list_id: override.listId ?? task.list_id,
      category_id: override.categoryId ?? task.category_id,
      due_date: override.dueDate ?? task.due_date,
      due_time: override.dueTime ?? task.due_time,
    } : {}),
    completed: occurrence.completed,
  } : task
}

function projectedBlocks(day: string, snapshot: HomeSnapshot) {
  const occurrences = snapshot.currentOccurrences.filter((item) => item.occurrence_date === day)
  const blocks = snapshot.scheduledBlocks.filter((block) => block.status !== 'skipped')
  const scheduledTaskIds = new Set(blocks.filter((block) => localDateKey(new Date(block.starts_at)) === day).map((block) => block.task_id))
  const projected: AgendaBlock[] = []
  const dayOccurrences = [...occurrences]

  for (const task of snapshot.tasks) {
    if (!task.recurrence_rule || task.stashed) continue
    if (!generateOccurrenceDateKeys(task.recurrence_rule, day, addCalendarDays(day, 1)).includes(day)) continue
    const occurrence = occurrenceForDay(task, day, dayOccurrences)
    if (!occurrence || occurrence.cancelled || occurrence.skipped) continue
    if (!dayOccurrences.some((item) => item.id === occurrence.id)) dayOccurrences.push(occurrence)
    const sessions = recurringSessionTimes(task.recurrence_rule, day)
    for (const session of occurrence.completed ? [] : sessions) {
      // A persisted skipped block is an intentional Anytime choice, while an absent block
      // may simply be an unmaterialized session for a generated occurrence.
      const materialized = snapshot.scheduledBlocks.some((block) => block.occurrence_id === occurrence.id && block.session_index === session.sessionIndex)
      if (materialized) continue
      projected.push({
        id: `projected-session:${task.id}:${day}:${session.sessionIndex}`,
        user_id: task.user_id,
        task_id: task.id,
        occurrence_id: occurrence.id,
        session_index: session.sessionIndex,
        starts_at: session.startsAt,
        ends_at: session.endsAt,
        status: 'scheduled',
        is_override: false,
        task: effectiveTask(task, occurrence),
        occurrence,
      })
      scheduledTaskIds.add(task.id)
    }
  }

  for (const task of snapshot.tasks) {
    if (!task.due_time || task.stashed || scheduledTaskIds.has(task.id)) continue
    const occurrence = task.recurrence_rule ? occurrenceForDay(task, day, occurrences) : undefined
    const resolvedTask = effectiveTask(task, occurrence)
    if (resolvedTask.due_date !== day || !resolvedTask.due_time) continue
    const [hour, minute] = resolvedTask.due_time.slice(0, 5).split(':').map(Number)
    const dueClock = `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`
    const start = localTimeCandidates(day, dueClock)[0]
    if (start === undefined) continue
    projected.push({
      id: `deadline:${task.id}:${day}`,
      user_id: task.user_id,
      task_id: task.id,
      occurrence_id: occurrence?.id ?? null,
      starts_at: new Date(start).toISOString(),
      ends_at: new Date(start + 60_000).toISOString(),
      status: 'scheduled',
      is_override: false,
      task: resolvedTask,
      occurrence: occurrence ?? null,
    })
  }

  return { blocks: [...blocks, ...projected], occurrences: dayOccurrences }
}

export function projectMobileHomeDay(day: string, snapshot: HomeSnapshot, now: Date) {
  const { blocks, occurrences } = projectedBlocks(day, snapshot)
  const timeline = projectHomeTimeline(day, snapshot.upcomingEvents, blocks)
  const planning: TaskPlanning[] = snapshot.tasks.map((task) => ({
    task,
    days: snapshot.dailySelections.filter((selection) => selection.task_id === task.id).map((selection) => selection.selected_date),
    sessionOccurrences: blocks.filter((block) => block.task_id === task.id).map((block) => block.occurrence_id ?? null),
  }))
  const tasks = projectHomeTasks(day, planning, occurrences, timeline.activities, now)
  return { timeline, tasks }
}


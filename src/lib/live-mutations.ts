import type { ItemColorSource, ListColor } from './list-colors'
import type { AgendaBlock, CalendarEventWithList, Category, CategorySummary, ListSummary, TaskWithList } from '@/types'
import { localDateAndTime } from './events.ts'
import { addCalendarDays } from './today.ts'
import { zonedDateTimeToInstant } from './recurrence.ts'

export type LiveMutationPhase = 'optimistic' | 'committed' | 'rollback'

export type ListMutation = {
  listId: string
  color?: ListColor
  title?: string
  emoji?: string | null
  phase?: LiveMutationPhase
}

export type TaskVisualMutation = {
  taskId: string
  operation?: 'upsert' | 'delete'
  task?: TaskWithList
  patch?: Partial<TaskWithList>
  listId?: string | null
  categoryId?: string | null
  category?: CategorySummary | null
  day?: string
  days?: string[]
  selected?: boolean
  focused?: boolean
  occurrenceId?: string | null
  scope?: 'this' | 'following' | 'all'
  phase?: LiveMutationPhase
}

export type EventVisualMutation = {
  eventId: string
  operation?: 'upsert' | 'delete'
  event?: CalendarEventWithList
  patch?: Partial<CalendarEventWithList>
  sourceEventId?: string
  occurrenceKey?: string | null
  listId?: string | null
  categoryId?: string | null
  category?: CategorySummary | null
  color?: ListColor | null
  colorSource?: ItemColorSource | null
  showInUpcoming?: boolean
  showInList?: boolean
  scope?: 'this' | 'following' | 'all'
  timing?: {
    allDay: boolean
    sourceStartsAt?: string | null
    sourceStartsOn?: string | null
    startsAt?: string | null
    endsAt?: string | null
    startsOn?: string | null
    endsOn?: string | null
  }
  phase?: LiveMutationPhase
}

export type CategoryVisualMutation = {
  categoryId: string
  listId: string
  color?: ListColor | null
  phase?: LiveMutationPhase
}

export function applyListMutationToList<T extends ListSummary>(
  list: T,
  change: ListMutation,
): T {
  if (list.id !== change.listId) return list

  return {
    ...list,
    ...(change.color !== undefined ? { color: change.color } : {}),
    ...(change.title !== undefined ? { title: change.title } : {}),
    ...(change.emoji !== undefined ? { emoji: change.emoji } : {}),
  }
}

export function applyListMutationToTask(
  task: TaskWithList,
  change: ListMutation,
): TaskWithList {
  if (task.list_id !== change.listId || !task.list) return task

  return {
    ...task,
    list: applyListMutationToList(task.list, change),
  }
}

export function applyListMutationToEvent(
  event: CalendarEventWithList,
  change: ListMutation,
): CalendarEventWithList {
  if (event.list_id !== change.listId || !event.list) return event

  return {
    ...event,
    list: applyListMutationToList(event.list, change),
  }
}

function appliesToTask(task: TaskWithList, change: TaskVisualMutation) {
  return task.id === change.taskId
}

export function applyTaskVisualMutation(
  task: TaskWithList,
  change: TaskVisualMutation,
  lists: readonly ListSummary[],
): TaskWithList {
  if (!appliesToTask(task, change)) return task

  if (change.task && change.operation === 'upsert') {
    return { ...task, ...change.task }
  }

  const nextListId = change.listId === undefined ? task.list_id : change.listId
  const nextList = nextListId
    ? lists.find((list) => list.id === nextListId) ?? task.list
    : null

  return {
    ...task,
    ...change.patch,
    ...(change.listId !== undefined
      ? { list_id: nextListId, list: nextList }
      : {}),
    ...(change.categoryId !== undefined
      ? { category_id: change.categoryId, category: change.category ?? null }
      : {}),
  }
}

export function applyTaskMutationToTasks(
  tasks: readonly TaskWithList[],
  change: TaskVisualMutation,
  lists: readonly ListSummary[],
) {
  if (change.operation === 'delete' && change.scope && change.scope !== 'all') return [...tasks]
  if (change.operation === 'delete') return tasks.filter(task => task.id !== change.taskId)
  const exists = tasks.some(task => task.id === change.taskId)
  if (change.operation === 'upsert' && change.task && !exists) return [...tasks, change.task]
  return tasks.map(task => applyTaskVisualMutation(task, change, lists))
}

export function applyTaskMutationToBlocks(
  blocks: readonly AgendaBlock[],
  change: TaskVisualMutation,
  lists: readonly ListSummary[],
) {
  if (change.operation === 'delete') {
    if (change.scope === 'this' && change.occurrenceId) {
      return blocks.filter(block => !(block.task_id === change.taskId && block.occurrence_id === change.occurrenceId))
    }
    if (change.scope === 'following' && change.occurrenceId) {
      return blocks.filter(block => !(block.task_id === change.taskId
        && block.occurrence_id
        && block.occurrence_id >= change.occurrenceId!))
    }
    return blocks.filter(block => block.task_id !== change.taskId)
  }
  return blocks.map(block => eventMutationAppliesToScheduledTask(block.occurrence_id, change)
    ? { ...block, task: applyTaskVisualMutation(block.task, change, lists) }
    : block)
}

function appliesToEvent(
  event: CalendarEventWithList,
  change: EventVisualMutation,
) {
  if (change.scope === 'this' && change.occurrenceKey) {
    return event.occurrence_key === change.occurrenceKey
  }

  if (change.scope && change.scope !== 'this' && change.sourceEventId) {
    return event.source_event_id === change.sourceEventId
  }

  return event.id === change.eventId
}

export function applyEventVisualMutation(
  event: CalendarEventWithList,
  change: EventVisualMutation,
  lists: readonly ListSummary[],
): CalendarEventWithList {
  if (!appliesToEvent(event, change)) return event

  if (change.event && change.operation === 'upsert') {
    return { ...event, ...change.event }
  }

  if (change.timing) {
    return change.phase === 'committed'
      ? event
      : applyEventTimingMutation(event, change.timing)
  }

  const nextListId = change.listId === undefined ? event.list_id : change.listId
  const nextList = nextListId
    ? lists.find((list) => list.id === nextListId) ?? event.list
    : null

  return {
    ...event,
    ...change.patch,
    ...(change.listId !== undefined
      ? { list_id: nextListId, list: nextList }
      : {}),
    ...(change.categoryId !== undefined
      ? { category_id: change.categoryId, category: change.category ?? null }
      : {}),
    ...(change.color !== undefined ? { color: change.color } : {}),
    ...(change.colorSource !== undefined ? { color_source: change.colorSource } : {}),
    ...(change.showInUpcoming !== undefined
      ? { show_in_upcoming: change.showInUpcoming }
      : {}),
    ...(change.showInList !== undefined
      ? { show_in_list: change.showInList }
      : {}),
  }
}

function wallClockMs(date: string, time: string) {
  const [year, month, day] = date.split('-').map(Number)
  const [hour, minute] = time.split(':').map(Number)
  return Date.UTC(year, month - 1, day, hour, minute)
}

function eventLocalStart(event: CalendarEventWithList) {
  if (event.all_day) return { date: event.starts_on ?? '', time: '00:00' }
  return event.starts_at
    ? localDateAndTime(event.starts_at, event.time_zone)
    : { date: '', time: '00:00' }
}

function applyEventTimingMutation(
  event: CalendarEventWithList,
  timing: NonNullable<EventVisualMutation['timing']>,
) {
  const sourceStart = timing.sourceStartsOn
    ? { date: timing.sourceStartsOn, time: '00:00' }
    : timing.sourceStartsAt
      ? localDateAndTime(timing.sourceStartsAt, event.time_zone)
      : null
  const currentStart = eventLocalStart(event)
  const targetStart = timing.allDay
    ? timing.startsOn ?? (timing.startsAt ? localDateAndTime(timing.startsAt, event.time_zone).date : '')
    : timing.startsAt
      ? localDateAndTime(timing.startsAt, event.time_zone)
      : null
  if (!sourceStart || !targetStart || !currentStart.date) return event

  if (timing.allDay) {
    const targetDate = typeof targetStart === 'string' ? targetStart : targetStart.date
    const deltaDays = Math.round(
      (Date.parse(`${targetDate}T00:00:00Z`) - Date.parse(`${sourceStart.date}T00:00:00Z`)) / 86_400_000,
    )
    const requestedEnd = timing.endsOn
      ?? (timing.endsAt ? localDateAndTime(timing.endsAt, event.time_zone).date : null)
    const durationDays = requestedEnd
      ? Math.max(1, Math.round(
          (Date.parse(`${requestedEnd}T00:00:00Z`) - Date.parse(`${targetDate}T00:00:00Z`)) / 86_400_000,
        ))
      : 1
    const startsOn = addCalendarDays(currentStart.date, deltaDays)
    return {
      ...event,
      all_day: true,
      starts_at: null,
      ends_at: null,
      starts_on: startsOn,
      ends_on: addCalendarDays(startsOn, durationDays),
    }
  }

  if (typeof targetStart === 'string') return event
  const targetWall = wallClockMs(targetStart.date, targetStart.time)
  const sourceWall = wallClockMs(sourceStart.date, sourceStart.time)
  const movedWall = wallClockMs(currentStart.date, currentStart.time) + targetWall - sourceWall
  const movedDateTime = new Date(movedWall).toISOString()
  const startsOn = movedDateTime.slice(0, 10)
  const startsTime = movedDateTime.slice(11, 16)
  const startsAt = zonedDateTimeToInstant(startsOn, startsTime, event.time_zone)
  if (!startsAt) return event

  let endsAt: string | null = null
  if (timing.endsAt) {
    const targetEnd = localDateAndTime(timing.endsAt, event.time_zone)
    const durationWall = wallClockMs(targetEnd.date, targetEnd.time) - targetWall
    const movedEnd = new Date(movedWall + durationWall).toISOString()
    endsAt = zonedDateTimeToInstant(movedEnd.slice(0, 10), movedEnd.slice(11, 16), event.time_zone)
  }
  return {
    ...event,
    all_day: false,
    starts_at: startsAt,
    ends_at: endsAt,
    starts_on: null,
    ends_on: null,
  }
}

export function applyEventMutationToEvents(
  events: readonly CalendarEventWithList[],
  change: EventVisualMutation,
  lists: readonly ListSummary[],
) {
  if (change.operation === 'delete') {
    if (change.scope === 'this' && change.occurrenceKey) {
      return events.filter(event => !(event.occurrence_key === change.occurrenceKey
        && (event.source_event_id ?? event.id) === (change.sourceEventId ?? change.eventId)))
    }
    if (change.scope && change.scope !== 'this' && change.sourceEventId) {
      return events.filter(event => {
        if ((event.source_event_id ?? event.id) !== change.sourceEventId) return true
        if (change.scope === 'following' && change.occurrenceKey && event.occurrence_key) {
          return event.occurrence_key < change.occurrenceKey
        }
        return false
      })
    }
    return events.filter(event => event.id !== change.eventId)
  }
  const exists = events.some(event => event.id === change.eventId)
  if (change.operation === 'upsert' && change.event && !exists) return [...events, change.event]
  return events.map(event => applyEventVisualMutation(event, change, lists))
}

type MutationEntry = {
  rollback: () => void
  persist: () => Promise<unknown>
  onFailure?: (cause: unknown) => void
  fields?: readonly string[]
}

type MutationQueueState = {
  entries: MutationEntry[]
  tail: Promise<void>
  failedEntries: Array<{ entry: MutationEntry; cause: unknown }>
}

/** Serialize persistence per entity while leaving optimistic state updates immediate. */
export class OptimisticMutationQueue {
  private readonly queues = new Map<string, MutationQueueState>()

  private fieldsOverlap(left?: readonly string[], right?: readonly string[]) {
    if (!left || !right || left.includes('*') || right.includes('*')) return true
    return left.some(field => right.includes(field))
  }

  enqueue(key: string, entry: MutationEntry) {
    let state = this.queues.get(key)
    if (!state) {
      state = { entries: [], tail: Promise.resolve(), failedEntries: [] }
      this.queues.set(key, state)
    }
    state.entries.push(entry)
    const current = state
    current.tail = current.tail.then(async () => {
      let failed = false
      let failure: unknown
      try {
        await entry.persist()
      } catch (cause) {
        failed = true
        failure = cause
      }

      const index = current.entries.indexOf(entry)
      if (index >= 0) current.entries.splice(index, 1)
      if (!failed) {
        // Successful writes supersede failed writes to the same fields. A
        // failed write to a different field still rolls back independently.
        for (const failedMutation of current.failedEntries.reverse()) {
          const failedEntry = failedMutation.entry
          if (this.fieldsOverlap(failedEntry.fields, entry.fields)) continue
          try {
            failedEntry.rollback()
            failedEntry.onFailure?.(failedMutation.cause)
          } catch {
            // Rollback observers must not strand the queue or block later work.
          }
        }
        current.failedEntries = []
      } else if (current.entries.length === 0) {
        current.failedEntries.push({ entry, cause: failure })
        for (const failedMutation of current.failedEntries.reverse()) {
          try {
            failedMutation.entry.rollback()
          } catch {
            // A rollback observer must not strand the queue or block later work.
          }
        }
        current.failedEntries = []
        try {
          entry.onFailure?.(failure)
        } catch {
          // UI feedback must not prevent later mutations from persisting.
        }
      } else {
        current.failedEntries.push({ entry, cause: failure })
      }
      if (current.entries.length === 0) this.queues.delete(key)
    })
    return current.tail
  }

  pending(key?: string) {
    if (key !== undefined) return this.queues.get(key)?.entries.length ?? 0
    let count = 0
    for (const queue of this.queues.values()) count += queue.entries.length
    return count
  }
}

export function applyCategoryMutationToCategory(
  category: Category,
  change: CategoryVisualMutation,
): Category {
  if (category.id !== change.categoryId) return category
  return change.color === undefined ? category : { ...category, color: change.color }
}

function applyCategoryToSummary(
  summary: CategorySummary | null | undefined,
  change: CategoryVisualMutation,
) {
  if (change.color === undefined) return summary
  if (summary?.id === change.categoryId) return { ...summary, color: change.color }
  return { id: change.categoryId, list_id: change.listId, color: change.color }
}

export function applyCategoryMutationToTask(
  task: TaskWithList,
  change: CategoryVisualMutation,
): TaskWithList {
  if (task.category_id !== change.categoryId) return task
  return {
    ...task,
    category: applyCategoryToSummary(task.category, change),
  }
}

export function applyCategoryMutationToEvent(
  event: CalendarEventWithList,
  change: CategoryVisualMutation,
): CalendarEventWithList {
  if (event.category_id !== change.categoryId) return event
  return {
    ...event,
    category: applyCategoryToSummary(event.category, change),
  }
}

export function eventMutationAppliesToScheduledTask(
  occurrenceId: string | null | undefined,
  change: TaskVisualMutation,
) {
  if (change.scope === 'this' && change.occurrenceId) {
    return occurrenceId === change.occurrenceId
  }

  return change.scope !== 'this' || !change.occurrenceId
}

export function applyPlanTimeMutation(
  blocks: readonly AgendaBlock[],
  change: { action: 'upsert' | 'remove'; block?: AgendaBlock; blockId?: string; taskId: string },
) {
  if (change.action === 'remove') {
    return blocks.filter((block) => change.blockId
      ? block.id !== change.blockId
      : block.task_id !== change.taskId)
  }
  const next = change.block
  if (!next) return [...blocks]
  return [...blocks.filter((block) => block.id !== next.id), next]
    .sort((left, right) => Date.parse(left.starts_at) - Date.parse(right.starts_at))
}

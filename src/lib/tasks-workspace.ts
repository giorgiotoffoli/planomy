import type { TaskWithList } from '../types'
import { generateOccurrenceDateKeys, nextOccurrenceDate, recurringSessionTimes } from './recurrence.ts'
import { addCalendarDays, localDateKey } from './today.ts'

export const TASK_VIEWS = ['inbox', 'upcoming', 'reminders', 'completed'] as const
export type TaskView = typeof TASK_VIEWS[number]

export function parseTaskView(value?: string): TaskView {
  if (value === 'today' || value === 'scheduled') return 'upcoming'
  return TASK_VIEWS.find(view => view === value) ?? 'inbox'
}

export function taskViewHref(view: TaskView) {
  return view === 'inbox' ? '/lists' : `/lists?view=${view}`
}

export function taskListHref(id: string, view: 'list' | 'board') {
  return `/lists/${id}?view=${view}`
}

export function taskSelectionKey(userId: string) {
  return `planomy:tasks-selection:${userId}`
}

export type WorkspaceSchedule = {
  blocks: { taskId: string; startsAt: string; endsAt: string | null; occurrenceDay?: string }[]
  occurrences: {
    taskId: string
    day: string
    inactive: boolean
    dueDate?: string | null
    dueTime?: string | null
    storedSlots: number[]
  }[]
}

export type WorkspaceTiming = {
  group: string
  instant: number
  occurrenceDay?: string
  scheduledStart?: string
  scheduledDay?: string
  dueDate?: string | null
  dueTime?: string | null
}

type TimingCandidate = WorkspaceTiming & {
  kind: 'due' | 'session' | 'repeat'
  end: number
}

function indexByTask<T extends { taskId: string }>(rows: readonly T[]) {
  const grouped = new Map<string, T[]>()
  for (const row of rows) {
    const group = grouped.get(row.taskId)
    if (group) group.push(row)
    else grouped.set(row.taskId, [row])
  }
  return grouped
}

function taskTimingCandidates(
  task: TaskWithList,
  blocks: WorkspaceSchedule['blocks'],
  occurrences: WorkspaceSchedule['occurrences'],
  today: string,
  now: number,
) {
  const candidates: TimingCandidate[] = []

  function addDue(day: string, time: string | null, occurrenceDay?: string) {
    const instant = Date.parse(`${day}T${time?.slice(0, 5) ?? '23:59'}`)
    candidates.push({
      kind: 'due', group: day, instant, end: time ? instant : Date.parse(`${addCalendarDays(day, 1)}T00:00`),
      dueDate: day, dueTime: time, occurrenceDay,
    })
  }

  function addSession(start: string, end: string | null, occurrenceDay?: string) {
    const instant = Date.parse(start)
    candidates.push({
      kind: 'session', group: localDateKey(new Date(instant)), instant,
      end: end ? Date.parse(end) : instant,
      scheduledStart: start, occurrenceDay,
    })
  }

  for (const block of blocks) addSession(block.startsAt, block.endsAt, block.occurrenceDay)

  const rule = task.recurrence_rule
  if (!rule) {
    if (task.due_date) addDue(task.due_date, task.due_time)
    return candidates
  }

  const byDay = new Map(occurrences.map(row => [row.day, row]))
  const addOccurrence = (day: string) => {
    const occurrence = byDay.get(day)
    if (occurrence?.inactive) return
    const dueDate = occurrence?.dueDate !== undefined ? occurrence.dueDate : task.due_date ? day : null
    const dueTime = occurrence?.dueTime !== undefined ? occurrence.dueTime : task.due_time
    if (dueDate && (occurrence || day >= today)) addDue(dueDate, dueTime, day)
    for (const session of recurringSessionTimes(rule, day)) {
      if (!occurrence?.storedSlots.includes(session.sessionIndex)) addSession(session.startsAt, session.endsAt, day)
    }
    if (!dueDate && !rule.scheduledSessions?.length) {
      const instant = Date.parse(`${day}T00:00`)
      candidates.push({ kind: 'repeat', group: day, instant, end: instant, scheduledDay: day, occurrenceDay: day })
    }
  }

  // Include neighboring template days because their wall time may be in a
  // different time zone. Stored occurrence dates can also have deadline edits.
  const nearStart = addCalendarDays(today, -2)
  const nearEnd = addCalendarDays(today, 3)
  const dates = new Set(generateOccurrenceDateKeys(rule, nearStart, nearEnd))
  for (const occurrence of occurrences) {
    if (!occurrence.inactive) dates.add(occurrence.day)
  }
  for (const day of dates) {
    addOccurrence(day)
  }
  if (!candidates.some(item => item.occurrenceDay && item.end > now && (item.kind !== 'due' || item.group > today || item.dueTime))) {
    let cursor = addCalendarDays(nearEnd, -1)
    // Every skipped step must correspond to a stored exception or a candidate
    // we already inspected. Once those run out, the first template date wins.
    for (let attempts = dates.size + byDay.size; attempts >= 0; attempts--) {
      const next = nextOccurrenceDate(rule, cursor)
      if (!next) break
      cursor = next
      if (dates.has(next) || byDay.get(next)?.inactive) continue
      addOccurrence(next)
      if (candidates.some(item => item.occurrenceDay === next && item.end > now)) break
    }
  }
  return candidates
}

export function projectTaskViews(tasks: readonly TaskWithList[], schedule: WorkspaceSchedule | null, day: string, now: number) {
  const views: Record<'inbox' | 'today' | 'scheduled' | 'completed', TaskWithList[]> = { inbox: [], today: [], scheduled: [], completed: [] }
  const listCounts = new Map<string, number>()
  const today = new Map<string, WorkspaceTiming>()
  const scheduled = new Map<string, WorkspaceTiming>()
  const planned = new Map<string, WorkspaceTiming>()
  const blocks = indexByTask(schedule?.blocks ?? [])
  const occurrences = indexByTask(schedule?.occurrences ?? [])
  const startOfDay = Date.parse(`${day}T00:00`)
  const endOfDay = Date.parse(`${addCalendarDays(day, 1)}T00:00`)

  for (const task of tasks) {
    if (task.completed) {
      views.completed.push(task)
      continue
    }
    if (task.list_id) listCounts.set(task.list_id, (listCounts.get(task.list_id) ?? 0) + 1)
    else views.inbox.push(task)

    if (task.recurrence_rule && !schedule) continue
    const candidates = taskTimingCandidates(task, blocks.get(task.id) ?? [], occurrences.get(task.id) ?? [], day, now)
      .sort((a, b) => a.instant - b.instant)
    const overdue = candidates.find(item => item.kind === 'due' && item.end <= now)
    const dueToday = candidates.find(item => item.kind === 'due' && item.group === day)
    const plannedToday = candidates.find(item => item.kind === 'repeat' ? item.group === day
      : item.kind === 'session' && item.instant < endOfDay && (item.instant >= startOfDay || item.end > startOfDay))
    const upcoming = candidates.find(item => item.end > now &&
      (item.kind !== 'due' || item.group > day || item.dueTime))
    const nextPlan = plannedToday ?? candidates.find(item => item.kind !== 'due' && item.end > now)
    if (nextPlan) planned.set(task.id, nextPlan)
    const primary = overdue ?? dueToday ?? plannedToday
    if (primary) {
      views.today.push(task)
      today.set(task.id, {
        dueDate: task.recurrence_rule ? null : task.due_date,
        dueTime: task.recurrence_rule ? null : task.due_time,
        ...primary,
        ...(plannedToday && plannedToday.occurrenceDay === primary.occurrenceDay
          ? { scheduledStart: plannedToday.scheduledStart, scheduledDay: plannedToday.scheduledDay } : {}),
        group: overdue ? 'overdue' : 'today',
      })
    }
    if (upcoming) {
      views.scheduled.push(task)
      const linkedDeadline = task.recurrence_rule
        ? candidates.find(item => item.kind === 'due' && item.occurrenceDay === upcoming.occurrenceDay)
        : null
      scheduled.set(task.id, {
        dueDate: task.recurrence_rule ? linkedDeadline?.dueDate ?? null : task.due_date,
        dueTime: task.recurrence_rule ? linkedDeadline?.dueTime ?? null : task.due_time,
        ...upcoming,
        group: upcoming.group < day ? day : upcoming.group,
      })
    }
  }
  const upcoming = new Map([...scheduled, ...today])
  for (const [id, timing] of upcoming) {
    if (timing.group === day) upcoming.set(id, { ...timing, group: 'today' })
  }
  const upcomingTasks = tasks.filter(task => upcoming.has(task.id))
  return { views: { ...views, upcoming: upcomingTasks }, listCounts, today, scheduled, planned, upcoming }
}

export function taskGroupLabel(key: string, day: string) {
  if (key === 'overdue') return 'Overdue'
  if (key === 'today' || key === day) return 'Today'
  if (key === 'unknown') return 'Completion date unavailable'
  if (key === addCalendarDays(day, 1)) return 'Tomorrow'
  if (key === addCalendarDays(day, -1)) return 'Yesterday'
  return new Intl.DateTimeFormat(undefined, {
    month: 'short', day: 'numeric', ...(key.slice(0, 4) === day.slice(0, 4) ? {} : { year: 'numeric' }),
  }).format(new Date(`${key}T12:00`))
}

export function taskCompletionGroup(task: TaskWithList) {
  const stamp = task.completed_at ? Date.parse(task.completed_at) : NaN
  return Number.isFinite(stamp) ? localDateKey(new Date(stamp)) : 'unknown'
}

export function compareTaskGroups(a: string, b: string, view: 'upcoming' | 'completed') {
  if (a === b) return 0
  if (view === 'completed') {
    if (a === 'unknown') return 1
    if (b === 'unknown') return -1
    return b.localeCompare(a)
  }
  const rank = (key: string) => key === 'overdue' ? 0 : key === 'today' ? 1 : 2
  return rank(a) - rank(b) || a.localeCompare(b)
}

/** Keep one unreadable record from hiding every other task in the workspace. */
export async function decodeWorkspaceRows<T, U>(rows: readonly T[], decode: (row: T) => Promise<U>) {
  const decoded = await Promise.allSettled(rows.map(row => Promise.resolve().then(() => decode(row))))
  const values: U[] = []
  let unreadable = 0
  for (const result of decoded) {
    if (result.status === 'fulfilled') values.push(result.value)
    else unreadable++
  }
  return { values, unreadable }
}

export function taskReorderPositions(tasks: readonly Pick<TaskWithList, 'id' | 'position'>[], activeId: string, overId: string) {
  const from = tasks.findIndex(task => task.id === activeId)
  const to = tasks.findIndex(task => task.id === overId)
  if (from < 0 || to < 0 || from === to) return []

  const first = Math.min(from, to)
  const last = Math.max(from, to)
  const canReuseSlots = tasks.slice(Math.max(0, first - 1), last + 2)
    .every((task, index, neighbors) => index === 0 || neighbors[index - 1].position < task.position)
  const reordered = canReuseSlots ? tasks.slice(first, last + 1) : tasks.slice()
  const offset = canReuseSlots ? first : 0
  const [moved] = reordered.splice(from - offset, 1)
  reordered.splice(to - offset, 0, moved)

  return reordered.flatMap((task, index) => {
    const position = canReuseSlots ? tasks[first + index].position : index
    return task.position === position ? [] : [{ id: task.id, position, previousPosition: task.position }]
  })
}

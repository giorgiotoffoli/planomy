import { isDateKey, localDateKey } from './today.ts'
import { formatTime, type TimeFormat } from './calendar-preferences.ts'

export const MINUTE = 60_000
export const SLOT_MINUTES = 15 // Minimum supported scheduled duration.
export const AGENDA_SLOT_MINUTES = 30 // Default Agenda grid interval and drop duration.
export const PIXELS_PER_MINUTE = 1.6

export function shiftDay(day: string, delta: number) {
  if (!isDateKey(day)) throw new Error('Invalid calendar date')
  const date = new Date(`${day}T12:00:00`)
  date.setDate(date.getDate() + delta)
  return localDateKey(date)
}

/** Elapsed instants, not a hard-coded 24 hours: DST days can be shorter or longer. */
export function dayBounds(day: string) {
  if (!isDateKey(day)) throw new Error('Invalid calendar date')
  const start = new Date(`${day}T00:00:00`).getTime()
  const end = new Date(`${shiftDay(day, 1)}T00:00:00`).getTime()
  return { start, end, minutes: (end - start) / MINUTE }
}

/** Return both occurrences during a fall-back, and none for a spring-forward gap. */
export function localTimeCandidates(day: string, time: string) {
  if (!isDateKey(day) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return []
  const { start, end } = dayBounds(day)
  const result: number[] = []
  for (let instant = start; instant < end; instant += MINUTE) {
    if (timeInput(instant) === time) result.push(instant)
  }
  return result
}

export function timeInput(instant: number) {
  const date = new Date(instant)
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}

export function timeLabel(instant: number, timeFormat: TimeFormat = '12h') {
  return formatTime(instant, timeFormat)
}

export function snapInstant(
  day: string,
  offsetMinutes: number,
  snapMinutes = SLOT_MINUTES,
  durationMinutes = SLOT_MINUTES,
) {
  const { start, minutes } = dayBounds(day)
  return start + Math.max(0, Math.min(minutes - durationMinutes, Math.round(offsetMinutes / snapMinutes) * snapMinutes)) * MINUTE
}

export function validateInterval(startsAt: string, endsAt: string, minimumMinutes = SLOT_MINUTES) {
  // Require an explicit offset so the server never interprets a browser wall time.
  const zoned = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}.*(?:Z|[+-]\d{2}:\d{2})$/
  const start = Date.parse(startsAt), end = Date.parse(endsAt)
  const minimum = Math.max(1, minimumMinutes)
  if (!zoned.test(startsAt) || !zoned.test(endsAt) || !Number.isFinite(start) || !Number.isFinite(end) || end - start < minimum * MINUTE) {
    throw new Error(`Choose valid times at least ${minimum} minutes apart.`)
  }
  return { start, end }
}

export function validateScheduledTime(
  startsAt: string,
  endsAt: string | null,
  minimumMinutes = SLOT_MINUTES,
) {
  const zoned = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}.*(?:Z|[+-]\d{2}:\d{2})$/
  const start = Date.parse(startsAt)
  if (!zoned.test(startsAt) || !Number.isFinite(start)) {
    throw new Error('Choose a valid scheduled start time.')
  }

  if (endsAt === null) return { start, end: null }

  const { end } = validateInterval(startsAt, endsAt, minimumMinutes)
  return { start, end }
}

export type Interval = {
  task_id: string
  starts_at: string
  ends_at: string | null
}

/** Clip for display only. Connected overlapping groups share equal-width columns. */
export function layoutBlocks<T extends Interval>(blocks: T[], day: string) {
  const { start, end } = dayBounds(day)
  const visible = blocks.map(block => {
    const blockStart = Date.parse(block.starts_at)
    const displayEnd = block.ends_at
      ? Date.parse(block.ends_at)
      : blockStart + SLOT_MINUTES * MINUTE
    return {
      block,
      start: Math.max(start, blockStart),
      end: Math.min(end, displayEnd),
      column: 0,
      columns: 1,
    }
  })
    .filter(block => block.start < block.end).sort((a, b) => a.start - b.start || a.end - b.end)
  let group: typeof visible = [], columnEnds: number[] = [], groupEnd = 0
  const finish = () => { for (const item of group) item.columns = columnEnds.length }
  for (const item of visible) {
    if (item.start >= groupEnd) { finish(); group = []; columnEnds = [] }
    let column = columnEnds.findIndex(end => end <= item.start)
    if (column < 0) column = columnEnds.length
    item.column = column
    columnEnds[column] = item.end
    groupEnd = Math.max(group.length ? groupEnd : 0, item.end)
    group.push(item)
  }
  finish()
  return visible
}

/** Scheduling wins over list gestures; reordering and categorizing stay in one list scope. */
export function dragIntent(
  source: { kind?: string; scope?: string; categoryId?: string | null },
  target: { kind?: string; scope?: string; categoryId?: string | null } | undefined,
) {
  if (!target) return 'none'
  if (target.kind === 'agenda-slot' && ['task', 'agenda-block', 'agenda-resize'].includes(source.kind ?? '')) return 'schedule'
  if (source.kind === 'task' && source.scope && source.scope === target.scope) {
    if (target.kind === 'task-category' || target.kind === 'task') {
      return target.kind === 'task-category' || source.categoryId !== target.categoryId
        ? 'categorize'
        : 'reorder'
    }
  }
  return 'none'
}

import type {
  AgendaBlock,
  CalendarEventWithList,
  Category,
  List,
  TaskWithList,
} from '@/types'
import type { CalendarRangeInput } from '@/lib/events'

export type CalendarClientSnapshot = {
  dueTasks: TaskWithList[]
  scheduledTasks: AgendaBlock[]
  events: CalendarEventWithList[]
  lists: List[]
  categories: Category[]
}

type CalendarSnapshotEntry = {
  range: CalendarRangeInput
  snapshot: CalendarClientSnapshot
}

// Keep this cache memory-only. Calendar content is decrypted client-side and
// should not be copied into persistent browser storage.
const snapshots = new WeakMap<Uint8Array, Map<string, CalendarSnapshotEntry>>()

function rangeKey(range: CalendarRangeInput) {
  return [range.startsAt, range.endsAt, range.startsOn, range.endsOn].join('|')
}

export function readCalendarSnapshot(
  masterKey: Uint8Array,
  range: CalendarRangeInput,
) {
  return snapshots.get(masterKey)?.get(rangeKey(range))?.snapshot ?? null
}

export function writeCalendarSnapshot(
  masterKey: Uint8Array,
  range: CalendarRangeInput,
  snapshot: CalendarClientSnapshot,
) {
  let userSnapshots = snapshots.get(masterKey)
  if (!userSnapshots) {
    userSnapshots = new Map()
    snapshots.set(masterKey, userSnapshots)
  }
  userSnapshots.set(rangeKey(range), { range: { ...range }, snapshot })
}

export function updateCalendarSnapshots(
  masterKey: Uint8Array,
  update: (snapshot: CalendarClientSnapshot, range: CalendarRangeInput) => CalendarClientSnapshot,
) {
  const userSnapshots = snapshots.get(masterKey)
  if (!userSnapshots) return
  for (const [key, entry] of userSnapshots) {
    userSnapshots.set(key, { ...entry, snapshot: update(entry.snapshot, entry.range) })
  }
}

export function calendarTaskInRange(task: TaskWithList, range: CalendarRangeInput) {
  return Boolean(task.due_date && task.due_date >= range.startsOn && task.due_date < range.endsOn)
}

export function calendarBlockInRange(block: AgendaBlock, range: CalendarRangeInput) {
  const startsAt = Date.parse(block.starts_at)
  const endsAt = block.ends_at ? Date.parse(block.ends_at) : null
  const rangeStart = Date.parse(range.startsAt)
  const rangeEnd = Date.parse(range.endsAt)
  if (!Number.isFinite(startsAt) || !Number.isFinite(rangeStart) || !Number.isFinite(rangeEnd)) return false
  const precedingStart = rangeStart - 15 * 60_000
  return startsAt < rangeEnd && (endsAt !== null ? endsAt > rangeStart : startsAt > precedingStart)
}

export function calendarEventInRange(event: CalendarEventWithList, range: CalendarRangeInput) {
  if (event.all_day) {
    return Boolean(event.starts_on && event.ends_on && event.starts_on < range.endsOn && event.ends_on > range.startsOn)
  }
  if (!event.starts_at) return false
  const startsAt = Date.parse(event.starts_at)
  const endsAt = event.ends_at ? Date.parse(event.ends_at) : null
  const rangeStart = Date.parse(range.startsAt)
  const rangeEnd = Date.parse(range.endsAt)
  return Number.isFinite(startsAt) && startsAt < rangeEnd && (endsAt !== null ? endsAt > rangeStart : startsAt >= rangeStart)
}

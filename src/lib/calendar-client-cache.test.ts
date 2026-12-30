import assert from 'node:assert/strict'
import test from 'node:test'
import {
  calendarBlockInRange,
  calendarEventInRange,
  calendarTaskInRange,
  readCalendarSnapshot,
  updateCalendarSnapshots,
  writeCalendarSnapshot,
  type CalendarClientSnapshot,
} from './calendar-client-cache.ts'
import type { AgendaBlock, CalendarEventWithList, TaskWithList } from '@/types'
import type { CalendarRangeInput } from './events.ts'

const firstDay: CalendarRangeInput = {
  startsAt: '2026-01-01T06:00:00.000Z',
  endsAt: '2026-01-02T06:00:00.000Z',
  startsOn: '2026-01-01',
  endsOn: '2026-01-02',
}

const secondDay: CalendarRangeInput = {
  startsAt: '2026-01-02T06:00:00.000Z',
  endsAt: '2026-01-03T06:00:00.000Z',
  startsOn: '2026-01-02',
  endsOn: '2026-01-03',
}

const emptySnapshot = (): CalendarClientSnapshot => ({
  dueTasks: [],
  scheduledTasks: [],
  events: [],
  lists: [],
  categories: [],
})

test('calendar range filtering keeps overlapping blocks and all-day event boundaries', () => {
  const block = {
    starts_at: '2026-01-01T05:50:00.000Z',
    ends_at: '2026-01-01T06:10:00.000Z',
  } as AgendaBlock
  const outsideBlock = {
    starts_at: '2026-01-02T07:00:00.000Z',
    ends_at: '2026-01-02T07:30:00.000Z',
  } as AgendaBlock
  const event = {
    all_day: true,
    starts_on: '2026-01-01',
    ends_on: '2026-01-02',
  } as CalendarEventWithList
  const task = { due_date: '2026-01-01' } as TaskWithList

  assert.equal(calendarBlockInRange(block, firstDay), true)
  assert.equal(calendarBlockInRange(outsideBlock, firstDay), false)
  assert.equal(calendarEventInRange(event, firstDay), true)
  assert.equal(calendarEventInRange(event, secondDay), false)
  assert.equal(calendarTaskInRange(task, firstDay), true)
  assert.equal(calendarTaskInRange(task, secondDay), false)
})

test('optimistic snapshot updates preserve each cached calendar range', () => {
  const key = new Uint8Array([1, 2, 3])
  writeCalendarSnapshot(key, firstDay, emptySnapshot())
  writeCalendarSnapshot(key, secondDay, emptySnapshot())
  const nextDayEvent = {
    id: 'next-day',
    all_day: false,
    starts_at: '2026-01-02T15:00:00.000Z',
    ends_at: '2026-01-02T16:00:00.000Z',
  } as CalendarEventWithList

  updateCalendarSnapshots(key, (snapshot, range) => ({
    ...snapshot,
    events: [nextDayEvent].filter(item => calendarEventInRange(item, range)),
  }))

  assert.deepEqual(readCalendarSnapshot(key, firstDay)?.events, [])
  assert.deepEqual(readCalendarSnapshot(key, secondDay)?.events, [nextDayEvent])
})

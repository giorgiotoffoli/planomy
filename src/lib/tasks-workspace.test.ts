import assert from 'node:assert/strict'
import test from 'node:test'
import { projectTaskViews, compareTaskGroups, taskCompletionGroup, parseTaskView, decodeWorkspaceRows, taskReorderPositions } from './tasks-workspace.ts'
import type { TaskWithList } from '../types'

const day = '2026-12-30'
const now = Date.parse(`${day}T12:00`)

function task(id: string, patch: Partial<TaskWithList> = {}): TaskWithList {
  return { id, user_id: 'owner', title: id, list_id: null, list: null, completed: false, due_date: null,
    due_time: null, position: 0, focused: false, stashed: false, ...patch }
}

function iso(value: string) {
  return new Date(value).toISOString()
}

test('shares task identities across Inbox, Today and Scheduled without duplicates within a view', () => {
  const record = task('shared', { due_date: day, due_time: '11:00' })
  const { views, today, scheduled, upcoming } = projectTaskViews([record], {
    occurrences: [],
    blocks: [
      { taskId: record.id, startsAt: iso(`${day}T13:00`), endsAt: null },
      { taskId: record.id, startsAt: iso(`${day}T15:00`), endsAt: null },
    ],
  }, day, now)
  assert.deepEqual(views.inbox, [record])
  assert.deepEqual(views.upcoming, [record])
  assert.equal(upcoming.get(record.id)?.group, 'overdue')
  assert.equal(parseTaskView('scheduled'), 'upcoming')
  assert.equal(parseTaskView('today'), 'upcoming')
  assert.ok(compareTaskGroups('today', '2026-12-31', 'upcoming') < 0)
  assert.deepEqual(views.today, [record])
  assert.deepEqual(views.scheduled, [record])
  assert.equal(views.today[0], views.scheduled[0])
  assert.equal(today.get(record.id)?.group, 'overdue')
  assert.equal(scheduled.get(record.id)?.scheduledStart, iso(`${day}T13:00`))
})

test('keeps daily selections out of the projection and includes a session crossing local midnight', () => {
  const planned = task('overnight', { list_id: 'work' })
  const floating = task('unscheduled')
  const { views, listCounts } = projectTaskViews([planned, floating], {
    occurrences: [],
    blocks: [{ taskId: planned.id, startsAt: iso('2026-12-29T23:30'), endsAt: iso(`${day}T01:00`) }],
  }, day, now)
  assert.deepEqual(views.today, [planned])
  assert.deepEqual(views.scheduled, [])
  assert.equal(listCounts.get('work'), 1)
})

test('advances a completed recurring occurrence and honors an edited occurrence deadline', () => {
  const repeating = task('repeat', { due_date: '2026-12-20', recurrence_rule: { frequency: 'daily', startDate: '2026-12-20' } })
  const { views, scheduled } = projectTaskViews([repeating], {
    blocks: [],
    occurrences: [
      { taskId: repeating.id, day, inactive: true, storedSlots: [] },
      { taskId: repeating.id, day: '2026-12-31', inactive: false, dueDate: '2026-12-31', dueTime: '14:00', storedSlots: [] },
    ],
  }, day, now)
  assert.equal(views.today.length, 0)
  assert.deepEqual(views.scheduled, [repeating])
  assert.equal(scheduled.get(repeating.id)?.group, '2026-12-31')
  assert.equal(scheduled.get(repeating.id)?.dueTime, '14:00')
  assert.equal(scheduled.get(repeating.id)?.occurrenceDay, '2026-12-31')
})

test('retains historical completions without substituting creation dates', () => {
  const old = task('old', { completed: true, created_at: '2026-10-01T12:00:00Z' })
  const recent = task('recent', { completed: true, completed_at: iso(`${day}T10:00`) })
  const { views } = projectTaskViews([old, recent], null, day, now)
  assert.deepEqual(views.completed, [old, recent])
  assert.deepEqual(views.inbox, [])
  assert.equal(taskCompletionGroup(old), 'unknown')
  assert.equal(taskCompletionGroup(recent), day)
  assert.ok(compareTaskGroups(day, 'unknown', 'completed') < 0)
  assert.equal(parseTaskView('reminders'), 'reminders')
})

test('projects session wall times in their configured zone and respects stored skipped slots', () => {
  const series = task('session series', {
    recurrence_rule: {
      frequency: 'daily',
      startDate: '2026-12-31',
      count: 1,
      scheduledSessions: [{ id: 'early', startTime: '01:00', durationMinutes: 30, timeZone: 'Pacific/Kiritimati' }],
    },
  })
  const beforeSession = Date.parse('2026-12-30T08:00:00Z')
  const projected = projectTaskViews([series], { blocks: [], occurrences: [] }, day, beforeSession)
  assert.equal(projected.scheduled.get(series.id)?.scheduledStart, '2026-12-30T11:00:00.000Z')

  const skipped = projectTaskViews([series], {
    blocks: [],
    occurrences: [{ taskId: series.id, day: '2026-12-31', inactive: false, storedSlots: [0] }],
  }, day, beforeSession)
  assert.deepEqual(skipped.views.today, [])
  assert.deepEqual(skipped.views.scheduled, [])
})

test('decrypts valid workspace rows independently of an unreadable row', async () => {
  const rows = await decodeWorkspaceRows(['first', 'broken', 'last'], async value => {
    if (value === 'broken') throw new Error('Invalid ciphertext')
    return value.toUpperCase()
  })
  assert.deepEqual(rows, { values: ['FIRST', 'LAST'], unreadable: 1 })
})

test('moving rows keeps unaffected tasks out of a large reorder write', () => {
  const records = ['a', 'b', 'c', 'd'].map((id, index) => ({ id, position: 100 + index * 10 }))
  assert.deepEqual(taskReorderPositions(records, 'b', 'c'), [
    { id: 'c', position: 110, previousPosition: 120 },
    { id: 'b', position: 120, previousPosition: 110 },
  ])
  assert.deepEqual(taskReorderPositions(records, 'missing', 'a'), [])
  assert.deepEqual(taskReorderPositions(records, 'b', 'b'), [])
})

test('reordering tied positions makes the desired order deterministic', () => {
  const records = ['a', 'b', 'c'].map(id => ({ id, position: 0 }))
  assert.deepEqual(taskReorderPositions(records, 'c', 'a'), [
    { id: 'a', position: 1, previousPosition: 0 },
    { id: 'b', position: 2, previousPosition: 0 },
  ])
})

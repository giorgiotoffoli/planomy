import assert from 'node:assert/strict'
import test from 'node:test'
import { placeDayReminders, type Reminder } from './reminders.ts'

function reminder(id: string, localTime: string, patch: Partial<Reminder> = {}): Reminder {
  const notifyAt = new Date(localTime).toISOString()
  return { id, user_id: 'owner', title: id, task_id: null, notify_at: notifyAt, dismissed_at: null,
    notified_at: null, created_at: notifyAt, updated_at: notifyAt, ...patch }
}

test('groups nearly simultaneous reminders and keeps the next local day out of Today', () => {
  const rows = [
    reminder('early', '2026-12-30T09:00'),
    reminder('close', '2026-12-30T09:25'),
    reminder('later', '2026-12-30T09:50'),
    reminder('after midnight', '2026-12-31T00:05'),
    reminder('dismissed', '2026-12-30T09:02', { dismissed_at: '2026-12-29T00:00:00Z' }),
  ]
  const { badges, standalone } = placeDayReminders(rows, '2026-12-30', [])
  assert.equal(badges.size, 0)
  assert.deepEqual(standalone.map(group => group.map(row => row.id)), [['early', 'close'], ['later']])
})

test('puts a linked reminder on one card and falls back to a component when the task is hidden', () => {
  const linked = reminder('linked', '2026-12-30T13:00', { task_id: 'task' })
  const cards = [
    { id: 'anytime', taskId: 'task' },
    { id: 'morning', taskId: 'task', startsAt: new Date('2026-12-30T09:00').getTime() },
    { id: 'afternoon', taskId: 'task', startsAt: new Date('2026-12-30T13:30').getTime() },
  ]
  const attached = placeDayReminders([linked], '2026-12-30', cards)
  assert.deepEqual(attached.standalone, [])
  assert.deepEqual([...attached.badges.keys()], ['afternoon'])
  assert.deepEqual(attached.badges.get('afternoon'), [linked])
  assert.deepEqual(placeDayReminders([linked], '2026-12-30', []).standalone, [[linked]])
})

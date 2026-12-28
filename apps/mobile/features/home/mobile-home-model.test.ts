import assert from 'node:assert/strict'
import test from 'node:test'
import type { AgendaBlock, CalendarEventWithList } from '@planomy/types'
import { previewSnapshot } from './model.ts'
import { projectMobileHomeDay } from './mobile-home-model.ts'

const day = '2026-10-22'

function block(id: string, taskId: string, startsAt: string, endsAt: string, snapshot = previewSnapshot(day)): AgendaBlock {
  const task = snapshot.tasks.find((item) => item.id === taskId)!
  return {
    id,
    task_id: taskId,
    user_id: task.user_id,
    starts_at: startsAt,
    ends_at: endsAt,
    occurrence_id: null,
    session_index: 0,
    is_override: true,
    status: 'scheduled',
    task,
    occurrence: null,
  }
}

function timedEvent(event: CalendarEventWithList, id: string, startsAt: string, endsAt: string): CalendarEventWithList {
  return {
    ...event,
    id,
    all_day: false,
    starts_on: null,
    ends_on: null,
    starts_at: startsAt,
    ends_at: endsAt,
  }
}

test('keeps every daily selection available when an Anytime section exceeds thirty tasks', () => {
  const snapshot = previewSnapshot(day)
  const bulkTasks = Array.from({ length: 42 }, (_, index) => ({
    ...snapshot.tasks.find((task) => task.id === 'unsorted')!,
    id: `bulk-${index}`,
    title: `Bulk task ${index}`,
    position: 100 + index,
  }))
  snapshot.tasks.push(...bulkTasks)
  snapshot.dailySelections = bulkTasks.map((task) => ({ task_id: task.id, selected_date: day, focused: false }))

  const projection = projectMobileHomeDay(day, snapshot, new Date(`${day}T12:00:00`))
  const bulkAnytime = projection.tasks.anytime.filter(({ task }) => task.id.startsWith('bulk-'))

  assert.equal(bulkAnytime.length, 42)
  assert.equal(projection.tasks.anytime.length, 44) // 42 selected tasks plus today's task and recurrence.
})

test('projects due times and recurring sessions into the timeline without duplicating Anytime tasks', () => {
  const snapshot = previewSnapshot(day)
  snapshot.tasks.push({
    ...snapshot.tasks.find((task) => task.id === 'unsorted')!,
    id: 'deadline',
    title: 'Send by nine',
    due_date: day,
    due_time: '09:15',
  })
  snapshot.tasks.push({
    ...snapshot.tasks.find((task) => task.id === 'unsorted')!,
    id: 'session',
    title: 'Daily session',
    recurrence_rule: {
      frequency: 'daily',
      startDate: day,
      scheduledSessions: [{ id: 'morning', startTime: '10:00', durationMinutes: 45, timeZone: 'America/Chicago' }],
    },
  })
  snapshot.currentOccurrences.push({
    id: 'session-occurrence',
    task_id: 'session',
    user_id: 'preview',
    occurrence_date: day,
    completed: false,
    skipped: false,
    cancelled: false,
  })

  const projection = projectMobileHomeDay(day, snapshot, new Date(`${day}T08:00:00`))
  const deadline = projection.timeline.activities.find((activity) => activity.kind === 'task' && activity.block.id?.startsWith('deadline:'))
  const recurring = projection.timeline.activities.find((activity) => activity.kind === 'task' && activity.block.id?.startsWith('projected-session:'))

  assert.ok(deadline)
  assert.ok(recurring)
  assert.equal(projection.tasks.anytime.some(({ task }) => task.id === 'deadline' || task.id === 'session'), false)
  assert.equal(projection.timeline.activities.filter((activity) => activity.kind === 'task' && activity.block.task_id === 'deadline').length, 1)
})

test('a skipped recurring session returns its occurrence to Anytime', () => {
  const snapshot = previewSnapshot(day)
  const task = {
    ...snapshot.tasks.find((item) => item.id === 'unsorted')!,
    id: 'skipped-session',
    title: 'Move this session to Anytime',
    recurrence_rule: {
      frequency: 'daily' as const,
      startDate: day,
      scheduledSessions: [{ id: 'morning', startTime: '10:00', durationMinutes: 45, timeZone: 'America/Chicago' }],
    },
  }
  const occurrence = {
    id: 'skipped-occurrence',
    task_id: task.id,
    user_id: 'preview',
    occurrence_date: day,
    completed: false,
    skipped: false,
    cancelled: false,
  }
  snapshot.tasks.push(task)
  snapshot.currentOccurrences.push(occurrence)
  snapshot.scheduledBlocks = [{
    ...block('skipped-block', task.id, `${day}T10:00:00.000Z`, `${day}T10:45:00.000Z`, snapshot),
    occurrence_id: occurrence.id,
    status: 'skipped',
    occurrence,
  }]

  const projection = projectMobileHomeDay(day, snapshot, new Date(`${day}T08:00:00`))

  assert.equal(projection.timeline.activities.some((activity) => activity.kind === 'task' && activity.block.task_id === task.id), false)
  assert.equal(projection.tasks.anytime.some(({ task: candidate, occurrence: planned }) => candidate.id === task.id && planned?.id === occurrence.id), true)
})

test('keeps overlapping events and tasks together and includes all-day events for the selected date', () => {
  const snapshot = previewSnapshot(day)
  const start = new Date(`${day}T14:00:00`)
  const end = new Date(`${day}T15:00:00`)
  snapshot.events = [
    { ...snapshot.events[0], starts_on: day, ends_on: '2026-10-23' },
    timedEvent(snapshot.events[0], 'timed', start.toISOString(), end.toISOString()),
  ]
  snapshot.upcomingEvents = snapshot.events
  snapshot.scheduledBlocks = [
    block('block-a', 'today', start.toISOString(), end.toISOString(), snapshot),
    block('block-b', 'unsorted', new Date(start.getTime() + 15 * 60_000).toISOString(), new Date(end.getTime() + 15 * 60_000).toISOString(), snapshot),
  ]

  const projection = projectMobileHomeDay(day, snapshot, new Date(`${day}T12:00:00`))
  const overlap = projection.timeline.segments.find((segment) => segment.kind === 'busy')

  assert.equal(projection.timeline.allDay.length, 1)
  assert.ok(overlap && overlap.activities.length === 3)
  assert.equal(projection.tasks.anytime.some(({ task }) => task.id === 'today' || task.id === 'unsorted'), false)
})

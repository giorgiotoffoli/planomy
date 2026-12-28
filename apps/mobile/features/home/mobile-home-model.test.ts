import assert from 'node:assert/strict'
import test from 'node:test'
import type { AgendaBlock, CalendarEventWithList } from '@planomy/types'
import { previewSnapshot } from './model.ts'
import { projectMobileHomeDay, remainingTimeline, todayCaptureSlot } from './mobile-home-model.ts'
import { projectHomeTimeline, slotInGap, timelineActivityHeight, timelineGapHeight, timelinePosition } from '../../../../src/lib/home-timeline.ts'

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

test('elapsed appointments and gaps collapse together while the active gap retains its capture bounds', () => {
  const sample = previewSnapshot(day).events[0]
  const events = [
    timedEvent(sample, 'morning', `${day}T08:00:00`, `${day}T09:00:00`),
    timedEvent(sample, 'lunch', `${day}T12:00:00`, `${day}T12:30:00`),
  ]
  const { segments } = projectHomeTimeline(day, events, [])
  const now = new Date(`${day}T10:00:00`).getTime()
  const visible = remainingTimeline(segments, now)
  assert.deepEqual(visible.map(({ kind }) => kind), ['gap', 'busy', 'gap'])
  const gap = visible[0]
  assert.ok(gap.kind === 'gap')
  assert.equal(gap.start, new Date(`${day}T09:00:00`).getTime())
  assert.equal(slotInGap(gap, now)?.start, now)
  assert.equal(timelinePosition(now, [gap], [{ top: 0, height: 60 }]), 20)
  assert.equal(segments.length, 5)

  const evening = remainingTimeline(segments, new Date(`${day}T22:00:00`).getTime())
  assert.deepEqual(evening.map(({ kind }) => kind), ['gap'])
})

test('collapse trims ended events from an overlap without hiding the active task or upcoming events', () => {
  const snapshot = previewSnapshot(day)
  const sample = snapshot.events[0]
  const { segments } = projectHomeTimeline(day, [
    timedEvent(sample, 'ended', `${day}T08:30:00`, `${day}T10:00:00`),
    timedEvent(sample, 'upcoming', `${day}T10:30:00`, `${day}T11:00:00`),
  ], [block('active', 'today', `${day}T09:30:00`, `${day}T10:45:00`, snapshot)])
  const first = remainingTimeline(segments, new Date(`${day}T10:00:00`).getTime())[0]
  assert.ok(first.kind === 'busy')
  assert.deepEqual(first.activities.map(({ id }) => id), ['task:active', 'event:upcoming'])
  assert.equal(first.start, new Date(`${day}T09:30:00`).getTime())
})

test('an empty timeline keeps a schedulable gap and the shared duration scales stay bounded', () => {
  const { segments } = projectHomeTimeline(day, [], [])
  assert.deepEqual(remainingTimeline(segments, new Date(`${day}T14:00:00`).getTime()), segments)
  const minute = 60_000
  assert.ok(timelineGapHeight(5 * minute) < timelineGapHeight(30 * minute))
  assert.equal(timelineGapHeight(8 * 60 * minute), timelineGapHeight(24 * 60 * minute))
  assert.ok(timelineActivityHeight(5 * minute) < timelineActivityHeight(60 * minute))
})

test('a five-minute gap can capture a short event without crossing midnight or including elapsed time', () => {
  const start = new Date(`${day}T23:55:00`).getTime()
  const end = new Date('2026-10-23T00:00:00').getTime()
  const gap = { kind: 'gap' as const, start, end }
  assert.deepEqual(todayCaptureSlot(gap, day, null), { start, end })
  assert.deepEqual(todayCaptureSlot(gap, day, start + 60_000), { start: start + 60_000, end })
  assert.equal(todayCaptureSlot(gap, day, end - 30_000), null)
})

test('clips cross-midnight events to the selected date and keeps the overnight event active after midnight', () => {
  const sample = previewSnapshot(day).events[0]
  const { segments } = projectHomeTimeline(day, [
    timedEvent(sample, 'overnight', '2026-10-21T23:30:00', `${day}T00:30:00`),
  ], [])
  const first = remainingTimeline(segments, new Date(`${day}T00:15:00`).getTime())[0]
  assert.ok(first.kind === 'busy')
  assert.equal(first.start, new Date(`${day}T00:00:00`).getTime())
  assert.equal(first.activities[0].id, 'event:overnight')
})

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

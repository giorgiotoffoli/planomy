import assert from 'node:assert/strict'
import test from 'node:test'
import type { CalendarEventWithList, TaskWithList } from '@/types'
import { localDateAndTime } from './events.ts'
import {
  applyCategoryMutationToEvent,
  applyCategoryMutationToTask,
  applyEventMutationToEvents,
  applyEventVisualMutation,
  applyPlanTimeMutation,
  applyTaskMutationToTasks,
  applyTaskMutationToBlocks,
} from './live-mutations.ts'

const list = {
  id: 'school',
  title: 'School',
  emoji: null,
  default_view: 'list' as const,
  color: 'green' as const,
}

test('category color changes propagate to task and event summaries', () => {
  const task: TaskWithList = {
    user_id: 'user',
    id: 'task',
    list_id: list.id,
    title: 'Essay',
    completed: false,
    due_date: null,
    due_time: null,
    category_id: 'projects',
    position: 0,
    focused: false,
    stashed: false,
    list,
    category: { id: 'projects', list_id: list.id, color: null },
  }
  const event: CalendarEventWithList = {
    id: 'event',
    user_id: 'user',
    list_id: list.id,
    category_id: 'projects',
    title: 'Review',
    description: null,
    location: null,
    all_day: false,
    starts_at: '2026-10-20T14:00:00Z',
    ends_at: '2026-10-20T15:00:00Z',
    starts_on: null,
    ends_on: null,
    time_zone: 'UTC',
    recurrence_rule: null,
    created_at: '2026-10-20T00:00:00Z',
    updated_at: '2026-10-20T00:00:00Z',
    list,
    category: { id: 'projects', list_id: list.id, color: null },
  }
  const change = { categoryId: 'projects', listId: list.id, color: 'pink' as const }

  assert.equal(applyCategoryMutationToTask(task, change).category?.color, 'pink')
  assert.equal(applyCategoryMutationToEvent(event, change).category?.color, 'pink')
})

test('event visibility changes propagate without affecting other event fields', () => {
  const event: CalendarEventWithList = {
    id: 'event',
    user_id: 'user',
    list_id: list.id,
    title: 'Recurring review',
    description: null,
    location: null,
    all_day: false,
    starts_at: '2026-10-20T14:00:00Z',
    ends_at: '2026-10-20T15:00:00Z',
    starts_on: null,
    ends_on: null,
    time_zone: 'UTC',
    recurrence_rule: { frequency: 'weekly', startDate: '2026-10-20', weekdays: [2] },
    created_at: '2026-10-20T00:00:00Z',
    updated_at: '2026-10-20T00:00:00Z',
    list,
  }

  const hidden = applyEventVisualMutation(event, {
    eventId: event.id,
    showInList: false,
  }, [list])

  assert.equal(hidden.show_in_list, false)
  assert.equal(hidden.title, event.title)
  assert.deepEqual(hidden.recurrence_rule, event.recurrence_rule)
})

test('event color source changes propagate for optimistic edits and rollback', () => {
  const event: CalendarEventWithList = {
    id: 'event', user_id: 'user', list_id: list.id, title: 'Color preview',
    description: null, location: null, color: 'violet', color_source: 'automatic',
    all_day: false, starts_at: '2026-10-20T14:00:00Z', ends_at: '2026-10-20T15:00:00Z',
    starts_on: null, ends_on: null, time_zone: 'UTC', recurrence_rule: null,
    created_at: '2026-10-20T00:00:00Z', updated_at: '2026-10-20T00:00:00Z', list,
  }
  const changed = applyEventVisualMutation(event, {
    eventId: event.id, color: 'pink', colorSource: 'explicit', phase: 'optimistic',
  }, [list])
  assert.equal(changed.color, 'pink')
  assert.equal(changed.color_source, 'explicit')

  const restored = applyEventVisualMutation(changed, {
    eventId: event.id, color: event.color, colorSource: event.color_source, phase: 'rollback',
  }, [list])
  assert.equal(restored.color, 'violet')
  assert.equal(restored.color_source, 'automatic')
})

test('optimistic upserts replace existing task and event identities instead of duplicating them', () => {
  const task: TaskWithList = {
    user_id: 'user', id: 'task', list_id: null, title: 'Before', completed: false,
    due_date: null, due_time: null, position: 0, focused: false, stashed: false, list: null,
  }
  const changedTask = { ...task, title: 'After' }
  const taskResult = applyTaskMutationToTasks([task], {
    taskId: task.id, operation: 'upsert', task: changedTask,
  }, [])
  assert.equal(taskResult.length, 1)
  assert.equal(taskResult[0]?.title, 'After')

  const event: CalendarEventWithList = {
    id: 'event', user_id: 'user', list_id: null, title: 'Before', description: null,
    location: null, all_day: false, starts_at: '2026-10-20T14:00:00Z',
    ends_at: '2026-10-20T15:00:00Z', starts_on: null, ends_on: null,
    time_zone: 'UTC', recurrence_rule: null, created_at: '2026-10-20T00:00:00Z',
    updated_at: '2026-10-20T00:00:00Z', list: null,
  }
  const eventResult = applyEventMutationToEvents([event], {
    eventId: event.id, operation: 'upsert', event: { ...event, title: 'After' },
  }, [])
  assert.equal(eventResult.length, 1)
  assert.equal(eventResult[0]?.title, 'After')
})

test('plan time upserts preserve stable block identity and remove only the matching session', () => {
  const task: TaskWithList = {
    user_id: 'user', id: 'task', list_id: null, title: 'Study', completed: false,
    due_date: null, due_time: null, position: 0, focused: false, stashed: false, list: null,
  }
  const block = {
    id: 'session', task_id: task.id, user_id: 'user', starts_at: '2026-10-20T14:00:00Z',
    ends_at: '2026-10-20T14:30:00Z', status: 'scheduled' as const, task,
  }
  const changed = { ...block, starts_at: '2026-10-20T15:00:00Z' }
  const replaced = applyPlanTimeMutation([block], { action: 'upsert', taskId: task.id, block: changed })
  assert.equal(replaced.length, 1)
  assert.equal(replaced[0]?.id, block.id)
  assert.equal(replaced[0]?.starts_at, changed.starts_at)
  assert.deepEqual(applyPlanTimeMutation(replaced, { action: 'remove', taskId: task.id, blockId: block.id }), [])
})

test('recurring event deletion removes the selected range only', () => {
  const event = (id: string, date: string): CalendarEventWithList => ({
    id, user_id: 'user', list_id: null, title: date, description: null, location: null,
    all_day: false, starts_at: `${date}T14:00:00Z`, ends_at: `${date}T15:00:00Z`,
    starts_on: null, ends_on: null, time_zone: 'UTC', recurrence_rule: null,
    created_at: `${date}T00:00:00Z`, updated_at: `${date}T00:00:00Z`, list: null,
    source_event_id: 'series', occurrence_key: `${date}T14:00:00Z`,
  })
  const events = [event('one', '2026-10-20'), event('two', '2026-10-27'), event('three', '2026-11-03')]
  const result = applyEventMutationToEvents(events, {
    eventId: 'two', sourceEventId: 'series', occurrenceKey: '2026-10-27T14:00:00Z',
    scope: 'following', operation: 'delete',
  }, [])
  assert.deepEqual(result.map(item => item.id), ['one'])
})

test('recurring timing changes keep local wall time across daylight saving transitions', () => {
  const event = (id: string, startsAt: string): CalendarEventWithList => ({
    id, user_id: 'user', list_id: null, title: 'Series', description: null, location: null,
    all_day: false, starts_at: startsAt,
    ends_at: new Date(Date.parse(startsAt) + 60 * 60_000).toISOString(),
    starts_on: null, ends_on: null, time_zone: 'America/Chicago', recurrence_rule: null,
    created_at: startsAt, updated_at: startsAt, list: null, source_event_id: 'series',
    occurrence_key: startsAt,
  })
  const first = event('first', '2026-03-07T15:00:00Z')
  const second = event('second', '2026-03-14T14:00:00Z')
  const timingChange = {
    eventId: first.id,
    sourceEventId: 'series',
    occurrenceKey: first.occurrence_key,
    scope: 'all' as const,
    timing: {
      allDay: false,
      sourceStartsAt: first.starts_at,
      startsAt: '2026-03-07T16:00:00Z',
      endsAt: '2026-03-07T17:00:00Z',
    },
  }
  const optimistic = applyEventMutationToEvents([first, second], { ...timingChange, phase: 'optimistic' }, [])
  const changed = applyEventMutationToEvents(optimistic, { ...timingChange, phase: 'committed' }, [])

  assert.deepEqual(changed.map(item => localDateAndTime(item.starts_at!, item.time_zone).time), ['10:00', '10:00'])
  assert.deepEqual(changed.map(item => localDateAndTime(item.ends_at!, item.time_zone).time), ['11:00', '11:00'])
})

test('deleting one recurring task occurrence leaves its definition and other sessions', () => {
  const task: TaskWithList = {
    user_id: 'user', id: 'recurring-task', list_id: null, title: 'Practice', completed: false,
    due_date: null, due_time: null, position: 0, focused: false, stashed: false, list: null,
  }
  const blocks = ['2026-10-20', '2026-10-27'].map(date => ({
    id: `session:${date}`, task_id: task.id, user_id: 'user',
    starts_at: `${date}T14:00:00Z`, ends_at: `${date}T15:00:00Z`,
    status: 'scheduled' as const, task, occurrence_id: date,
  }))
  const change = {
    taskId: task.id,
    operation: 'delete' as const,
    occurrenceId: '2026-10-20',
    scope: 'this' as const,
  }
  assert.deepEqual(applyTaskMutationToTasks([task], change, []), [task])
  assert.deepEqual(applyTaskMutationToBlocks(blocks, change, []).map(block => block.occurrence_id), ['2026-10-27'])
})

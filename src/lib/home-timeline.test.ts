import assert from 'node:assert/strict'
import test from 'node:test'
import type { AgendaBlock, CalendarEventWithList, TaskOccurrence, TaskWithList } from '../types.ts'
import { dayBounds, MINUTE } from './agenda.ts'
import { homeTimelineWeek, projectHomeTasks, projectHomeTimeline, slotInGap, timelineActivityHeight, timelineGapHeight, timelinePosition } from './home-timeline.ts'

const day = '2026-12-27'
const date = (time: string) => new Date(day + 'T' + time)
const ms = (time: string) => date(time).getTime()

function task(id: string, fields: Partial<TaskWithList> = {}): TaskWithList {
  return { id, user_id: 'user', title: id, completed: false, list_id: null, list: null,
    due_date: null, due_time: null, focused: false, stashed: false, position: 0, ...fields }
}

function event(id: string, start: string, end: string | null): CalendarEventWithList {
  return { id, user_id: 'user', title: id, list_id: null, list: null, description: null, location: null,
    all_day: false, starts_at: date(start).toISOString(), ends_at: end ? date(end).toISOString() : null,
    starts_on: null, ends_on: null, time_zone: 'UTC', recurrence_rule: null, created_at: '', updated_at: '',
    color: 'teal' }
}

function block(task: TaskWithList, start: string, end: string | null): AgendaBlock {
  return { id: task.id, task, user_id: task.user_id, task_id: task.id, starts_at: date(start).toISOString(),
    ends_at: end ? date(end).toISOString() : null, status: 'scheduled' }
}

test('Alice sees all overlapping commitments and no gaps inside the occupied union', () => {
  const scheduled = task('Write brief', { due_date: day })
  const anytime = task('Send invoices')
  const allDay = { ...event('Conference', '00:00', null), all_day: true, starts_on: day, ends_on: '2026-12-28' }
  const timeline = projectHomeTimeline(day, [
    event('Team meeting', '10:40', '12:00'), event('Workout', '09:00', '10:00'), allDay,
  ], [block(scheduled, '09:30', '11:00')])
  assert.deepEqual(timeline.allDay.map(item => item.id), ['Conference'])
  assert.deepEqual(timeline.activities.map(item => item.id), ['event:Workout', 'task:Write brief', 'event:Team meeting'])
  assert.deepEqual(timeline.segments.map(({ kind }) => kind), ['gap', 'busy', 'gap'])
  assert.deepEqual(timeline.segments.filter(segment => segment.kind === 'busy').map(({ start, end }) => [start, end]), [[ms('09:00'), ms('12:00')]])
  const tasks = projectHomeTasks(day, [
    { task: scheduled, days: [day], sessionOccurrences: [null] },
    { task: anytime, days: [day], sessionOccurrences: [] },
  ], [], timeline.activities, date('10:45'))
  assert.deepEqual(tasks.anytime.map(entry => entry.task.id), ['Send invoices'])
})

test('Bob sees selected and due tasks without a time block, separate from unplanned and overdue tasks', () => {
  const tasks = projectHomeTasks(day, [
    { task: task('selected'), days: [day], sessionOccurrences: [] },
    { task: task('finish by 10', { due_date: day, due_time: '10:00' }), days: [], sessionOccurrences: [] },
    { task: task('completed', { completed: true }), days: [day], sessionOccurrences: [] },
    { task: task('overdue', { due_date: '2026-12-26' }), days: [], sessionOccurrences: [] },
    { task: task('unplanned'), days: [], sessionOccurrences: [] },
    { task: task('planned elsewhere'), days: ['2026-12-29'], sessionOccurrences: [] },
    { task: task('blocked elsewhere'), days: [], sessionOccurrences: [null] },
    { task: task('stashed', { stashed: true }), days: [], sessionOccurrences: [] },
  ], [], [], date('10:45'))
  assert.deepEqual(tasks.anytime.map(entry => entry.task.id), ['selected', 'finish by 10', 'completed'])
  assert.equal(tasks.anytime[2].task.completed, true)
  assert.deepEqual(tasks.unscheduled.map(entry => entry.task.id), ['unplanned'])
  assert.deepEqual(tasks.overdue.map(entry => entry.task.id), ['overdue'])
})

test('a skipped recurring time block returns its occurrence to Anytime', () => {
  const recurring = task('Daily check-in', { recurrence_rule: { frequency: 'daily', startDate: day } })
  const occurrence: TaskOccurrence = {
    id: 'occurrence', task_id: recurring.id, user_id: recurring.user_id, occurrence_date: day,
    completed: false, skipped: false, cancelled: false, created_at: '', updated_at: '',
  }
  const timeline = projectHomeTimeline(day, [], [
    { ...block(recurring, '09:00', '09:30'), occurrence, status: 'skipped' },
  ])
  const planning = [{ task: recurring, days: [], sessionOccurrences: [] }]
  assert.equal(timeline.activities.length, 0)
  assert.equal(projectHomeTasks(day, planning, [occurrence], timeline.activities, date('09:15')).anytime[0].occurrence?.id, 'occurrence')
  assert.equal(projectHomeTasks('2026-12-28', planning, [], [], date('09:15')).anytime.length, 0)
})

test('empty and DST days retain exact local bounds; other dates use their own week and all-day ranges', () => {
  const spring = '2026-03-08'
  const timeline = projectHomeTimeline(spring, [], [])
  const bounds = dayBounds(spring)
  assert.deepEqual(timeline.segments, [{ kind: 'gap', start: bounds.start, end: bounds.end }])
  assert.deepEqual(homeTimelineWeek(day, 1), ['2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24', '2026-12-25', '2026-12-26', '2026-12-27'])
  const allDay = { ...event('Conference', '00:00', null), all_day: true, starts_on: day, ends_on: '2026-12-28' }
  assert.equal(projectHomeTimeline('2026-12-28', [allDay], []).allDay.length, 0)
})

test('cross-midnight commitments clip to the day and point events remain visible', () => {
  const overnight = { ...event('Overnight', '00:00', '02:00'), starts_at: new Date('2026-12-26T23:00').toISOString() }
  const timeline = projectHomeTimeline(day, [overnight, event('Reminder', '12:00', null)], [])
  assert.equal(timeline.activities[0].start, dayBounds(day).start)
  assert.equal(timeline.activities[1].start, timeline.activities[1].end)
})

test('scheduled drop slots snap without crossing the end of a gap', () => {
  const start = ms('08:03')
  const end = ms('08:26')
  const gap = { kind: 'gap' as const, start, end }
  assert.deepEqual(slotInGap(gap, start), { start: ms('08:05'), end })
  assert.equal(slotInGap(gap, end - 13 * MINUTE), null)
  assert.deepEqual(slotInGap({ ...gap, end: ms('14:00') }, ms('09:11')), { start: ms('09:15'), end: ms('09:45') })
})

test('free gaps compress independently of scheduled cards, including overnight gaps', () => {
  assert.deepEqual([1, 5, 15, 30, 60, 120, 240, 480, 600].map(minutes => timelineGapHeight(minutes * MINUTE)),
    [20, 20, 24, 30, 36, 40, 44, 48, 48])
  assert.deepEqual([0, 15, 30, 60, 120, 240, 480, 600].map(minutes => timelineActivityHeight(minutes * MINUTE)),
    [36, 40, 48, 64, 100, 144, 180, 180])
  assert(timelineGapHeight(22 * MINUTE) > 24 && timelineGapHeight(22 * MINUTE) < 30)
  assert(timelineActivityHeight(90 * MINUTE) > 64)
})

test('the Now marker interpolates in each measured gap or overlapping group', () => {
  const timeline = projectHomeTimeline(day, [
    event('first', '08:00', '10:00'), event('overlap', '09:30', '11:00'),
  ], [])
  const geometry = [{ top: 6, height: 48 }, { top: 54, height: 190 }, { top: 244, height: 48 }]
  assert.equal(timelinePosition(ms('04:00'), timeline.segments, geometry), 30)
  assert.equal(timelinePosition(ms('08:00'), timeline.segments, geometry), 54)
  assert.equal(timelinePosition(ms('09:30'), timeline.segments, geometry), 149)
  assert.equal(timelinePosition(ms('11:00'), timeline.segments, geometry), 244)
  assert.equal(timelinePosition(dayBounds(day).end, timeline.segments, geometry), undefined)
})

test('a rescheduled block keeps its duration and rejects a gap that is too short', () => {
  const start = ms('11:00')
  const end = ms('12:00')
  const gap = { kind: 'gap' as const, start, end }
  assert.equal(slotInGap(gap, start, 90 * MINUTE), null)
  assert.deepEqual(slotInGap(gap, start, 50 * MINUTE), { start, end: ms('11:50') })
  assert.deepEqual(slotInGap({ ...gap, start: ms('11:03'), end: ms('11:18') }, ms('11:03')), {
    start: ms('11:03'), end: ms('11:18'),
  })
})

test('a fully scheduled day and adjacent activities produce no zero-length free gaps', () => {
  const overnight = { ...event('night', '00:00', '12:00'), starts_at: new Date('2026-12-26T23:00').toISOString() }
  const later = { ...event('day', '12:00', null), ends_at: new Date('2026-12-28T00:00').toISOString() }
  const timeline = projectHomeTimeline(day, [overnight, later], [])
  assert.deepEqual(timeline.segments.map(segment => segment.kind), ['busy', 'busy'])
})

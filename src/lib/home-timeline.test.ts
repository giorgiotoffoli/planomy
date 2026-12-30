import assert from 'node:assert/strict'
import test from 'node:test'
import type { AgendaBlock, CalendarEventWithList, TaskOccurrence, TaskWithList } from '../types.ts'
import { dayBounds, MINUTE } from './agenda.ts'
import { addCalendarDays } from './today.ts'
import { homeTimelineWeek, layoutTimelineOverlap, projectHomeTasks, projectHomeTimeline, slotInGap, snapTimelineInstant, timelineActivityHeight, timelineCreationDefaultDuration, timelineDayClock, timelineDragRange, timelineDropAction, timelineDurationAfterKindSwitch, timelineGapHeight, timelineGestureActivated, timelineInstantAtPosition, timelineInstantAtRangePosition, timelineInstantFromAnchor, timelineMoveRange, timelinePointerOffset, timelinePosition, timelinePositionForRange, timelineResizeRange, timelineScrollMapping, timelineAvailableGap, timelineCaptureSlot, timelineCardHeight, timelineThreadHeight, timelineThreadNeighbors } from './home-timeline.ts'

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

test('date-strip arithmetic crosses daylight-saving, leap-day, month, and year boundaries', () => {
  assert.equal(addCalendarDays('2026-03-07', 2), '2026-03-09')
  assert.equal(addCalendarDays('2024-02-28', 1), '2024-02-29')
  assert.equal(addCalendarDays('2024-02-29', 1), '2024-03-01')
  assert.equal(addCalendarDays('2026-12-31', 1), '2027-01-01')
  assert.equal(addCalendarDays('2027-01-01', -1), '2026-12-31')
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

test('duration geometry grows nonlinearly without flattening long intervals', () => {
  const gap25Minutes = timelineGapHeight(25 * MINUTE)
  const gapSixHours = timelineGapHeight(6 * 60 * MINUTE)
  const gapTwelveHours = timelineGapHeight(12 * 60 * MINUTE)
  assert(gap25Minutes >= 28 && gap25Minutes < 34)
  assert(gapSixHours > gap25Minutes * 2)
  assert(gapTwelveHours > gapSixHours)
  assert(gapSixHours - gap25Minutes > gapTwelveHours - gapSixHours)
  assert(timelineGapHeight(24 * 60 * MINUTE) > gapTwelveHours)

  const five = timelineActivityHeight(5 * MINUTE)
  const fifteen = timelineActivityHeight(15 * MINUTE)
  const thirty = timelineActivityHeight(30 * MINUTE)
  const hour = timelineActivityHeight(60 * MINUTE)
  assert.equal(five, 34)
  assert(fifteen > five + 5)
  assert(thirty > fifteen + 5)
  assert(hour > thirty + 8)
  assert(timelineActivityHeight(10 * 60 * MINUTE) > timelineActivityHeight(8 * 60 * MINUTE))
})

test('desktop cards and threads have separate, bounded duration scales', () => {
  assert.equal(timelineCardHeight(0), 38)
  assert(timelineCardHeight(15 * MINUTE) < timelineCardHeight(60 * MINUTE))
  assert.equal(timelineCardHeight(24 * 60 * MINUTE), 180)
  assert.equal(timelineThreadHeight(0), 12)
  const short = timelineThreadHeight(5 * MINUTE)
  const medium = timelineThreadHeight(30 * MINUTE)
  const long = timelineThreadHeight(180 * MINUTE)
  assert(short < medium && medium < long)
  assert(medium - short > (long - medium) / 6)
  assert(timelineThreadHeight(24 * 60 * MINUTE) <= 108)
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
  assert.equal(timelinePosition(dayBounds(day).end, timeline.segments, geometry), 292)
})

test('the live clock only appears within the selected local day', () => {
  const bounds = dayBounds(day)
  assert.deepEqual(timelineDayClock(bounds.start - 1, bounds), { now: null, pastDay: false })
  assert.deepEqual(timelineDayClock(bounds.start, bounds), { now: bounds.start, pastDay: false })
  assert.deepEqual(timelineDayClock(bounds.end, bounds), { now: null, pastDay: true })
})

test('restoring the scroll position uses measured thread and card geometry', () => {
  const bounds = dayBounds(day)
  const timeline = projectHomeTimeline(day, [event('meeting', '09:00', '10:00')], [])
  const geometry = [{ top: 0, height: 65 }, { top: 65, height: 80 }, { top: 145, height: 100 }]
  const mapping = timelineScrollMapping(bounds, timeline.segments, geometry, 6, 200)
  assert.equal(mapping.scrollTopForInstant(ms('09:30')), 111)
  assert.equal(mapping.instantAtScrollOffset(111), ms('09:30'))
  assert.equal(mapping.scrollTopForInstant(ms('09:30'), 60), 51)
  assert.equal(mapping.scrollTopForInstant(bounds.start), 0)
  assert.equal(mapping.scrollTopForInstant(bounds.end), 200)
})

test('threads join visible neighbors and free time starts after the occupied union', () => {
  const timeline = projectHomeTimeline(day, [
    event('long', '09:00', '12:00'), event('contained', '10:00', '10:30'),
    event('next', '12:30', '13:00'),
  ], [])
  const { from, to } = timelineThreadNeighbors(timeline.segments, 2)
  assert.equal(from?.id, 'event:long')
  assert.equal(to?.id, 'event:next')
  assert.deepEqual(timeline.segments[2], { kind: 'gap', start: ms('12:00'), end: ms('12:30') })
  assert.equal(timelineThreadNeighbors(timeline.segments, 0).from, undefined)
  assert.equal(timelineThreadNeighbors(timeline.segments, 4).to, undefined)
})

test('transitive overlaps share a scale, mixed commitments keep their times, and clear lanes are reclaimed', () => {
  const timeline = projectHomeTimeline(day, [
    event('A', '09:00', '10:00'), event('B', '09:30', '11:00'),
    event('C', '09:45', '10:00'), event('D', '10:15', '11:05'),
  ], [block(task('E', { completed: true }), '10:00', '10:15')])
  const cluster = timeline.segments[1]
  assert(cluster.kind === 'busy')
  const layout = layoutTimelineOverlap(cluster)
  assert.equal(layout.columns, 3)
  assert(layout.readable)
  assert.deepEqual(layout.cards.map(({ activity, column, span }) => [activity.id, column, span]), [
    ['event:A', 0, 1], ['event:B', 1, 1], ['event:C', 2, 1], ['task:E', 0, 1], ['event:D', 0, 1],
  ])
  for (const card of layout.cards) {
    assert.equal(card.top * (cluster.end - cluster.start), card.activity.start - cluster.start)
    assert.equal(card.height * (cluster.end - cluster.start), card.activity.end - card.activity.start)
  }
  const reclaimed = projectHomeTimeline(day, [
    event('anchor', '09:00', '12:00'), event('left', '09:15', '10:00'),
    event('right', '09:30', '10:00'), event('wide', '10:00', '11:00'),
  ], []).segments[1]
  assert(reclaimed.kind === 'busy')
  assert.equal(layoutTimelineOverlap(reclaimed).cards.at(-1)?.span, 2)
})

test('coincident intervals, point commitments and midnight clipping keep accurate lane geometry', () => {
  const midnight = { ...event('overnight', '00:00', '12:00'), starts_at: new Date('2026-12-26T23:00:00').toISOString() }
  const timeline = projectHomeTimeline(day, [
    midnight, event('same start', '00:00', '09:00'), event('same span', '00:00', '09:00'),
    event('point', '09:10', null), event('short', '10:30', '10:30:20'), event('adjacent', '12:00', '14:00'),
  ], [])
  const cluster = timeline.segments[0]
  assert(cluster.kind === 'busy')
  const layout = layoutTimelineOverlap(cluster)
  assert.equal(layout.columns, 3)
  assert.equal(layout.cards[0].top, 0)
  assert.equal(layout.cards[0].height, 1)
  assert.equal(layout.cards[3].height, 0)
  assert(!layout.readable)
  assert.equal(timeline.segments[1].start, cluster.end)
  assert.equal(timelineThreadNeighbors(timeline.segments, 1).from?.id, 'event:overnight')
})

test('short tasks and point events stay readable inside long overlaps', () => {
  const timeline = projectHomeTimeline(day, [
    event('long', '08:00', '18:00'),
    event('point', '12:00', null),
  ], [block(task('short'), '09:00', '09:15'), block(task('next'), '09:15', '09:30')])
  const cluster = timeline.segments[1]
  assert(cluster.kind === 'busy')
  const layout = layoutTimelineOverlap(cluster)
  assert.equal(layout.columns, 2)
  const fitted = layout.fitted
  assert(fitted)
  assert(fitted.height <= 640)
  const [, short, next, point] = fitted.cards
  for (const card of fitted.cards) assert(card.height * fitted.height >= 74 - 0.01)
  assert(Math.abs(short.top + short.height - next.top) < 0.000001)
  assert(point.top > next.top + next.height)

  const geometry = [{ top: 0, height: 30 }, { ...fitted, top: 30 }, { top: 30 + fitted.height, height: 30 }]
  for (const time of ['09:00', '09:05', '09:15', '12:00', '12:01']) {
    const instant = ms(time)
    const y = timelinePosition(instant, timeline.segments, geometry)
    assert(y !== undefined)
    assert.equal(timelineInstantAtPosition(y, timeline.segments, geometry), instant)
  }
})

test('capture fits the earliest available time and can shrink below its default', () => {
  const gap = { kind: 'gap' as const, start: ms('09:03'), end: ms('09:20') }
  assert.deepEqual(timelineCaptureSlot(gap, 'task'), { start: gap.start, end: ms('09:08') })
  const current = timelineAvailableGap(gap, ms('09:16'))
  assert.deepEqual(timelineCaptureSlot(current, 'task'), { start: current.start, end: gap.end })
  assert.deepEqual(timelineCaptureSlot(current, 'event'), { start: current.start, end: gap.end })
  assert.equal(timelineAvailableGap(gap, gap.end), gap)
  const tiny = { start: gap.end - 30_000, end: gap.end }
  assert.equal(timelineCaptureSlot(tiny, 'task'), null)
  assert.deepEqual(timelineCaptureSlot(tiny, 'event'), tiny)
})

test('compressed segment coordinates map both ways and retain five-minute scheduling precision', () => {
  const timeline = projectHomeTimeline(day, [event('focus', '09:00', '10:00')], [])
  const geometry = [
    { top: 0, height: 120 },
    { top: 120, height: 96 },
    { top: 216, height: 240 },
  ]
  const instant = ms('14:35')
  const position = timelinePosition(instant, timeline.segments, geometry)
  assert.equal(position, 216 + 240 * (275 / 840))
  assert.equal(timelineInstantAtPosition(position!, timeline.segments, geometry), instant)
  assert.equal(timelineInstantAtPosition(-20, timeline.segments, geometry), dayBounds(day).start)
  assert.equal(timelineInstantAtPosition(500, timeline.segments, geometry), dayBounds(day).end)
  const gap = timeline.segments[2]!
  const expandedHeight = 600
  assert.equal(timelineInstantFromAnchor(instant, 0, gap.start, gap.end, expandedHeight), instant)
  assert.equal(timelineInstantFromAnchor(instant, expandedHeight, gap.start, gap.end, expandedHeight), gap.end)
  assert.equal(timelineInstantFromAnchor(instant, -expandedHeight, gap.start, gap.end, expandedHeight), gap.start)
  assert.equal(snapTimelineInstant(ms('14:32')), ms('14:30'))
  assert.equal(snapTimelineInstant(ms('14:33')), ms('14:35'))
})

test('empty DST, dense overlaps, adjacent five-minute items, and overnight ranges round-trip', () => {
  const springDay = '2026-03-08'
  const empty = projectHomeTimeline(springDay, [], [])
  const springBounds = dayBounds(springDay)
  const emptyGeometry = [{ top: 12, height: timelineGapHeight(springBounds.end - springBounds.start) }]
  for (const progress of [0, 0.2, 0.5, 0.8, 1]) {
    const instant = springBounds.start + (springBounds.end - springBounds.start) * progress
    const position = timelinePosition(instant, empty.segments, emptyGeometry)
    assert.notEqual(position, undefined)
    const roundTrip = timelineInstantAtPosition(position!, empty.segments, emptyGeometry)
    assert(Math.abs(roundTrip! - instant) < 1)
  }

  const busy = projectHomeTimeline(day, [
    event('overlap-one', '08:00', '09:00'), event('overlap-two', '08:30', '09:15'),
    { ...event('overnight', '00:00', '01:00'), starts_at: new Date('2026-12-26T23:00:00').toISOString() },
  ], [block(task('five-one'), '09:15', '09:20'), block(task('five-two'), '09:20', '09:25')])
  assert(busy.segments.some(segment => segment.kind === 'busy' && segment.activities.length === 2))
  const geometry: Array<{ top: number; height: number }> = []
  let top = 0
  for (const segment of busy.segments) {
    const height = segment.kind === 'gap'
      ? timelineGapHeight(segment.end - segment.start)
      : Math.max(...segment.activities.map(item => timelineActivityHeight(item.end - item.start))) * segment.activities.length
    geometry.push({ top, height })
    top += height
  }
  for (const [index, segment] of busy.segments.entries()) {
    const sample = segment.start + (segment.end - segment.start) / 2
    const position = timelinePosition(sample, busy.segments, geometry)
    assert.notEqual(position, undefined)
    const roundTrip = timelineInstantAtPosition(position!, busy.segments, geometry)
    assert(Math.abs(roundTrip! - sample) < 1, `segment ${index} did not round-trip`)
  }

  const point = projectHomeTimeline(day, [event('point', '12:00', null)], [])
  const pointGeometry = [{ top: 0, height: 30 }, { top: 30, height: 34 }, { top: 64, height: 30 }]
  assert.equal(timelinePosition(ms('12:00'), point.segments, pointGeometry), 47)
  assert.equal(timelineInstantAtPosition(47, point.segments, pointGeometry), ms('12:00'))

  assert.equal(timelinePositionForRange(ms('09:10'), ms('09:00'), ms('09:20'), 40, 80), 80)
  assert.equal(timelineInstantAtRangePosition(80, ms('09:00'), ms('09:20'), 40, 80), ms('09:10'))
  assert.equal(timelineInstantAtRangePosition(160, ms('09:00'), ms('09:20'), 40, 80, false), ms('09:30'))
})

test('drag creation supports either direction and resize keeps a five-minute minimum', () => {
  assert.deepEqual(timelineDragRange(ms('10:30'), ms('11:10')), { start: ms('10:30'), end: ms('11:10') })
  assert.deepEqual(timelineDragRange(ms('11:10'), ms('10:30')), { start: ms('10:30'), end: ms('11:10') })
  assert.deepEqual(timelineDragRange(ms('10:32'), ms('10:33')), { start: ms('10:30'), end: ms('10:35') })
  assert.deepEqual(timelineResizeRange(ms('10:00'), ms('11:00'), 'end', ms('09:58')), {
    start: ms('10:00'), end: ms('10:05'),
  })
  assert.deepEqual(timelineResizeRange(ms('10:00'), ms('11:00'), 'start', ms('11:02')), {
    start: ms('10:55'), end: ms('11:00'),
  })
})

test('creation defaults, type switching, movement thresholds, and shorter existing items stay precise', () => {
  assert.equal(timelineCreationDefaultDuration('event'), 15 * MINUTE)
  assert.equal(timelineCreationDefaultDuration('task'), 5 * MINUTE)
  assert.equal(timelineDurationAfterKindSwitch(15 * MINUTE, 'task', false), 5 * MINUTE)
  assert.equal(timelineDurationAfterKindSwitch(12 * MINUTE, 'task', true), 12 * MINUTE)
  assert.equal(timelineGestureActivated(4), false)
  assert.equal(timelineGestureActivated(5), true)
  assert.equal(timelinePointerOffset(25, 0, 100, 20 * MINUTE), 5 * MINUTE)
  assert.deepEqual(timelineResizeRange(ms('10:00'), ms('10:02'), 'end', ms('09:40')), {
    start: ms('10:00'), end: ms('10:02'),
  })
})

test('moving an item snaps its start and preserves its full duration', () => {
  assert.deepEqual(timelineMoveRange(ms('10:00'), ms('11:20'), ms('13:02')), {
    start: ms('13:00'), end: ms('14:20'),
  })
  assert.deepEqual(timelineMoveRange(ms('10:00'), ms('10:02'), ms('13:02')), {
    start: ms('13:00'), end: ms('13:02'),
  })
})

test('cross-section drag routes reuse the same task identity and reject invalid targets', () => {
  assert.equal(timelineDropAction('task', 'timeline-gap'), 'schedule')
  assert.equal(timelineDropAction('task', 'timeline-track'), 'schedule')
  assert.equal(timelineDropAction('timeline-session', 'timeline-anytime'), 'move-to-anytime')
  assert.equal(timelineDropAction('timeline-session', 'timeline-unscheduled'), 'move-to-unscheduled')
  assert.equal(timelineDropAction('task', 'timeline-unscheduled'), 'move-to-unscheduled')
  assert.equal(timelineDropAction('timeline-event', 'timeline-track'), 'schedule')
  assert.equal(timelineDropAction('timeline-event', 'timeline-anytime'), null)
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

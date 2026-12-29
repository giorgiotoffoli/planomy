'use client'

import { useDndContext, useDraggable, useDroppable } from '@dnd-kit/core'
import { ArrowDownToLine, GripVertical, MapPin, Plus, Repeat, Sprout } from 'lucide-react'
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import CalendarItemContent from '@/components/calendar/calendar-item-content'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { dayBounds, MINUTE, SLOT_MINUTES } from '@/lib/agenda'
import { projectCalendarItems } from '@/lib/calendar-items'
import { formatTime, type TimeFormat } from '@/lib/calendar-preferences'
import { slotInGap, timelineActivityHeight, timelineGapHeight, timelinePosition, type projectHomeTimeline, type TimelineActivity, type TimelineGap } from '@/lib/home-timeline'
import { listColorCssValue, resolveEventColor, resolveInheritedColor } from '@/lib/list-colors'
import type { AgendaBlock, CalendarEventWithList } from '@/types'
import styles from './home-timeline.module.css'

type Timeline = ReturnType<typeof projectHomeTimeline>

function activityColor(activity: TimelineActivity) {
  if (activity.kind === 'event') {
    const event = activity.event
    return resolveEventColor(event.color, event.category?.color, event.list?.color)
  }
  const { task } = activity.block
  return resolveInheritedColor(task.category?.color, task.list?.color)
}

function durationLabel(ms: number) {
  const minutes = Math.floor(ms / MINUTE)
  if (minutes === 0) return 'Less than 1 min'
  const hours = Math.floor(minutes / 60)
  const remainder = minutes % 60
  return [hours ? hours + ' hr' : '', remainder ? remainder + ' min' : ''].filter(Boolean).join(' ')
}

function dateHeading(day: string, now: number | null, hasAllDay: boolean) {
  if (now !== null) return hasAllDay ? 'No timed activities today' : 'Nothing scheduled today'
  const label = new Intl.DateTimeFormat(undefined, {
    weekday: 'long', month: 'long', day: 'numeric',
  }).format(new Date(day + 'T12:00:00'))
  return hasAllDay ? `No timed activities on ${label}` : `Nothing scheduled for ${label}`
}

function Gap({ gap, now, pastDay, emptyTitle, timeFormat, onCapture }: {
  gap: TimelineGap
  now: number | null
  pastDay: boolean
  emptyTitle?: string
  timeFormat: TimeFormat
  onCapture: (slot: { start: number; end: number }) => void
}) {
  const { active } = useDndContext()
  const source = active?.data.current
  const draggedBlock = source?.kind === 'timeline-session' ? source.block as AgendaBlock : null
  const duration = draggedBlock
    ? draggedBlock.ends_at ? Date.parse(draggedBlock.ends_at) - Date.parse(draggedBlock.starts_at) : SLOT_MINUTES * MINUTE
    : undefined
  const isCurrent = now !== null && now >= gap.start && now < gap.end
  const availableFrom = isCurrent ? now : gap.start
  const slot = slotInGap(gap, availableFrom, duration)
  const capture = slotInGap(gap, availableFrom) ?? { start: availableFrom, end: gap.end }
  const draggingTask = source?.kind === 'task' || source?.kind === 'timeline-session'
  const { setNodeRef, isOver } = useDroppable({
    id: 'gap:' + gap.start,
    data: { kind: 'timeline-gap', slot },
    disabled: !slot,
  })
  const range = formatTime(gap.start, timeFormat) + ' – ' + formatTime(gap.end, timeFormat)
  const label = durationLabel(gap.end - availableFrom) + ' free'
  const phase = pastDay || (now !== null && now >= gap.end) ? 'past' : isCurrent ? 'current' : undefined

  return (
    <div ref={setNodeRef} className={styles.gap} data-empty={Boolean(emptyTitle) || undefined} data-drop-ready={Boolean(draggingTask && slot)}
      data-over={isOver} data-phase={phase}
      style={{ '--gap-height': timelineGapHeight(gap.end - gap.start) + 'px' } as CSSProperties}>
      <Tooltip>
        <TooltipTrigger asChild>
          <button type="button" className={styles.gapAction} data-current-target={isCurrent || undefined}
            aria-hidden={Boolean(emptyTitle) || undefined} tabIndex={emptyTitle ? -1 : undefined}
            aria-label={emptyTitle ? undefined : label + '. Add to the free interval at ' + formatTime(capture.start, timeFormat)}
            onClick={() => onCapture(capture)}>
            <span>{label}</span>
            <Plus aria-hidden="true" />
          </button>
        </TooltipTrigger>
        <TooltipContent side="top" sideOffset={4}>{range}</TooltipContent>
      </Tooltip>
      {isOver && slot && (
        <span className={styles.dropPreview} role="status">
          <ArrowDownToLine aria-hidden="true" />
          {formatTime(slot.start, timeFormat)} – {formatTime(slot.end, timeFormat)}
        </span>
      )}
    </div>
  )
}

function ActivityMetadata({ item }: { item: TimelineActivity }) {
  const duration = item.end - item.start
  if (duration < 45 * MINUTE) return null
  const task = item.kind === 'task' ? item.block.task : undefined
  const event = item.kind === 'event' ? item.event : undefined
  const list = task?.list ?? event?.list
  const repeating = Boolean(task?.recurrence_rule ?? event?.recurrence_rule)
  const description = task?.notes ?? event?.description

  return (
    <div className={styles.metadata}>
      <div className={styles.metadataLine}>
        {event?.location && <span><MapPin aria-hidden="true" />{event.location}</span>}
        {list && <span>{list.title}</span>}
        {repeating && <span><Repeat aria-hidden="true" /> Repeats</span>}
        <span>{durationLabel(duration)}</span>
      </div>
      {description && duration >= 90 * MINUTE && <p>{description}</p>}
    </div>
  )
}

function ScheduledTask({ block, timeFormat, onComplete, onEdit, onAnytime, busy }: {
  block: AgendaBlock
  timeFormat: TimeFormat
  onComplete: (block: AgendaBlock) => void
  onEdit: (block: AgendaBlock) => void
  onAnytime: (block: AgendaBlock) => void
  busy: boolean
}) {
  const { setNodeRef, setActivatorNodeRef, attributes, listeners, isDragging } = useDraggable({
    id: 'session:' + (block.id ?? block.task_id),
    data: { kind: 'timeline-session', block },
    disabled: !block.id || busy,
  })
  const item = projectCalendarItems([], [block], [])[0]
  return (
    <div ref={setNodeRef} className={styles.scheduledTask} data-dragging={isDragging}>
      <button ref={setActivatorNodeRef} {...attributes} {...listeners} type="button"
        disabled={!block.id || busy} aria-label={`Drag ${block.task.title} to reschedule or move to Anytime`}
        className={styles.grip}>
        <GripVertical className="size-4" aria-hidden="true" />
      </button>
      <CalendarItemContent item={item} compact timeFormat={timeFormat}
        onToggleComplete={() => onComplete(block)} onOpen={() => onEdit(block)} />
      {block.id && <Button type="button" size="icon-sm" variant="ghost" disabled={busy} title="Move to Anytime" className={styles.secondaryControl}
        aria-label={`Move ${block.task.title} to Anytime`} onClick={() => onAnytime(block)}>
        <ArrowDownToLine aria-hidden="true" />
      </Button>}
    </div>
  )
}

function EventCard({ event, timeFormat, onEvent, item }: {
  event: CalendarEventWithList
  item?: TimelineActivity
  timeFormat: TimeFormat
  onEvent: (event: CalendarEventWithList) => void
}) {
  return (
    <button type="button" className={styles.eventButton} onClick={() => onEvent(event)}>
      <CalendarItemContent item={{ id: event.id, kind: 'event', event }} compact timeFormat={timeFormat} />
      {item && <ActivityMetadata item={item} />}
    </button>
  )
}

export function TimelineOverview({ timeline, now, timeFormat, onEvent }: {
  timeline: Timeline
  now: number | null
  timeFormat: TimeFormat
  onEvent: (event: CalendarEventWithList) => void
}) {
  const { activities, allDay } = timeline
  const current = now === null ? [] : activities.filter(item => item.start <= now && now < item.end)
  const next = now === null ? undefined : activities.find(item => item.start > now)
  const free = now === null ? undefined : timeline.segments.find(segment =>
    segment.kind === 'gap' && segment.start <= now && now < segment.end,
  )
  const title = (item: TimelineActivity) => item.kind === 'event' ? item.event.title : item.block.task.title

  const showSummary = now !== null && activities.length > 0
  if (!showSummary && !allDay.length) return null

  return (
    <div className={styles.timeline}>
      {showSummary && (
        <div className={styles.summary} role="group" aria-label="Schedule at a glance">
          <div>
            <span className={styles.summaryLabel}>Now <time>{formatTime(now, timeFormat)}</time></span>
            <p>{current.length ? current.map(title).join(', ') : free ? durationLabel(free.end - now) + ' free' : 'Free time'}</p>
          </div>
          {next && <div>
            <span className={styles.summaryLabel}>Next <time>{formatTime(next.start, timeFormat)}</time></span>
            <p>{title(next)}</p>
          </div>}
        </div>
      )}
      {allDay.length > 0 && (
        <section aria-label="All-day events" className={styles.allDay}>
          <span className="text-xs font-medium text-muted-foreground">All day</span>
          <ul className="grid min-w-0 max-h-36 gap-1.5 overflow-auto">
            {allDay.map(event => (
              <li key={event.id} className={styles.block}
                style={{ '--activity-color': listColorCssValue(resolveEventColor(event.color, event.category?.color, event.list?.color)) } as CSSProperties}>
                <EventCard event={event} timeFormat={timeFormat} onEvent={onEvent} />
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}

export function DailyTimeline({ timeline, day, now, pastDay, timeFormat, onCapture, onEvent, onComplete, onEdit, onAnytime, isBusy }: {
  timeline: Timeline
  day: string
  now: number | null
  pastDay: boolean
  timeFormat: TimeFormat
  onCapture: (slot: { start: number; end: number }) => void
  onEvent: (event: CalendarEventWithList) => void
  onComplete: (block: AgendaBlock) => void
  onEdit: (block: AgendaBlock) => void
  onAnytime: (block: AgendaBlock) => void
  isBusy: (taskId: string) => boolean
}) {
  const trackRef = useRef<HTMLDivElement>(null)
  const markerRef = useRef<HTMLButtonElement>(null)
  const hasPositioned = useRef(false)
  const [geometry, setGeometry] = useState<{ stops: string; segments: Array<{ top: number; height: number }> }>()
  const { active } = useDndContext()
  const { activities, allDay, segments } = timeline
  const empty = activities.length === 0
  const dragging = active?.data.current?.kind === 'task' || active?.data.current?.kind === 'timeline-session'
  const emptyTitle = dateHeading(day, now, allDay.length > 0)
  const emptyGap = segments.find((segment): segment is TimelineGap => segment.kind === 'gap')
  const bounds = dayBounds(day)
  const emptyTarget = emptyGap ?? { kind: 'gap' as const, ...bounds }
  const availableFrom = now !== null && now >= emptyTarget.start && now < emptyTarget.end ? now : emptyTarget.start
  const emptyCapture = slotInGap(emptyTarget, availableFrom) ?? { start: availableFrom, end: emptyTarget.end }

  useEffect(() => {
    const track = trackRef.current
    if (!track) return

    function measure() {
      if (!track) return
      const trackBox = track.getBoundingClientRect()
      if (!trackBox.height) return
      const stops = Array.from(track.querySelectorAll<HTMLElement>('[data-rail-color]')).flatMap(anchor => {
        const color = anchor.dataset.railColor
        if (!color) return []
        const box = anchor.getBoundingClientRect()
        const offset = box.top - trackBox.top + box.height / 2
        return [color + ' ' + (100 * offset / trackBox.height).toFixed(2) + '%']
      })
      setGeometry({
        stops: stops.length > 1 ? stops.join(', ') : stops[0]?.split(' ')[0] ?? '',
        segments: Array.from(track.querySelectorAll<HTMLElement>('[data-segment]')).map(node => {
          const box = node.getBoundingClientRect()
          return { top: box.top - trackBox.top, height: box.height }
        }),
      })
    }

    const observer = new ResizeObserver(measure)
    observer.observe(track)
    track.querySelectorAll('[data-segment]').forEach(node => observer.observe(node))
    const frame = requestAnimationFrame(measure)
    return () => { observer.disconnect(); cancelAnimationFrame(frame) }
  }, [timeline])

  const markerTop = now !== null && geometry ? timelinePosition(now, segments, geometry.segments) : undefined

  function focusCurrent() {
    const block = trackRef.current?.querySelector<HTMLElement>('[data-phase="current"]:not([data-over])')
    const target = block ?? trackRef.current?.querySelector<HTMLElement>('[data-current-target="true"]')
    target?.focus()
  }

  useEffect(() => {
    if (empty || markerTop === undefined || hasPositioned.current || !markerRef.current) return
    hasPositioned.current = true
    const scroll = markerRef.current.closest<HTMLElement>('[data-timeline-scroll]')
    if (!scroll) return
    const offset = markerRef.current.getBoundingClientRect().top - scroll.getBoundingClientRect().top
    scroll.scrollTop += offset - scroll.clientHeight * 0.35
  }, [empty, markerTop])

  return (
    <TooltipProvider delayDuration={350}>
      <div className={styles.timeline}>
        <div ref={trackRef} className={styles.track} data-empty={empty || undefined} data-dragging={dragging || undefined}
          role="group" aria-label="Timed schedule">
          <div className={styles.rail} aria-hidden="true" style={now === null
            ? { background: 'var(--border-subtle)' }
            : empty && markerTop !== undefined && geometry?.segments[0]?.height ? {
              '--now-stop': Math.max(0, Math.min(100, (markerTop - geometry.segments[0].top) / geometry.segments[0].height * 100)) + '%',
              background: 'linear-gradient(to bottom, transparent 0%, color-mix(in oklab, var(--list-color-teal) 18%, transparent) clamp(0%, calc(var(--now-stop) - 18%), 100%), var(--list-color-teal) var(--now-stop), color-mix(in oklab, var(--list-color-teal) 18%, transparent) clamp(0%, calc(var(--now-stop) + 18%), 100%), transparent 100%)',
            } as CSSProperties
            : !empty && geometry?.stops ? {
              background: geometry.stops.includes(',') ? `linear-gradient(in oklab, ${geometry.stops})` : geometry.stops,
            } : undefined} />
          {markerTop !== undefined && now !== null && (
            <Tooltip>
              <TooltipTrigger asChild>
                <button type="button" ref={markerRef} className={styles.nowMarker} onClick={focusCurrent}
                  aria-label={(empty ? 'Focus scheduling at ' : 'Focus current activity at ') + formatTime(now, timeFormat)} style={{ top: markerTop }}>
                  {empty && <time aria-hidden="true" className={styles.nowTime}>{formatTime(now, timeFormat)}</time>}
                </button>
              </TooltipTrigger>
              <TooltipContent side="left" sideOffset={6}>{formatTime(now, timeFormat)}</TooltipContent>
            </Tooltip>
          )}
          {segments.map((segment, index) => {
            const key = segment.kind + ':' + segment.start + ':' + index
            if (segment.kind === 'gap') return (
              <div key={key} data-segment className={styles.segment}
                style={{ '--gap-grow': timelineGapHeight(segment.end - segment.start) } as CSSProperties}>
                <div aria-hidden="true" />
                <Gap gap={segment} now={now} pastDay={pastDay} emptyTitle={empty ? emptyTitle : undefined} timeFormat={timeFormat} onCapture={onCapture} />
              </div>
            )
            return (
              <div key={key} data-segment className={styles.busySegment}>
                {segment.activities.length > 1 && (
                  <p className={styles.overlapLabel}>{segment.activities.length} overlapping commitments</p>
                )}
                {segment.activities.map(item => {
                  const color = activityColor(item)
                  const phase = pastDay || (now !== null && item.end <= now) ? 'past' : now !== null && item.start <= now ? 'current' : undefined
                  return (
                    <div key={item.id} className={styles.segment}>
                      <div className={styles.stamp}>
                        <time dateTime={new Date(item.start).toISOString()}>{formatTime(item.start, timeFormat)}</time>
                        {item.end > item.start && <time dateTime={new Date(item.end).toISOString()}>{formatTime(item.end, timeFormat)}</time>}
                      </div>
                      <div className={styles.block} data-rail-color={color ? listColorCssValue(color) : ''}
                        tabIndex={phase === 'current' ? -1 : undefined}
                        data-phase={phase} style={{
                          '--activity-color': listColorCssValue(color),
                          '--activity-height': timelineActivityHeight(item.end - item.start) + 'px',
                        } as CSSProperties}>
                        {item.kind === 'event' ? <EventCard event={item.event} timeFormat={timeFormat} onEvent={onEvent} item={item} /> : (
                          <>
                            <ScheduledTask block={item.block} timeFormat={timeFormat} busy={isBusy(item.block.task_id)}
                              onComplete={onComplete} onEdit={onEdit} onAnytime={onAnytime} />
                            <ActivityMetadata item={item} />
                          </>
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>
            )
          })}
          <div className={styles.emptyState} aria-hidden={!empty}>
            <Sprout className={styles.emptySprout} aria-hidden="true" />
            <h2>{emptyTitle}</h2>
            <Button type="button" variant="ghost" size="sm" className={styles.emptyAction}
              disabled={!empty} onClick={() => onCapture(emptyCapture)}>
              Schedule something <Plus aria-hidden="true" />
            </Button>
          </div>
        </div>
      </div>
    </TooltipProvider>
  )
}

export function AnytimeDropTarget({ children }: { children: ReactNode }) {
  const { setNodeRef, isOver, active } = useDroppable({
    id: 'home-anytime-drop',
    data: { kind: 'timeline-anytime' },
  })
  return (
    <section id="home-anytime" ref={setNodeRef} aria-labelledby="home-anytime-heading" className={styles.anytime}
      data-drop-ready={active?.data.current?.kind === 'timeline-session'} data-over={isOver}>
      {children}
    </section>
  )
}

'use client'

import { useDndContext, useDraggable, useDroppable, type Active, type DraggableSyntheticListeners } from '@dnd-kit/core'
import { ArrowDownToLine, Check, Ellipsis, Inbox, MapPin, Palette, Pencil, Plus, Repeat, Settings2, Sprout, X } from 'lucide-react'
import { AnimatePresence, motion, useIsPresent, useReducedMotion } from 'motion/react'
import { Fragment, useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode, type RefObject, type SyntheticEvent } from 'react'
import { toast } from 'sonner'
import CalendarItemContent from '@/components/calendar/calendar-item-content'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { dayBounds, MINUTE, SLOT_MINUTES } from '@/lib/agenda'
import { projectCalendarItems } from '@/lib/calendar-items'
import { formatTime, type TimeFormat } from '@/lib/calendar-preferences'
import {
  layoutTimelineOverlap, slotInGap, snapTimelineInstant, timelineAvailableGap, timelineCaptureSlot, timelineCardHeight,
  timelineCreationDefaultDuration, timelineDayClock, timelineDragRange, timelineDurationAfterKindSwitch,
  timelineGestureActivated, timelineInstantAtPosition, timelineInstantAtRangePosition, timelineInstantFromAnchor,
  timelinePointerOffset, timelinePosition, timelineResizeRange, timelineScrollMapping, timelineThreadHeight,
  timelineLastEnding, timelineThreadNeighbors, type projectHomeTimeline, type TimelineActivity, type TimelineBox, type TimelineGap, type TimelineSegment,
} from '@/lib/home-timeline'
import { chooseAutomaticListColor, listColorCssValue, PLANOMY_LIST_COLORS, resolveTimelineColor, type ItemColorSource, type ListColor } from '@/lib/list-colors'
import { isMissedSession } from '@/lib/recurrence'
import type { AgendaBlock, CalendarEventWithList, TaskWithList } from '@/types'
import { TimelineReminderPin } from '@/components/reminders/timeline-reminders'
import type { Reminder } from '@/lib/reminders'
import styles from './home-timeline.module.css'

type Timeline = ReturnType<typeof projectHomeTimeline>
type TimelineColorChoice = { automaticColor: ListColor; explicitColor: ListColor | null }
type TimelineDraft = TimelineColorChoice & { itemId: string; blockId: string; start: number; end: number; kind: 'event' | 'task'; gap: TimelineGap; durationTouched: boolean }

// Kept in this client module so scroll position survives route-level tab switches without
// writing timeline-derived state to browser storage.
const timelineScrollPositions = new Map<string, number>()

export function measureTimelineSegments(track: HTMLElement, trackTop = track.getBoundingClientRect().top): TimelineBox[] {
  return Array.from(track.querySelectorAll<HTMLElement>('[data-segment]'), node => {
    const box = node.getBoundingClientRect()
    const scale = node.dataset.timelineScale
    return { top: box.top - trackTop, height: box.height, scale: scale ? JSON.parse(scale) : undefined }
  })
}

export function timelineDragPoint(active: Active, activatorEvent: Event | null, pointerY?: number) {
  const initial = active.rect.current.initial
  const translated = active.rect.current.translated ?? initial
  if (!translated) return undefined
  const origin = activatorEvent instanceof MouseEvent ? activatorEvent.clientY
    : activatorEvent instanceof TouchEvent ? (activatorEvent.touches[0] ?? activatorEvent.changedTouches[0])?.clientY
    : undefined
  const offset = origin !== undefined && initial ? origin - initial.top : translated.height / 2
  return { clientY: pointerY ?? translated.top + offset, origin, initial }
}

function taskColor(task: TaskWithList, identity = `task:${task.id}`) {
  return resolveTimelineColor({
    itemColor: task.color,
    colorSource: task.color_source,
    categoryColor: task.category?.color,
    listColor: task.list?.color,
    identity,
  })
}

function activityColor(activity: TimelineActivity) {
  if (activity.kind === 'event') {
    const event = activity.event
    return resolveTimelineColor({
      itemColor: event.color,
      colorSource: event.color_source,
      categoryColor: event.category?.color,
      listColor: event.list?.color,
      identity: `event:${event.source_event_id ?? event.id}`,
    })
  }
  return taskColor(activity.block.task)
}

function timelineNowLineColor(activities: TimelineActivity[], now: number | null) {
  const neutral = 'color-mix(in oklab, var(--foreground) 54%, var(--background))'
  if (now === null) return neutral
  // A stable blend keeps the indicator tied to the commitment under it, including
  // when overlapping activities share the current time.
  const colors = [...new Set(activities
    .filter(activity => activity.start <= now && now < activity.end)
    .map(activityColor))].sort()
  if (!colors.length) return neutral
  const [first, ...rest] = colors.map(listColorCssValue)
  const color = rest.reduce((mixed, nextColor, index) =>
    `color-mix(in oklab, ${mixed} ${Math.round((index + 1) / (index + 2) * 100)}%, ${nextColor})`, first!)
  return color
}

function activityPhase(item: TimelineActivity, now: number | null, pastDay: boolean) {
  if (pastDay || (now !== null && item.end <= now)) return 'past'
  if (now !== null && item.start <= now) return 'current'
}

function completedActivity(item: TimelineActivity) {
  return item.kind === 'task' && (item.block.occurrence?.completed ?? item.block.task.completed)
}

function activityElapsed(item: TimelineActivity, now: number | null) {
  if (now === null || item.end <= item.start) return 0
  return Math.max(0, Math.min(100, 100 * (now - item.start) / (item.end - item.start)))
}

function threadColor(item: TimelineActivity | undefined, now: number | null, pastDay: boolean) {
  if (!item) return 'transparent'
  const dimmed = activityPhase(item, now, pastDay) === 'past' || completedActivity(item)
  return `color-mix(in oklab, ${listColorCssValue(activityColor(item))} ${dimmed ? 40 : 58}%, var(--border))`
}

function TimelineColorPicker({ automaticColor, explicitColor, value, onSelect }: {
  automaticColor: ListColor
  explicitColor: ListColor | null
  value: ListColor
  onSelect: (color: ListColor | null) => void
}) {
  const selected = PLANOMY_LIST_COLORS.find(option => option.id === explicitColor)
  const automatic = PLANOMY_LIST_COLORS.find(option => option.id === automaticColor)!
  const label = selected?.label ?? `Automatic ${automatic.label}`

  return (
    <Popover>
      <PopoverTrigger asChild>
        <button type="button" className={styles.inlineColorTrigger} aria-label={`Item color: ${label}. Choose color`} title={`Color: ${label}`}>
          <span aria-hidden="true" style={{ '--list-color': listColorCssValue(value) } as CSSProperties} />
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" side="top" className={styles.inlineColorPopover}>
        <div className="mb-2 flex items-center gap-2 text-xs font-medium text-muted-foreground">
          <Palette className="size-3.5" aria-hidden="true" /> Item color
        </div>
        <button type="button" className={styles.inlineAutomaticColor} aria-pressed={!explicitColor} onClick={() => onSelect(null)}>
          <span aria-hidden="true" style={{ '--list-color': listColorCssValue(automaticColor) } as CSSProperties} />
          <span>Automatic</span>
          {!explicitColor && <Check className="size-3.5" aria-hidden="true" />}
        </button>
        <div className={styles.inlineColorGrid} role="group" aria-label="Timeline item colors">
          {PLANOMY_LIST_COLORS.map(option => (
            <button key={option.id} type="button" title={option.label}
              aria-label={`${option.label}${explicitColor === option.id ? ', selected' : ''}`}
              aria-pressed={explicitColor === option.id} onClick={() => onSelect(option.id)}>
              <span aria-hidden="true" style={{ '--list-color': listColorCssValue(option.id) } as CSSProperties} />
              {explicitColor === option.id && <Check className="size-3.5" aria-hidden="true" />}
            </button>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  )
}

function guardDragListeners(listeners: DraggableSyntheticListeners): DraggableSyntheticListeners {
  if (!listeners) return undefined
  return Object.fromEntries(Object.entries(listeners).map(([name, handler]) => [name, (event: SyntheticEvent<HTMLElement>) => {
    const target = event.target instanceof Element ? event.target : null
    if (target?.closest('[data-no-drag],input,textarea,select,[contenteditable="true"]')) return
    if (name === 'onKeyDown' && target !== event.currentTarget) return
    ;(handler as (event: SyntheticEvent<HTMLElement>) => void)(event)
  }])) as DraggableSyntheticListeners
}

function TimelineActivityCard({ item, color, phase, now, missed, busy, arriving, animateLayout, children }: {
  item: TimelineActivity
  color: ListColor
  phase?: 'past' | 'current'
  now: number | null
  missed: boolean
  busy: boolean
  arriving: boolean
  animateLayout: boolean
  children: ReactNode
}) {
  const title = item.kind === 'event' ? item.event.title : item.block.task.title
  const duration = item.end - item.start
  const completed = completedActivity(item)
  const elapsedProgress = phase === 'current' && now !== null && duration > 0 && !completed
    ? `${activityElapsed(item, now)}%`
    : undefined
  const id = item.kind === 'event'
    ? 'timeline-event:' + item.event.id + ':' + (item.event.occurrence_key ?? '')
    : 'session:' + (item.block.id ?? item.block.task_id)
  const disabled = item.kind === 'event' ? item.event.all_day : !item.block.id || busy || completed
  const { setNodeRef, attributes, listeners, isDragging } = useDraggable({
    id,
    data: item.kind === 'event'
      ? { kind: 'timeline-event', event: item.event, item }
      : { kind: 'timeline-session', block: item.block, item },
    disabled,
  })

  return (
    <motion.div ref={setNodeRef} layout={animateLayout} layoutId={animateLayout ? item.id : undefined}
      transition={{ layout: { duration: 0.22, ease: [0.22, 0.75, 0.25, 1] } }}
      {...attributes} {...guardDragListeners(listeners)} role="group"
      aria-label={`${item.kind === 'event' ? 'Event' : 'Task'}: ${title}${disabled ? '' : '. Drag to reschedule.'}`}
      className={styles.block} data-activity-id={item.id} data-kind={item.kind} data-phase={phase} data-completed={completed || undefined}
      data-missed={missed || undefined} data-compact={duration < 15 * MINUTE || undefined}
      data-draggable={!disabled || undefined} data-dragging={isDragging || undefined}
      data-arriving={arriving || undefined}
      style={{
        '--activity-color': listColorCssValue(color),
        '--activity-height': timelineCardHeight(duration) + 'px',
        '--elapsed-progress': elapsedProgress,
      } as CSSProperties}>
      {children}
    </motion.div>
  )
}

function overlapOffset(fraction: number, gap: number, gapFactor = fraction) {
  return `calc(${fraction * 100}% + ${gapFactor * gap}px)`
}

function OverlapCluster({ segment, index, width, now, pastDay, renderCard }: {
  segment: Extract<TimelineSegment, { kind: 'busy' }>
  index: number
  width: number
  now: number | null
  pastDay: boolean
  renderCard: (item: TimelineActivity) => ReactNode
}) {
  const layout = useMemo(() => layoutTimelineOverlap(segment), [segment])
  const { columns } = layout
  const condensed = width > 0 && width < columns * 142 + (columns - 1) * 8
  const fitted = condensed ? undefined : layout.fitted
  const { cards, height } = fitted ?? layout
  const [expanded, setExpanded] = useState(false)
  const reducedMotion = useReducedMotion()
  const gap = condensed ? Math.min(3, width / columns / 4) : 8
  const first = cards[0]
  const latest = timelineLastEnding(segment.activities)
  const last = cards.find(card => card.activity === latest)!
  const routes = [first, last].map(card => {
    const center = (card.column + card.span / 2) / columns
    return overlapOffset(center, gap, center - 0.5)
  })

  return (
    <div className={styles.overlapCluster} role="group" aria-label={segment.activities.length + ' overlapping commitments'}
      style={{
        '--route-in': routes[0], '--route-out': routes[1],
        '--route-in-color': threadColor(first.activity, now, pastDay),
        '--route-out-color': threadColor(last.activity, now, pastDay),
      } as CSSProperties}>
      <motion.div layout={reducedMotion ? false : 'position'} aria-hidden="true">
        <div className={styles.overlapRoute} data-edge="start"><span /></div>
      </motion.div>
      <div className={styles.overlapPlot} data-segment={index} data-condensed={condensed || undefined}
        data-timeline-scale={fitted && JSON.stringify(fitted.scale)}
        style={{ height: condensed ? Math.min(106, height) : height }}>
        {cards.map(({ activity, column, span, top, height }) => (
          <div key={activity.id} className={styles.overlapPosition}
            style={{
              insetInlineStart: overlapOffset(column / columns, gap),
              inlineSize: overlapOffset(span / columns, gap, span / columns - 1),
              insetBlockStart: top * 100 + '%',
              blockSize: height * 100 + '%',
            }} aria-hidden={condensed || undefined}>
            {condensed ? <div className={styles.overlapBand}
              data-phase={activityPhase(activity, now, pastDay)}
              data-completed={completedActivity(activity) || undefined}
              style={{
                '--band-color': listColorCssValue(activityColor(activity)),
                '--elapsed-progress': activityElapsed(activity, now) + '%',
              } as CSSProperties} />
              : renderCard(activity)}
          </div>
        ))}
      </div>
      <motion.div layout={reducedMotion ? false : 'position'} aria-hidden="true">
        <div className={styles.overlapRoute} data-edge="end"><span /></div>
      </motion.div>
      {condensed && <details className={styles.overlapDetails} open={expanded}
        onToggle={event => setExpanded(event.currentTarget.open)} data-no-schedule>
        <summary>{segment.activities.length} overlapping commitments</summary>
        {expanded && <div className={styles.overlapCards}>
          {segment.activities.map(activity => <Fragment key={activity.id}>{renderCard(activity)}</Fragment>)}
        </div>}
      </details>}
    </div>
  )
}

function durationLabel(ms: number) {
  const minutes = Math.floor(ms / MINUTE)
  if (minutes === 0) return 'Less than 1 min'
  const hours = Math.floor(minutes / 60)
  const remainder = minutes % 60
  return [hours ? hours + (hours === 1 ? ' hr' : ' hrs') : '', remainder ? remainder + ' min' : ''].filter(Boolean).join(' ')
}

function ActivityDuration({ item }: { item: TimelineActivity }) {
  if (item.end <= item.start) return null
  const duration = item.end - item.start
  const minutes = Math.floor(duration / MINUTE)
  const hours = Math.floor(minutes / 60)
  const remainder = minutes % 60
  const mixed = hours > 0 && remainder > 0
  const amount = mixed ? hours + 'h' : minutes === 0 ? '<1' : hours || minutes
  const unit = mixed ? remainder + 'm' : hours ? (hours === 1 ? 'hr' : 'hrs') : 'min'

  return (
    <span className={styles.activityDuration}>
      <span className="sr-only">{durationLabel(duration)}</span>
      <span className={styles.durationReadout} aria-hidden="true">{amount} {unit}</span>
    </span>
  )
}

function ActivityTime({ item, timeFormat }: { item: TimelineActivity; timeFormat: TimeFormat }) {
  const start = formatTime(item.start, timeFormat)
  const end = item.end > item.start ? formatTime(item.end, timeFormat) : null
  return (
    <span className={styles.activityTime} data-time-format={timeFormat} title={end ? start + ' – ' + end : start}>
      <time dateTime={new Date(item.start).toISOString()}>{start}</time>
      {end && <span className={styles.activityEnd}>
        <span aria-hidden="true">–</span><span className="sr-only"> to </span>
        <time dateTime={new Date(item.end).toISOString()}>{end}</time>
      </span>}
    </span>
  )
}

function dateHeading(day: string, now: number | null, hasAllDay: boolean) {
  if (now !== null) return hasAllDay ? 'No timed activities today' : 'Nothing scheduled today'
  const label = new Intl.DateTimeFormat(undefined, {
    weekday: 'long', month: 'long', day: 'numeric',
  }).format(new Date(day + 'T12:00:00'))
  return hasAllDay ? `No timed activities on ${label}` : `Nothing scheduled for ${label}`
}

function TimelineThread({ from, to, gap, now, pastDay, open, shortTail, children }: {
  from?: TimelineActivity
  to?: TimelineActivity
  gap?: TimelineGap
  now: number | null
  pastDay: boolean
  open?: boolean
  shortTail?: boolean
  children?: ReactNode
}) {
  const duration = gap ? gap.end - gap.start : 0
  const height = timelineThreadHeight(duration)
  const elapsed = gap && now !== null ? Math.max(0, Math.min(1, (now - gap.start) / duration)) : 0
  const reducedMotion = useReducedMotion()
  return (
    <motion.div layout={reducedMotion ? false : 'position'} transition={{ layout: { duration: 0.22 } }}
      className={styles.thread} data-thread={gap ? 'gap' : 'joined'} data-open={open || undefined}
      data-short-tail={shortTail || undefined}
      aria-hidden={gap ? undefined : true}
      style={{
        '--thread-height': (from && to ? height : Math.min(height, 64)) + 'px',
        '--thread-from': threadColor(from, now, pastDay),
        '--thread-to': threadColor(to, now, pastDay),
        '--thread-elapsed-from': (pastDay ? 100 : Math.min(100, elapsed * 200)) + '%',
        '--thread-elapsed-to': (pastDay ? 100 : Math.max(0, elapsed * 200 - 100)) + '%',
      } as CSSProperties}>
      <span className={styles.threadFrom} aria-hidden="true" />
      {children}
      <span className={styles.threadTo} aria-hidden="true" />
    </motion.div>
  )
}

function Gap({ gap, from, to, now, pastDay, emptyTitle, timeFormat, onCapture, composer, captureDisabled, shortTail }: {
  gap: TimelineGap
  from?: TimelineActivity
  to?: TimelineActivity
  now: number | null
  pastDay: boolean
  emptyTitle?: string
  timeFormat: TimeFormat
  onCapture: (gap: TimelineGap, trigger: HTMLButtonElement, start?: number) => void
  composer: ReactNode
  captureDisabled: boolean
  shortTail: boolean
}) {
  const { active } = useDndContext()
  const source = active?.data.current
  const draggedItem = source?.item as TimelineActivity | undefined
  const duration = draggedItem ? draggedItem.end - draggedItem.start : undefined
  const available = timelineAvailableGap(gap, now)
  const slot = slotInGap(gap, available.start, duration)
  const { setNodeRef, isOver } = useDroppable({
    id: 'gap:' + gap.start,
    data: { kind: 'timeline-gap', slot },
    disabled: !slot,
  })
  const edge = from && !to ? 'later' : to && !from ? 'earlier' : undefined
  const phase = pastDay || (now !== null && now >= gap.end) ? 'past' : undefined
  const label = edge ? 'Schedule ' + edge : emptyTitle ? '' : durationLabel(available.end - available.start) + ' free'
  const range = !edge && !emptyTitle ? formatTime(available.start, timeFormat) + ' – ' + formatTime(available.end, timeFormat) : undefined

  return (
    <div ref={setNodeRef} className={styles.gap} data-available-gap data-over={isOver} data-phase={phase}
      data-empty={Boolean(emptyTitle) || undefined} data-edge={edge}>
      {emptyTitle ? <>
        <div className={styles.emptyState} data-no-schedule>
          <Sprout className={styles.emptySprout} aria-hidden="true" />
          <h2>{emptyTitle}</h2>
          <Button type="button" variant="ghost" size="sm" className={styles.emptyAction} data-thread-trigger
            aria-expanded={Boolean(composer)} disabled={captureDisabled || Boolean(composer)}
            onClick={event => onCapture(available, event.currentTarget)}>
            Schedule something <Plus aria-hidden="true" />
          </Button>
        </div>
        <AnimatePresence>{composer}</AnimatePresence>
      </> : edge ? <>
        {edge === 'earlier' && <AnimatePresence>{composer}</AnimatePresence>}
        <button type="button" className={styles.edgeAction} data-thread-trigger aria-expanded={Boolean(composer)}
          disabled={captureDisabled || Boolean(composer)}
          style={{ '--thread-middle': threadColor(from ?? to, now, pastDay) } as CSSProperties}
          onClick={event => onCapture(gap, event.currentTarget, edge === 'earlier'
            ? Math.max(gap.start, gap.end - timelineCreationDefaultDuration('task')) : available.start)}>
          <span className={styles.threadPlus}><Plus aria-hidden="true" /></span>
          <span className={styles.edgeLabel}>{label}</span>
        </button>
        {edge === 'later' && <AnimatePresence>{composer}</AnimatePresence>}
      </> : (
        <TimelineThread from={from} to={to} gap={gap} now={now} pastDay={pastDay} open={Boolean(composer)} shortTail={shortTail}>
          <button type="button" className={styles.threadAction} data-thread-trigger title={range}
            aria-label={`Schedule in ${label}, ${range}`} aria-expanded={Boolean(composer)}
            disabled={captureDisabled || Boolean(composer)}
            onClick={event => onCapture(available, event.currentTarget)}>
            <span className={styles.threadPlus}><Plus aria-hidden="true" /></span>
          </button>
          <span className={styles.threadLabel} aria-hidden="true">{label}</span>
          <AnimatePresence>{composer}</AnimatePresence>
        </TimelineThread>
      )}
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
  const task = item.kind === 'task' ? item.block.task : undefined
  const event = item.kind === 'event' ? item.event : undefined
  const list = task?.list ?? event?.list
  const repeating = Boolean(task?.recurrence_rule ?? event?.recurrence_rule)
  const description = task?.notes ?? event?.description
  if (!event?.location && !list && !repeating && !(description && duration >= 240 * MINUTE)) return null

  return (
    <div className={styles.metadata}>
      <div className={styles.metadataLine}>
        {event?.location && <span><MapPin aria-hidden="true" />{event.location}</span>}
        {list && <span>{list.title}</span>}
        {repeating && <span><Repeat aria-hidden="true" /> Repeats</span>}
      </div>
      {description && duration >= 240 * MINUTE && <p>{description}</p>}
    </div>
  )
}

function CommitmentFace({ item, timeFormat, children }: {
  item: TimelineActivity
  timeFormat: TimeFormat
  children: ReactNode
}) {
  return (
    <>
      <div className={styles.activityMain}>
        <div className={styles.activityHeading}>
          <ActivityTime item={item} timeFormat={timeFormat} />
          {children}
        </div>
        {item.kind === 'event' && <ActivityMetadata item={item} />}
      </div>
      <ActivityDuration item={item} />
    </>
  )
}

function InlineTitleInput({ initialValue, label, onSave, onCancel, onDetails }: {
  initialValue: string
  label: string
  onSave: (title: string) => Promise<boolean>
  onCancel: () => void
  onDetails: (title: string) => void
}) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [value, setValue] = useState(initialValue)
  const [saving, setSaving] = useState(false)

  useEffect(() => { inputRef.current?.focus(); inputRef.current?.select() }, [])

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (saving || !value.trim()) return
    setSaving(true)
    try {
      if (await onSave(value.trim())) onCancel()
    } finally {
      setSaving(false)
    }
  }

  return (
    <form className={styles.inlineTitle} onSubmit={submit} data-no-schedule data-no-drag>
      <Input ref={inputRef} value={value} onChange={event => setValue(event.target.value)} disabled={saving}
        aria-label={label} onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); onCancel() } }} />
      <Button type="submit" variant="ghost" size="icon-sm" aria-label={`Save ${label.toLowerCase()}`} disabled={saving || !value.trim()}>
        <Check aria-hidden="true" />
      </Button>
      <Button type="button" variant="ghost" size="icon-sm" aria-label="Edit details" disabled={saving} onClick={() => onDetails(value)}>
        <Settings2 aria-hidden="true" />
      </Button>
      <Button type="button" variant="ghost" size="icon-sm" aria-label="Cancel rename" disabled={saving} onClick={onCancel}>
        <X aria-hidden="true" />
      </Button>
    </form>
  )
}

function ActivityMenu({ title, onRename, resizable, children }: {
  title: string
  onRename: () => void
  resizable: boolean
  children?: ReactNode
}) {
  const trigger = useRef<HTMLButtonElement>(null)
  const focusResizeHandle = useRef(false)
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button ref={trigger} type="button" size="icon-sm" variant="ghost" aria-label={`Actions for ${title}`}
          className={styles.activityMenu} data-no-drag data-no-schedule><Ellipsis aria-hidden="true" /></Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" onCloseAutoFocus={event => {
        if (!focusResizeHandle.current) return
        focusResizeHandle.current = false
        const handle = trigger.current?.closest('[data-activity-id]')?.querySelector<HTMLButtonElement>('[data-resize-start]')
        if (handle) {
          event.preventDefault()
          handle.focus({ preventScroll: true })
        }
      }}>
        <DropdownMenuItem onSelect={onRename}><Pencil aria-hidden="true" /> Rename</DropdownMenuItem>
        {resizable && <DropdownMenuItem onSelect={() => { focusResizeHandle.current = true }}>
          <Settings2 aria-hidden="true" /> Resize
        </DropdownMenuItem>}
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function ScheduledTask({ block, item, timeFormat, reminders, onComplete, onEdit, onAnytime, onUnscheduled, onRename, busy, resizable, editingTitle, onRenameSave, onRenameCancel, onRenameDetails }: {
  block: AgendaBlock
  item: TimelineActivity
  timeFormat: TimeFormat
  reminders?: readonly Reminder[]
  onComplete: (block: AgendaBlock) => void
  onEdit: (block: AgendaBlock) => void
  onAnytime: (block: AgendaBlock) => void
  onUnscheduled: (block: AgendaBlock) => void
  onRename: () => void
  busy: boolean
  resizable: boolean
  editingTitle: string | null
  onRenameSave: (title: string) => Promise<boolean>
  onRenameCancel: () => void
  onRenameDetails: (title: string) => void
}) {
  const calendarItem = projectCalendarItems([], [block], [])[0]
  return (
    <div className={styles.scheduledTask}>
      {editingTitle !== null ? <InlineTitleInput initialValue={editingTitle} label="Task title" onSave={onRenameSave}
        onCancel={onRenameCancel} onDetails={onRenameDetails} /> : <div className={styles.activityContent}>
        <CommitmentFace item={item} timeFormat={timeFormat}>
          <CalendarItemContent item={calendarItem} compact timeFormat={timeFormat}
            onToggleComplete={() => onComplete(block)} onOpen={() => onEdit(block)} />
        </CommitmentFace>
      </div>}
      {editingTitle === null && <TimelineReminderPin reminders={reminders} timeFormat={timeFormat} />}
      {block.id && !busy && editingTitle === null && <ActivityMenu title={block.task.title} onRename={onRename} resizable={resizable}>
        <DropdownMenuItem onSelect={() => onAnytime(block)}><ArrowDownToLine aria-hidden="true" /> Move to Anytime</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => onUnscheduled(block)}><Inbox aria-hidden="true" /> Move to Unscheduled</DropdownMenuItem>
      </ActivityMenu>}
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
      {item ? <CommitmentFace item={item} timeFormat={timeFormat}>
        <CalendarItemContent item={{ id: event.id, kind: 'event', event }} compact timeFormat={timeFormat} />
      </CommitmentFace> : <div className={styles.activityHeading}>
        <CalendarItemContent item={{ id: event.id, kind: 'event', event }} compact timeFormat={timeFormat} />
      </div>}
    </button>
  )
}

function ScheduledEvent({ event, item, timeFormat, onEvent, resizable, editingTitle, onRenameStart, onRenameSave, onRenameCancel, onRenameDetails }: {
  event: CalendarEventWithList
  item: TimelineActivity
  timeFormat: TimeFormat
  onEvent: (event: CalendarEventWithList) => void
  resizable: boolean
  editingTitle: string | null
  onRenameStart: () => void
  onRenameSave: (title: string) => Promise<boolean>
  onRenameCancel: () => void
  onRenameDetails: (title: string) => void
}) {
  return (
    <div className={styles.scheduledEvent}>
      {editingTitle !== null ? <InlineTitleInput initialValue={editingTitle} label="Event title" onSave={onRenameSave}
        onCancel={onRenameCancel} onDetails={onRenameDetails} /> : <EventCard event={event} item={item} timeFormat={timeFormat}
        onEvent={onEvent} />}
      {editingTitle === null && <ActivityMenu title={event.title} onRename={onRenameStart} resizable={resizable} />}
    </div>
  )
}

export function TimelineAllDay({ allDay, pastDay, timeFormat, onEvent }: {
  allDay: Timeline['allDay']
  pastDay: boolean
  timeFormat: TimeFormat
  onEvent: (event: CalendarEventWithList) => void
}) {
  if (!allDay.length) return null

  return (
    <section aria-label="All-day events" className={styles.allDay}>
      <span className="text-xs font-medium text-muted-foreground">All day</span>
      <ul className="grid min-w-0 max-h-36 gap-1.5 overflow-auto">
        {allDay.map(event => (
          <li key={event.id} className={styles.block} data-kind="event" data-phase={pastDay ? 'past' : undefined}
            style={{ '--activity-color': listColorCssValue(resolveTimelineColor({ itemColor: event.color, colorSource: event.color_source, categoryColor: event.category?.color, listColor: event.list?.color, identity: `event:${event.source_event_id ?? event.id}` })) } as CSSProperties}>
            <EventCard event={event} timeFormat={timeFormat} onEvent={onEvent} />
          </li>
        ))}
      </ul>
    </section>
  )
}

function CapturePanel({ children, onReady }: { children: ReactNode; onReady: () => void }) {
  const present = useIsPresent()
  const reducedMotion = useReducedMotion()
  return (
    <motion.div className={styles.capturePanel} inert={!present}
      initial={reducedMotion ? false : { height: 0, opacity: 0 }}
      animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }}
      transition={{ duration: reducedMotion ? 0 : 0.22, ease: [0.24, 0.8, 0.28, 1] }}
      onAnimationComplete={() => { if (present) onReady() }}>
      {children}
    </motion.div>
  )
}

function CaptureStartPicker({ start, earliest, latest, timeFormat, onChange }: {
  start: number
  earliest: number
  latest: number
  timeFormat: TimeFormat
  onChange: (time: number) => void
}) {
  const options = useMemo(() => {
    const times = new Set([earliest, start, latest])
    const step = 5 * MINUTE
    for (let time = Math.ceil(earliest / step) * step; time <= latest; time += step) times.add(time)
    const labels = [...times].sort((a, b) => a - b).map(time => ({ time, label: formatTime(time, timeFormat) }))
    const counts = new Map<string, number>()
    labels.forEach(({ label }) => counts.set(label, (counts.get(label) ?? 0) + 1))
    return labels.map(({ time, label }) => ({
      time,
      label: counts.get(label) === 1 ? label : new Date(time).toLocaleTimeString([], {
        hour: 'numeric', minute: '2-digit', second: '2-digit',
        hour12: timeFormat === '12h', timeZoneName: 'short',
      }),
    }))
  }, [earliest, latest, start, timeFormat])

  return (
    <select className={styles.captureStart} aria-label="Start time" value={start}
      onChange={event => onChange(Number(event.target.value))}>
      {options.map(option => <option key={option.time} value={option.time}>{option.label}</option>)}
    </select>
  )
}

type TimelineGesture = {
  pointerId: number
  startY: number
  clientY: number
  startScrollTop: number
  moved: boolean
} & (
  | { kind: 'create'; anchor: number; gap: TimelineGap; gapHeight: number; trigger: HTMLButtonElement | null }
  | { kind: 'resize'; item: TimelineActivity; edge: 'start' | 'end'; initialInstant: number; itemHeight: number }
)

export function DailyTimeline({ timeline, reminderBadges, day, trackRef, dragPointer, clock, timeFormat, onEvent, onComplete, onEdit, onAnytime, onUnscheduled, onCreate, onResize, onRename, onOpenDetails, renaming, onRenameRequest, onCancelRename, isBusy }: {
  timeline: Timeline
  reminderBadges?: ReadonlyMap<string, Reminder[]>
  day: string
  trackRef: RefObject<HTMLDivElement | null>
  dragPointer: RefObject<{ x: number; y: number } | null>
  clock: number
  timeFormat: TimeFormat
  onEvent: (event: CalendarEventWithList) => void
  onComplete: (block: AgendaBlock) => void
  onEdit: (block: AgendaBlock) => void
  onAnytime: (block: AgendaBlock) => void
  onUnscheduled: (block: AgendaBlock) => void
  onCreate: (kind: 'event' | 'task', title: string, slot: { start: number; end: number }, color: ListColor, colorSource: ItemColorSource, ids: { itemId: string; blockId: string }) => Promise<boolean>
  onResize: (item: TimelineActivity, range: { start: number; end: number }) => void
  onRename: (item: TimelineActivity, title: string) => Promise<boolean>
  onOpenDetails: (item: TimelineActivity, title: string) => void
  renaming: TimelineActivity | null
  onRenameRequest: (item: TimelineActivity) => void
  onCancelRename: () => void
  isBusy: (taskId: string) => boolean
}) {
  const scrollRef = useRef<HTMLDivElement>(null)
  const reducedMotion = useReducedMotion()
  const scrollMapping = useRef<ReturnType<typeof timelineScrollMapping> | undefined>(undefined)
  const positioned = useRef(false)
  const trackTopRef = useRef(0)
  const geometryKey = useRef('')
  const gestureRef = useRef<TimelineGesture | null>(null)
  const autoScrollRef = useRef<number | null>(null)
  const previewFrame = useRef<number | null>(null)
  const submitPending = useRef(false)
  const draftInputRef = useRef<HTMLInputElement>(null)
  const captureTrigger = useRef<HTMLButtonElement | null>(null)
  const [geometry, setGeometry] = useState<{ width: number; segments: TimelineBox[] }>()
  const [selection, setSelection] = useState<{ start: number; end: number } | null>(null)
  const [resizePreview, setResizePreview] = useState<{ item: TimelineActivity; start: number; end: number } | null>(null)
  const [draft, setDraft] = useState<TimelineDraft | null>(null)
  const [draftTitle, setDraftTitle] = useState('')
  const [draftSaving, setDraftSaving] = useState(false)
  const [arrivingId, setArrivingId] = useState<string | null>(null)
  const [dragRange, setDragRange] = useState<{ start: number; end: number; color: ListColor } | null>(null)
  const { active, over, activatorEvent } = useDndContext()
  const { setNodeRef: setTrackDropRef } = useDroppable({ id: 'timeline-track', data: { kind: 'timeline-track' } })
  const { activities, allDay, segments } = timeline
  const bounds = dayBounds(day)
  const { now, pastDay } = timelineDayClock(clock, bounds)
  const clockDate = new Date(clock)
  const empty = activities.length === 0
  const sourceKind = active?.data.current?.kind
  const dragging = sourceKind === 'task' || sourceKind === 'timeline-session' || sourceKind === 'timeline-event'
  const overTimeline = over?.data.current?.kind === 'timeline-gap' || over?.data.current?.kind === 'timeline-track'
  const draftGap = draft && segments.find((segment): segment is TimelineGap =>
    segment.kind === 'gap' && segment.start <= draft.start && segment.end >= draft.end)
  const captureBounds = draft && draftGap ? {
    ...draft.gap,
    start: Math.max(draft.gap.start, draftGap.start),
    end: Math.min(draft.gap.end, draftGap.end),
  } : null
  const visibleDraftId = draftGap ? draft?.itemId : undefined
  const visibleDraftStart = draftGap ? draftGap.start : undefined

  const setTrackRef = useCallback((node: HTMLDivElement | null) => {
    trackRef.current = node
    setTrackDropRef(node)
  }, [setTrackDropRef, trackRef])

  const syncScroll = useEffectEvent(() => {
    const viewport = scrollRef.current
    const track = trackRef.current
    if (!viewport || !track) return
    const scrollEnd = viewport.scrollHeight - viewport.clientHeight
    viewport.dataset.scrollTop = String(scrollEnd <= 1 || viewport.scrollTop <= 1)
    viewport.dataset.scrollBottom = String(scrollEnd <= 1 || viewport.scrollTop >= scrollEnd - 1)
    trackTopRef.current = track.getBoundingClientRect().top
    if (positioned.current && !empty) {
      const instant = scrollMapping.current?.instantAtScrollOffset(viewport.scrollTop)
      if (instant !== undefined) timelineScrollPositions.set(day, instant)
    }
  })

  const measureTimeline = useEffectEvent(() => {
    const track = trackRef.current
    const viewport = scrollRef.current
    if (!track || !viewport) return
    const trackBox = track.getBoundingClientRect()
    if (!trackBox.height) return
    const measured = measureTimelineSegments(track, trackBox.top)
    const width = trackBox.width - (parseFloat(getComputedStyle(track).paddingInlineStart) || 0)
    const key = JSON.stringify([width, measured])
    if (geometryKey.current !== key) {
      geometryKey.current = key
      setGeometry({ width, segments: measured })
    }

    const offset = trackBox.top - viewport.getBoundingClientRect().top - viewport.clientTop + viewport.scrollTop
    const mapping = timelineScrollMapping(bounds, segments, measured, offset, viewport.scrollHeight - viewport.clientHeight)
    scrollMapping.current = mapping
    if (!positioned.current && !empty) {
      const saved = timelineScrollPositions.get(day)
      const focus = saved ?? now ?? activities[0].start
      const context = saved !== undefined ? 0 : viewport.clientHeight * (now !== null ? 0.35 : 0.18)
      const top = mapping.scrollTopForInstant(focus, context)
      if (top !== undefined) viewport.scrollTop = top
      positioned.current = true
    }
    syncScroll()
  })

  useLayoutEffect(() => {
    const track = trackRef.current
    const viewport = scrollRef.current
    if (!track || !viewport) return
    const observer = new ResizeObserver(() => measureTimeline())
    observer.observe(track)
    observer.observe(viewport)
    track.querySelectorAll('[data-segment]').forEach(node => observer.observe(node))
    const onScroll = () => syncScroll()
    viewport.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('scroll', onScroll, { passive: true })
    measureTimeline()
    return () => {
      observer.disconnect()
      viewport.removeEventListener('scroll', onScroll)
      window.removeEventListener('scroll', onScroll)
    }
  }, [segments, trackRef])

  function automaticColorForRange(start: number, end: number, kind: 'event' | 'task'): ListColor {
    const before = activities.reduce<TimelineActivity | undefined>((previous, item) =>
      item.end <= start && (!previous || item.end >= previous.end) ? item : previous, undefined)
    const after = activities.find(item => item.start >= end)
    return chooseAutomaticListColor([before && activityColor(before), after && activityColor(after)], day + ':' + kind + ':' + start)
  }

  function openDraft(gap: TimelineGap, trigger: HTMLButtonElement | null, start = gap.start, duration?: number) {
    if (submitPending.current) return
    const kind = gap.end - gap.start >= MINUTE ? 'task' : 'event'
    const slot = timelineCaptureSlot(gap, kind, start, duration)
    if (!slot) return
    captureTrigger.current = trigger
    setDraft({
      ...slot, kind, gap, durationTouched: duration !== undefined,
      itemId: crypto.randomUUID(), blockId: crypto.randomUUID(),
      automaticColor: automaticColorForRange(slot.start, slot.end, kind), explicitColor: null,
    })
    setDraftTitle('')
  }

  function focusCapture() {
    const input = draftInputRef.current
    if (input) {
      input.focus({ preventScroll: true })
      input.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    }
  }

  useEffect(() => {
    if (visibleDraftId) focusCapture()
  }, [visibleDraftId, visibleDraftStart])

  function cancelDraft() {
    if (submitPending.current) return
    setDraft(null)
    setDraftTitle('')
    const trigger = captureTrigger.current
    captureTrigger.current = null
    requestAnimationFrame(() => {
      if (trigger?.isConnected) trigger.focus({ preventScroll: true })
      else scrollRef.current?.focus({ preventScroll: true })
    })
  }

  const closeUnavailableDraft = useEffectEvent(() => {
    toast.error('The schedule changed. Choose another time.')
    cancelDraft()
  })

  useEffect(() => {
    if (draft && !draftGap && !draftSaving) closeUnavailableDraft()
  }, [draft, draftGap, draftSaving])

  function switchDraftKind(kind: 'event' | 'task') {
    if (!captureBounds) return
    setDraft(current => {
      if (!current || current.kind === kind) return current
      const duration = timelineDurationAfterKindSwitch(current.end - current.start, kind, current.durationTouched)
      const slot = timelineCaptureSlot(captureBounds, kind, current.start, duration)
      return slot ? { ...current, ...slot, kind } : current
    })
  }

  function moveDraftStart(target: number) {
    if (!captureBounds) return
    setDraft(current => {
      if (!current) return current
      const duration = current.end - current.start
      const start = Math.max(captureBounds.start, Math.min(captureBounds.end - duration, target))
      return { ...current, start, end: start + duration }
    })
  }

  function adjustDraftDuration(delta: number) {
    if (!captureBounds) return
    setDraft(current => {
      if (!current) return current
      const next = timelineCaptureSlot(captureBounds, current.kind, current.start, current.end - current.start + delta)
      return next ? { ...current, ...next, durationTouched: true } : current
    })
  }

  async function submitDraft(event: FormEvent) {
    event.preventDefault()
    if (!draft || !draftGap || !draftTitle.trim() || submitPending.current) return
    submitPending.current = true
    setDraftSaving(true)
    const id = draft.kind === 'task' ? 'task:' + draft.blockId : 'event:' + draft.itemId
    setArrivingId(id)
    try {
      const color = draft.explicitColor ?? draft.automaticColor
      const colorSource: ItemColorSource = draft.explicitColor ? 'explicit' : 'automatic'
      const saved = await onCreate(draft.kind, draftTitle.trim(), { start: draft.start, end: draft.end }, color, colorSource, { itemId: draft.itemId, blockId: draft.blockId })
      if (!saved) {
        setArrivingId(null)
        return
      }
      setDraft(null)
      setDraftTitle('')
      captureTrigger.current = null
      requestAnimationFrame(() => {
        if (document.activeElement !== document.body && !draftInputRef.current?.contains(document.activeElement)) return
        const card = Array.from(trackRef.current?.querySelectorAll<HTMLElement>('[data-activity-id]') ?? [])
          .find(node => node.dataset.activityId === id)
        card?.focus({ preventScroll: true })
      })
    } finally {
      submitPending.current = false
      setDraftSaving(false)
    }
  }

  function timelineScrollContainer() {
    const viewport = scrollRef.current
    if (viewport && (window.matchMedia('(min-width: 48rem)').matches || viewport.scrollHeight > viewport.clientHeight + 1)) return viewport
    let node = viewport?.parentElement ?? null
    while (node && node !== document.body) {
      const overflow = getComputedStyle(node).overflowY
      if ((overflow === 'auto' || overflow === 'scroll') && node.scrollHeight > node.clientHeight + 1) return node
      node = node.parentElement
    }
    return document.scrollingElement as HTMLElement | null
  }

  function scrollNearEdge(scroll: HTMLElement, clientY: number) {
    const box = scroll === document.scrollingElement
      ? { top: 0, bottom: window.innerHeight }
      : scroll.getBoundingClientRect()
    const edge = 44
    if (clientY < box.top + edge) scroll.scrollTop -= Math.max(4, Math.ceil((box.top + edge - clientY) / 5))
    else if (clientY > box.bottom - edge) scroll.scrollTop += Math.max(4, Math.ceil((clientY - box.bottom + edge) / 5))
  }

  function rangeDuringGesture(gesture: TimelineGesture) {
    const scrollTop = timelineScrollContainer()?.scrollTop ?? gesture.startScrollTop
    const delta = gesture.clientY - gesture.startY + scrollTop - gesture.startScrollTop
    if (gesture.kind === 'resize') {
      const { item, edge } = gesture
      const instant = gesture.initialInstant + delta * (item.end - item.start) / gesture.itemHeight
      return timelineResizeRange(item.start, item.end, edge, instant)
    }

    const { anchor, gap, gapHeight } = gesture
    const instant = timelineInstantFromAnchor(anchor, delta, gap.start, gap.end, gapHeight) ?? anchor
    const range = timelineDragRange(anchor, instant)
    const kind = gap.end - gap.start < MINUTE ? 'event' : 'task'
    return timelineCaptureSlot(gap, kind, range.start, Math.min(range.end, gap.end) - Math.max(range.start, gap.start))
  }

  function updateGesturePreview(gesture: TimelineGesture) {
    if (previewFrame.current !== null) return
    previewFrame.current = requestAnimationFrame(() => {
      previewFrame.current = null
      const range = rangeDuringGesture(gesture)
      if (!range) return
      if (gesture.kind === 'create') {
        setSelection(current => current?.start === range.start && current.end === range.end ? current : range)
      } else {
        setResizePreview(current => current?.item.id === gesture.item.id && current.start === range.start && current.end === range.end
          ? current : { item: gesture.item, ...range })
      }
    })
  }

  function startAutoScroll() {
    if (autoScrollRef.current !== null) return
    autoScrollRef.current = window.setInterval(() => {
      const gesture = gestureRef.current
      const scroll = timelineScrollContainer()
      if (!gesture?.moved || !scroll) return
      const previous = scroll.scrollTop
      scrollNearEdge(scroll, gesture.clientY)
      if (scroll.scrollTop !== previous) updateGesturePreview(gesture)
    }, 24)
  }

  const clearGesture = useCallback(() => {
    if (previewFrame.current !== null) cancelAnimationFrame(previewFrame.current)
    if (autoScrollRef.current !== null) window.clearInterval(autoScrollRef.current)
    previewFrame.current = null
    autoScrollRef.current = null
    gestureRef.current = null
  }, [])

  const cancelGesture = useCallback(() => {
    clearGesture()
    setSelection(null)
    setResizePreview(null)
  }, [clearGesture])

  useEffect(() => {
    function escape(event: KeyboardEvent) {
      if (event.key === 'Escape' && gestureRef.current) cancelGesture()
    }
    function blur() {
      if (gestureRef.current) cancelGesture()
    }
    document.addEventListener('keydown', escape)
    window.addEventListener('blur', blur)
    return () => {
      document.removeEventListener('keydown', escape)
      window.removeEventListener('blur', blur)
      clearGesture()
    }
  }, [cancelGesture, clearGesture])

  function handlePointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || event.pointerType === 'touch' || dragging || draft || gestureRef.current) return
    const target = event.target instanceof Element ? event.target : null
    if (target?.closest('[data-no-schedule],button,a,input,textarea,select')) return
    const gapNode = target?.closest<HTMLElement>('[data-available-gap]')
    const segmentNode = gapNode?.closest<HTMLElement>('[data-segment]')
    const index = Number(segmentNode?.dataset.segment)
    const gap = segments[index]
    if (!gapNode || gap?.kind !== 'gap') return
    const box = gapNode.getBoundingClientRect()
    const instant = timelineInstantAtRangePosition(event.clientY, gap.start, gap.end, box.top, box.height)
    if (instant === undefined) return
    const kind = gap.end - gap.start >= MINUTE ? 'task' : 'event'
    const slot = timelineCaptureSlot(gap, kind, snapTimelineInstant(instant))
    if (!slot) return
    gestureRef.current = {
      kind: 'create', pointerId: event.pointerId, startY: event.clientY, clientY: event.clientY,
      startScrollTop: timelineScrollContainer()?.scrollTop ?? 0, moved: false,
      gap, gapHeight: box.height, anchor: slot.start, trigger: gapNode.querySelector('[data-thread-trigger]'),
    }
    setSelection(slot)
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    startAutoScroll()
  }

  function startResize(event: ReactPointerEvent<HTMLButtonElement>, item: TimelineActivity, edge: 'start' | 'end') {
    if (event.button !== 0 || gestureRef.current) return
    event.preventDefault()
    event.stopPropagation()
    event.currentTarget.focus({ preventScroll: true })
    const box = event.currentTarget.closest('[data-activity-id]')?.getBoundingClientRect()
    const initialInstant = box
      ? timelineInstantAtRangePosition(event.clientY, item.start, item.end, box.top, box.height, false)
      : undefined
    gestureRef.current = {
      kind: 'resize', pointerId: event.pointerId, startY: event.clientY, clientY: event.clientY,
      startScrollTop: timelineScrollContainer()?.scrollTop ?? 0, moved: false,
      item, edge, initialInstant: initialInstant ?? (edge === 'start' ? item.start : item.end),
      itemHeight: Math.max(1, box?.height ?? timelineCardHeight(item.end - item.start)),
    }
    setResizePreview({ item, start: item.start, end: item.end })
    event.currentTarget.setPointerCapture(event.pointerId)
    startAutoScroll()
  }

  function canResize(item: TimelineActivity) {
    if (item.kind === 'event') {
      return item.event.starts_at && item.event.ends_at &&
        Date.parse(item.event.starts_at) === item.start && Date.parse(item.event.ends_at) === item.end
    }
    if (!item.block.id || completedActivity(item)) return false
    const start = Date.parse(item.block.starts_at)
    const end = item.block.ends_at ? Date.parse(item.block.ends_at) : start + SLOT_MINUTES * MINUTE
    return start === item.start && end === item.end
  }

  function nudgeResize(event: ReactKeyboardEvent<HTMLButtonElement>, item: TimelineActivity, edge: 'start' | 'end') {
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
    event.preventDefault()
    const direction = event.key === 'ArrowUp' ? -1 : 1
    const current = edge === 'start' ? item.start : item.end
    onResize(item, timelineResizeRange(item.start, item.end, edge, current + direction * 5 * MINUTE))
  }

  function handlePointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    const gesture = gestureRef.current
    if (!gesture || gesture.pointerId !== event.pointerId) return
    gesture.clientY = event.clientY
    gesture.moved ||= timelineGestureActivated(event.clientY - gesture.startY)
    if (!gesture.moved) return
    const scroll = timelineScrollContainer()
    if (scroll) scrollNearEdge(scroll, event.clientY)
    updateGesturePreview(gesture)
  }

  function handlePointerUp(event: ReactPointerEvent<HTMLDivElement>) {
    const gesture = gestureRef.current
    if (!gesture || gesture.pointerId !== event.pointerId) return
    gesture.clientY = event.clientY
    const range = gesture.moved ? rangeDuringGesture(gesture) : null
    cancelGesture()
    if (gesture.kind === 'create') {
      openDraft(gesture.gap, gesture.trigger, range?.start ?? gesture.anchor, range ? range.end - range.start : undefined)
    } else if (range) onResize(gesture.item, range)
  }

  function handlePointerCancel(event: ReactPointerEvent<HTMLDivElement>) {
    if (gestureRef.current?.pointerId === event.pointerId) cancelGesture()
  }

  const firstCommitment = activities[0]
  const lastCommitment = segments.findLast(segment => segment.kind === 'busy')
  const hourMarkers: { instant: number; top: number }[] = []
  if (geometry?.segments.length === segments.length && firstCommitment && lastCommitment) {
    const halfHour = 30 * MINUTE
    const markedCommitments = new Set<string>()
    for (let instant = bounds.start + Math.ceil((firstCommitment.start - bounds.start) / halfHour) * halfHour;
      instant <= lastCommitment.end; instant += halfHour) {
      if (new Date(instant).getMinutes() !== 0) continue
      const ongoing = activities.filter(item => item.start <= instant && instant < item.end)
      const nextHour = instant + (new Date(instant + halfHour).getMinutes() === 0 ? halfHour : 2 * halfHour)
      const nearEnd = ongoing.some(item => item.end - item.start > 60 * MINUTE && nextHour >= item.end)
      if (!nearEnd && ongoing.some(item => markedCommitments.has(item.id))) continue
      const top = timelinePosition(instant, segments, geometry.segments)
      if (top !== undefined && top - (hourMarkers.at(-1)?.top ?? -Infinity) >= 22) {
        hourMarkers.push({ instant, top })
        for (const item of ongoing) markedCommitments.add(item.id)
      }
    }
  }
  const markerTop = now !== null && geometry && firstCommitment && lastCommitment &&
    now >= firstCommitment.start && now <= lastCommitment.end
    ? timelinePosition(now, segments, geometry.segments) : undefined
  const measureDragRange = useEffectEvent(() => {
    if (!dragging || !active || !geometry || !overTimeline) return null
    const point = timelineDragPoint(active, activatorEvent, dragPointer.current?.y)
    if (!point) return null
    const { clientY, initial, origin } = point
    const instant = timelineInstantAtPosition(clientY - trackTopRef.current, segments, geometry.segments)
    const source = active.data.current
    if (instant === undefined || !source) return null
    const item = source.item as TimelineActivity | undefined
    const block = source.block as AgendaBlock | undefined
    const event = source.event as CalendarEventWithList | undefined
    const duration = block?.ends_at ? Date.parse(block.ends_at) - Date.parse(block.starts_at)
      : event?.ends_at && event.starts_at ? Date.parse(event.ends_at) - Date.parse(event.starts_at)
      : SLOT_MINUTES * MINUTE
    const visibleDuration = item ? item.end - item.start : duration
    const offset = origin !== undefined && initial
      ? timelinePointerOffset(origin, initial.top, initial.height, visibleDuration)
      : visibleDuration / 2
    const start = Math.max(bounds.start, Math.min(bounds.end - 5 * MINUTE, snapTimelineInstant(instant - offset)))
    return { start, end: start + Math.max(0, duration), color: item ? activityColor(item) : taskColor(source.task as TaskWithList) }
  })
  useEffect(() => {
    if (!dragging || !overTimeline) return
    let frame: number
    const update = () => {
      const next = measureDragRange()
      setDragRange(current => current?.start === next?.start && current?.end === next?.end && current?.color === next?.color
        ? current : next)
      frame = requestAnimationFrame(update)
    }
    frame = requestAnimationFrame(update)
    return () => cancelAnimationFrame(frame)
  }, [dragging, overTimeline])
  const previewRange = selection ?? resizePreview ?? (dragging && overTimeline ? dragRange : null)
  const previewColor = selection ? automaticColorForRange(selection.start, selection.end, 'task')
    : resizePreview ? activityColor(resizePreview.item) : dragRange?.color
  const previewStart = previewRange && geometry ? timelinePosition(Math.max(bounds.start, previewRange.start), segments, geometry.segments) : undefined
  const previewEnd = previewRange && geometry ? timelinePosition(Math.min(bounds.end, previewRange.end), segments, geometry.segments) : undefined

  const composer = draft && captureBounds && (
    <CapturePanel key={draft.itemId} onReady={() => {
      if (document.activeElement === draftInputRef.current) {
        draftInputRef.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
      }
    }}>
      <form className={styles.inlineComposer} onSubmit={submitDraft} data-no-schedule data-no-drag
        style={{ '--preview-color': listColorCssValue(draft.explicitColor ?? draft.automaticColor) } as CSSProperties}>
        <fieldset disabled={draftSaving}>
          <div className={styles.composerRow}>
            <Input ref={draftInputRef} value={draftTitle} onChange={event => setDraftTitle(event.target.value)}
              aria-label={draft.kind === 'event' ? 'Event title' : 'Task title'} placeholder={draft.kind === 'event' ? 'Event title' : 'Task title'}
              aria-describedby="timeline-draft-shortcuts" onKeyDown={event => {
                if (!event.altKey || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return
                event.preventDefault()
                const delta = (event.key === 'ArrowUp' ? -5 : 5) * MINUTE
                if (event.shiftKey) adjustDraftDuration(delta)
                else moveDraftStart(draft.start + delta)
              }} />
            <Button type="submit" variant="ghost" size="icon-sm" aria-label={draft.kind === 'event' ? 'Create event' : 'Create task'}
              disabled={!draftTitle.trim()}><Check aria-hidden="true" /></Button>
            <Button type="button" variant="ghost" size="icon-sm" aria-label="Cancel creation" onClick={cancelDraft}>
              <X aria-hidden="true" />
            </Button>
          </div>
          <p id="timeline-draft-shortcuts" className="sr-only">Use Alt plus Up or Down Arrow to move the start by five minutes. Add Shift to adjust the duration.</p>
          <div className={styles.composerSummary}>
            <div className={styles.composerOptions}>
              <div className={styles.composerKind} role="group" aria-label="Item type">
                <button type="button" aria-pressed={draft.kind === 'task'} disabled={captureBounds.end - captureBounds.start < MINUTE}
                  onClick={() => switchDraftKind('task')}>Task</button>
                <button type="button" aria-pressed={draft.kind === 'event'} onClick={() => switchDraftKind('event')}>Event</button>
              </div>
              <TimelineColorPicker automaticColor={draft.automaticColor} explicitColor={draft.explicitColor}
                value={draft.explicitColor ?? draft.automaticColor} onSelect={color => {
                  setDraft(current => current ? { ...current, explicitColor: color } : current)
                }} />
            </div>
            <div className={styles.timeAdjust}>
              <CaptureStartPicker start={draft.start} earliest={captureBounds.start}
                latest={captureBounds.end - (draft.end - draft.start)} timeFormat={timeFormat} onChange={moveDraftStart} />
              <span aria-label={'End time ' + formatTime(draft.end, timeFormat)}>– {formatTime(draft.end, timeFormat)}</span>
            </div>
            <div className={styles.durationAdjust} role="group" aria-label="Adjust duration">
              <button type="button" aria-label="Shorten duration by five minutes" disabled={draft.end - draft.start <= MINUTE}
                onClick={() => adjustDraftDuration(-5 * MINUTE)}>−</button>
              <span>{durationLabel(draft.end - draft.start)}</span>
              <button type="button" aria-label="Lengthen duration by five minutes" disabled={draft.end >= captureBounds.end}
                onClick={() => adjustDraftDuration(5 * MINUTE)}>+</button>
            </div>
          </div>
        </fieldset>
      </form>
    </CapturePanel>
  )

  function renderActivity(item: TimelineActivity) {
    const phase = activityPhase(item, now, pastDay)
    const taskBusy = item.kind === 'task' && isBusy(item.block.task_id)
    const missed = item.kind === 'task' && isMissedSession(item.block, completedActivity(item), clockDate)
    const title = item.kind === 'event' ? item.event.title : item.block.task.title
    const resizable = Boolean(item.end > item.start && canResize(item)) && renaming?.id !== item.id
    return (
      <TimelineActivityCard item={item} color={activityColor(item)} phase={phase} now={now} missed={missed}
        busy={taskBusy} arriving={arrivingId === item.id} animateLayout={!reducedMotion}>
        {item.kind === 'event' ? <ScheduledEvent event={item.event} item={item} timeFormat={timeFormat} onEvent={onEvent}
          resizable={resizable} editingTitle={renaming?.id === item.id ? title : null}
          onRenameStart={() => onRenameRequest(item)} onRenameSave={value => onRename(item, value)}
          onRenameCancel={onCancelRename} onRenameDetails={value => onOpenDetails(item, value)} /> : <>
          <ScheduledTask block={item.block} item={item} timeFormat={timeFormat} reminders={reminderBadges?.get(item.id)} busy={taskBusy} resizable={resizable}
            onComplete={onComplete} onEdit={onEdit} onAnytime={onAnytime} onUnscheduled={onUnscheduled}
            onRename={() => onRenameRequest(item)} editingTitle={renaming?.id === item.id ? title : null}
            onRenameSave={value => onRename(item, value)} onRenameCancel={onCancelRename}
            onRenameDetails={value => onOpenDetails(item, value)} />
          <ActivityMetadata item={item} />
        </>}
        {resizable && <>
          <button type="button" className={styles.resizeStart} data-no-schedule data-no-drag data-resize-start
            aria-label={`Resize start of ${title}. Use arrow keys to adjust by five minutes`}
            onKeyDown={event => nudgeResize(event, item, 'start')}
            onPointerDown={event => startResize(event, item, 'start')} />
          <button type="button" className={styles.resizeEnd} data-no-schedule data-no-drag
            aria-label={`Resize end of ${title}. Use arrow keys to adjust by five minutes`}
            onKeyDown={event => nudgeResize(event, item, 'end')}
            onPointerDown={event => startResize(event, item, 'end')} />
        </>}
      </TimelineActivityCard>
    )
  }

  return (
    <div className={`${styles.timeline} ${styles.timelineViewport}`} data-empty={empty || undefined}>
      <motion.div layoutScroll id={`today-timeline-scroll-${day}`} ref={scrollRef} className={styles.timelineScroll} data-timeline-scroll
        data-empty={empty || undefined} tabIndex={0} role="region" aria-label="Day's schedule">
        <div ref={setTrackRef} className={styles.track} data-empty={empty || undefined} data-dragging={dragging || undefined}
          onPointerDown={handlePointerDown} onPointerMove={handlePointerMove} onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerCancel} onLostPointerCapture={handlePointerCancel}
          onKeyDown={event => {
            if (event.key === 'Escape' && !event.defaultPrevented && draft && !submitPending.current) {
              event.preventDefault()
              event.stopPropagation()
              cancelDraft()
            }
          }}
          role="group" aria-label="Timed schedule" data-timeline-track>
          <div className={styles.hourRail} aria-hidden="true">
            {hourMarkers.map(({ instant, top }) => (
              <span key={instant} className={styles.hourMarker} style={{ top }}>{formatTime(instant, '24h')}</span>
            ))}
          </div>
          {now !== null && markerTop !== undefined && <>
            <div className={styles.nowLine} style={{ top: markerTop, '--now-line-color': timelineNowLineColor(activities, now) } as CSSProperties} aria-hidden="true" />
          </>}
          {segments.map((segment, index) => {
            const { from, to } = timelineThreadNeighbors(segments, index)
            if (segment.kind === 'gap') {
              const nextSegment = segments[index + 1]
              return (
                <div key={'gap:' + segment.start} data-segment={index} className={styles.segment}>
                  <Gap gap={segment} from={from} to={to} now={now} pastDay={pastDay} timeFormat={timeFormat}
                    shortTail={nextSegment?.kind === 'busy' && nextSegment.activities.length > 1}
                    emptyTitle={empty ? dateHeading(day, now, allDay.length > 0) : undefined}
                    onCapture={openDraft} captureDisabled={draftSaving || dragging || Boolean(selection || resizePreview)}
                    composer={segment === draftGap ? composer : null} />
                </div>
              )
            }
            const first = segment.activities[0]
            return (
              <Fragment key={first.id}>
                {from && <div className={styles.segment}>
                  <TimelineThread from={from} to={first} now={now} pastDay={pastDay} />
                </div>}
                {segment.activities.length > 1
                  ? <OverlapCluster segment={segment} index={index} width={geometry?.width ?? 0}
                    now={now} pastDay={pastDay} renderCard={renderActivity} />
                  : <div data-segment={index} className={styles.segment}>{renderActivity(first)}</div>}
              </Fragment>
            )
          })}
          {previewRange && previewStart !== undefined && previewEnd !== undefined && (
            <div className={styles.interactionPreview}
              style={{
                top: Math.min(previewStart, previewEnd), height: Math.max(44, Math.abs(previewEnd - previewStart)),
                '--preview-color': listColorCssValue(previewColor),
              } as CSSProperties}>
              <div className={styles.previewLabel} role="status">
                <span>{formatTime(previewRange.start, timeFormat)} – {formatTime(previewRange.end, timeFormat)}</span>
                <span>{durationLabel(previewRange.end - previewRange.start)}</span>
              </div>
            </div>
          )}
        </div>
        <div className={styles.timelineEndSpace} aria-hidden="true" />
      </motion.div>
    </div>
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

export function UnscheduledDropTarget({ children }: { children: ReactNode }) {
  const { setNodeRef, isOver, active } = useDroppable({ id: 'home-unscheduled-drop', data: { kind: 'timeline-unscheduled' } })
  const kind = active?.data.current?.kind
  return (
    <div ref={setNodeRef} className={styles.unscheduledDrop} data-drop-ready={kind === 'task' || kind === 'timeline-session'} data-over={isOver}>
      {children}
    </div>
  )
}

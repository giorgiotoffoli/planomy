import { useCallback, useEffect, useMemo, useRef, useState, type ComponentRef, type ComponentProps } from 'react'
import { router, Stack, useFocusEffect } from 'expo-router'
import { DateTimePicker } from '@expo/ui/community/datetime-picker'
import * as Haptics from 'expo-haptics'
import {
  AccessibilityInfo,
  ActivityIndicator,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import type { AgendaBlock, CalendarEventWithList, Category, RecurrenceRule, TaskOccurrence, TaskWithList } from '@planomy/types'
import { addCalendarDays, localDateKey } from '@planomy/lib/today'
import { formatTime, type TimeFormat } from '@planomy/lib/calendar-preferences'
import {
  generateOccurrenceDateKeys,
} from '@planomy/lib/recurrence'
import {
  homeTimelineWeek,
  slotInGap,
  timelineActivityHeight,
  timelineGapHeight,
  timelinePosition,
  type TimelineActivity,
  type TimelineGap,
  type TimelineSegment,
} from '../../../../src/lib/home-timeline'
import type { PlainNote } from '@planomy/lib/notes'
import { CalendarDayCell, CalendarEventCard } from '@/components/calendar'
import { TaskRow } from '@/components/tasks'
import { AppButton, AppIcon, AppSurface, AppText, EmptyState } from '@/components/ui/primitives'
import { NotePaperCard } from '@/features/notes/notes-cards'
import { NativeSheet } from '@/features/notes/native-sheet'
import { useAuth } from '@/lib/auth/AuthProvider'
import { useHome } from './provider'
import { projectMobileHomeDay } from './mobile-home-model'
import { eventDisplayColor, listIdentityColors, useHomeTheme, spacing, radii } from './theme'
import { SourcesBottomSheet } from './sources-bottom-sheet'
import type { HomeEventDraft, HomeSnapshot } from './model'
import { localTimeCandidates, dayBounds } from '../../../../src/lib/agenda'
import { AndroidMoreHeaderButton, AndroidSearchHeaderButton, NativeTabToolbar } from '@/features/navigation/header-actions'

type CaptureContext = { slot?: { start: number; end: number }; day: string }
type SheetKind = 'capture' | 'event' | 'date' | 'event-date' | 'event-start' | 'event-end' | null
type ActiveTask = { task: TaskWithList; block?: AgendaBlock; occurrenceId?: string }
const timeFormat: TimeFormat = '24h'
const noop = () => {}
const noopDrop = () => {}

function dateValue(day: string) {
  const [year, month, date] = day.split('-').map(Number)
  return new Date(year, month - 1, date, 12)
}

function fullDate(day: string, today: string) {
  const value = dateValue(day)
  const options: Intl.DateTimeFormatOptions = day.slice(0, 4) === today.slice(0, 4)
    ? { weekday: 'long', month: 'long', day: 'numeric' }
    : { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }
  return new Intl.DateTimeFormat(undefined, options).format(value)
}

function timeInput(value: Date) {
  return `${String(value.getHours()).padStart(2, '0')}:${String(value.getMinutes()).padStart(2, '0')}`
}

function eventDate(event: CalendarEventWithList) {
  if (event.all_day) return event.starts_on
  if (!event.starts_at) return null
  const parts = new Intl.DateTimeFormat(undefined, { timeZone: event.time_zone, year: 'numeric', month: '2-digit', day: '2-digit' })
    .formatToParts(new Date(event.starts_at))
  const values = Object.fromEntries(parts.filter((part) => part.type !== 'literal').map((part) => [part.type, part.value]))
  return `${values.year}-${values.month}-${values.day}`
}

function eventTime(event: CalendarEventWithList) {
  if (event.all_day || !event.starts_at) return null
  return new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: event.time_zone }).format(new Date(event.starts_at))
}

function durationLabel(milliseconds: number) {
  const minutes = Math.floor(milliseconds / 60_000)
  if (minutes < 1) return 'A moment'
  const hours = Math.floor(minutes / 60)
  const remainder = minutes % 60
  return [hours ? `${hours} hr` : '', remainder ? `${remainder} min` : ''].filter(Boolean).join(' ')
}

function taskColor(task: TaskWithList, fallback: string) {
  return task.list?.color ? listIdentityColors[task.list.color] : fallback
}

function segmentHeight(segment: TimelineSegment) {
  if (segment.kind === 'gap') return Math.max(42, timelineGapHeight(segment.end - segment.start))
  const stackedHeight = segment.activities.length * 76 + (segment.activities.length > 1 ? 24 : 0)
  return Math.max(timelineActivityHeight(segment.end - segment.start), stackedHeight)
}

function timelineGeometry(segments: TimelineSegment[]) {
  let top = 0
  return segments.map((segment) => {
    const height = segmentHeight(segment)
    const item = { top, height }
    top += height
    return item
  })
}

function slotForGap(gap: TimelineGap, selectedDay: string, now: number, today: string) {
  const isCurrent = selectedDay === today && now >= gap.start && now < gap.end
  let preferred = isCurrent ? now : gap.start
  if (!isCurrent && gap.start <= dayBounds(selectedDay).start + 9 * 60 * 60_000 && gap.end > dayBounds(selectedDay).start + 9 * 60 * 60_000) {
    preferred = dayBounds(selectedDay).start + 9 * 60 * 60_000
  }
  return slotInGap(gap, preferred)
}

function eventIsOnDay(event: CalendarEventWithList, day: string) {
  if (event.all_day) return Boolean(event.starts_on && event.ends_on && event.starts_on <= day && event.ends_on > day)
  return eventDate(event) === day
}

function dayCounts(day: string, snapshot: HomeSnapshot) {
  const taskIds = new Set<string>()
  for (const task of snapshot.tasks) {
    if (task.due_date === day) taskIds.add(task.id)
    if (task.recurrence_rule && generateOccurrenceDateKeys(task.recurrence_rule, day, addCalendarDays(day, 1)).includes(day)) taskIds.add(task.id)
  }
  for (const selection of snapshot.dailySelections) if (selection.selected_date === day) taskIds.add(selection.task_id)
  for (const block of snapshot.scheduledBlocks) if (localDateKey(new Date(block.starts_at)) === day) taskIds.add(block.task_id)
  return {
    date: day,
    taskCount: taskIds.size,
    eventCount: snapshot.upcomingEvents.filter((event) => eventIsOnDay(event, day)).length,
  }
}

function QuietDay({ title }: { title: string }) {
  const colors = useHomeTheme()
  return (
    <View style={styles.quietDay} accessibilityRole="summary">
      <View style={[styles.quietArt, { backgroundColor: colors.accentSubtle }]}>
        <AppIcon name={{ ios: 'sun.max.fill', android: 'wb_sunny', web: 'wb_sunny' }} size={33} color={colors.accent} />
        <View style={[styles.quietLeaf, { backgroundColor: colors.success }]}>
          <AppIcon name={{ ios: 'leaf.fill', android: 'eco', web: 'eco' }} size={15} color={colors.background} />
        </View>
      </View>
      <AppText variant="body" weight="600" style={styles.quietTitle}>{title}</AppText>
    </View>
  )
}

function BoundaryFade({ color, bottom }: { color: string; bottom: number }) {
  return (
    <View pointerEvents="none" style={[styles.bottomFade, { bottom }]}>
      {[0.02, 0.06, 0.12, 0.2].map((opacity, index) => <View key={index} style={{ flex: 1, backgroundColor: color, opacity }} />)}
    </View>
  )
}

function DayNavigation({
  day,
  today,
  snapshot,
  compact = false,
  onPrevious,
  onNext,
  onToday,
  onChooseDate,
  onSelectDate,
  onLayout,
}: {
  day: string
  today: string
  snapshot: HomeSnapshot | null
  compact?: boolean
  onPrevious: () => void
  onNext: () => void
  onToday: () => void
  onChooseDate: () => void
  onSelectDate: (date: string) => void
  onLayout?: ComponentProps<typeof View>['onLayout']
}) {
  const colors = useHomeTheme()
  const week = homeTimelineWeek(day, 0)
  return (
    <View onLayout={onLayout} style={[styles.dayNavigation, compact && styles.compactNavigation, compact && { borderBottomColor: colors.separator }, { backgroundColor: colors.background }]}>
      {compact ? (
        <>
          <Pressable accessibilityRole="button" accessibilityLabel={`Choose ${fullDate(day, today)}`} onPress={onChooseDate} style={styles.compactDate}>
            <AppText variant="footnote" weight="600" numberOfLines={1}>{fullDate(day, today)}</AppText>
          </Pressable>
          {day !== today ? <Pressable accessibilityRole="button" accessibilityLabel="Go to today" onPress={onToday} style={styles.todayPill}><AppText variant="caption" weight="600" tone="accent">Today</AppText></Pressable> : null}
          <Pressable accessibilityRole="button" accessibilityLabel="Previous day" onPress={onPrevious} style={styles.dayArrow}><AppIcon name={{ ios: 'chevron.left', android: 'chevron_left', web: 'chevron_left' }} size={18} color={colors.secondary} /></Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel="Next day" onPress={onNext} style={styles.dayArrow}><AppIcon name={{ ios: 'chevron.right', android: 'chevron_right', web: 'chevron_right' }} size={18} color={colors.secondary} /></Pressable>
        </>
      ) : (
        <>
          <View style={styles.dateTitleRow}>
            <Pressable accessibilityRole="button" accessibilityLabel={`Choose ${fullDate(day, today)}`} onPress={onChooseDate} style={styles.dateTitle}>
              <AppText variant="footnote" tone="secondary">{new Intl.DateTimeFormat(undefined, { weekday: 'long' }).format(dateValue(day))}</AppText>
              <AppText variant="title" weight="700" numberOfLines={1}>{new Intl.DateTimeFormat(undefined, { month: 'long', day: 'numeric', ...(day.slice(0, 4) !== today.slice(0, 4) ? { year: 'numeric' } : {}) }).format(dateValue(day))}</AppText>
            </Pressable>
            <View style={styles.dateControls}>
              {day !== today ? <Pressable accessibilityRole="button" onPress={onToday} style={styles.todayPill}><AppText variant="caption" weight="600" tone="accent">Today</AppText></Pressable> : null}
              <Pressable accessibilityRole="button" accessibilityLabel="Previous day" onPress={onPrevious} style={styles.dayArrow}><AppIcon name={{ ios: 'chevron.left', android: 'chevron_left', web: 'chevron_left' }} size={19} color={colors.secondary} /></Pressable>
              <Pressable accessibilityRole="button" accessibilityLabel="Next day" onPress={onNext} style={styles.dayArrow}><AppIcon name={{ ios: 'chevron.right', android: 'chevron_right', web: 'chevron_right' }} size={19} color={colors.secondary} /></Pressable>
              <Pressable accessibilityRole="button" accessibilityLabel="Choose a date" onPress={onChooseDate} style={styles.dayArrow}><AppIcon name={{ ios: 'calendar', android: 'calendar_month', web: 'calendar_month' }} size={19} color={colors.secondary} /></Pressable>
            </View>
          </View>
          <View style={styles.weekRow}>
            <Pressable accessibilityRole="button" accessibilityLabel="Previous week" onPress={() => onSelectDate(addCalendarDays(day, -7))} style={styles.weekArrow}><AppIcon name={{ ios: 'chevron.left', android: 'chevron_left', web: 'chevron_left' }} size={17} color={colors.secondary} /></Pressable>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.weekDays}>
              {week.map((date) => {
                const counts = snapshot ? dayCounts(date, snapshot) : { date, taskCount: 0, eventCount: 0 }
                return <CalendarDayCell key={date} {...counts} selected={date === day} today={date === today} onPress={() => onSelectDate(date)} />
              })}
            </ScrollView>
            <Pressable accessibilityRole="button" accessibilityLabel="Next week" onPress={() => onSelectDate(addCalendarDays(day, 7))} style={styles.weekArrow}><AppIcon name={{ ios: 'chevron.right', android: 'chevron_right', web: 'chevron_right' }} size={17} color={colors.secondary} /></Pressable>
          </View>
        </>
      )}
    </View>
  )
}

function TimelineSummary({ day, today, now, activities }: {
  day: string
  today: string
  now: number
  activities: TimelineActivity[]
}) {
  const colors = useHomeTheme()
  if (day !== today) return null
  const current = activities.filter((item) => item.start <= now && now < item.end)
  const next = activities.find((item) => item.start > now)
  const title = (item: TimelineActivity) => item.kind === 'event' ? item.event.title : item.block.task.title
  return (
    <View style={styles.summaryRow}>
      <View style={styles.summaryCell}>
        <AppText variant="caption" tone="secondary">Now · {formatTime(now, timeFormat)}</AppText>
        <AppText variant="footnote" weight="600" numberOfLines={1}>{current.length ? current.map(title).join(' · ') : 'Free time'}</AppText>
      </View>
      {next ? <View style={[styles.summaryCell, { borderLeftColor: colors.separator }]}>
        <AppText variant="caption" tone="secondary">Next · {formatTime(next.start, timeFormat)}</AppText>
        <AppText variant="footnote" weight="500" numberOfLines={1}>{title(next)}</AppText>
      </View> : null}
    </View>
  )
}

function TimelineView({
  day,
  today,
  now,
  timeline,
  onCapture,
  onOpenEvent,
  onOpenTask,
  onCompleteTask,
  onTaskActions,
  pauseSnap,
  busy,
  categories,
}: {
  day: string
  today: string
  now: number
  timeline: ReturnType<typeof projectMobileHomeDay>['timeline']
  onCapture: (slot: { start: number; end: number }) => void
  onOpenEvent: (event: CalendarEventWithList) => void
  onOpenTask: (task: TaskWithList) => void
  onCompleteTask: (task: TaskWithList, occurrenceId?: string) => void
  onTaskActions: (task: TaskWithList, block?: AgendaBlock) => void
  pauseSnap: (paused: boolean) => void
  busy: boolean
  categories: Category[]
}) {
  const colors = useHomeTheme()
  const { segments, allDay, activities } = timeline
  const geometry = useMemo(() => timelineGeometry(segments), [segments])
  const marker = day === today ? timelinePosition(now, segments, geometry) : undefined
  const activeSegment = day === today ? segments.find((segment) => segment.start <= now && now < segment.end) : undefined

  function activateNow() {
    if (activeSegment?.kind === 'busy') {
      const activity = activeSegment.activities.find((item) => item.start <= now && now < item.end)
      if (activity?.kind === 'event') onOpenEvent(activity.event)
      else if (activity?.kind === 'task') onOpenTask(activity.block.task)
      return
    }
    if (activeSegment?.kind === 'gap') {
      const slot = slotInGap(activeSegment, now)
      if (slot) onCapture(slot)
    }
  }

  return (
    <View style={styles.timelineArea}>
      <TimelineSummary day={day} today={today} now={now} activities={activities} />
      {allDay.length ? (
        <View style={styles.allDayGroup}>
          <AppText variant="caption" weight="600" tone="secondary">All day</AppText>
          <View style={styles.allDayRows}>
            {allDay.map((event) => <CalendarEventCard key={event.id} event={event} timeLabel="All day" onPress={() => onOpenEvent(event)} />)}
          </View>
        </View>
      ) : null}
      {!activities.length ? <AppText variant="caption" tone="secondary" style={styles.openScheduleLabel}>Open time</AppText> : null}
      <View style={styles.timelineTrack} accessibilityRole="group" accessibilityLabel="Daily timeline">
        <View style={[styles.timelineRail, { backgroundColor: colors.separator }]} />
        {segments.map((segment, index) => {
          const key = `${segment.kind}:${segment.start}:${index}`
          const height = geometry[index]?.height ?? segmentHeight(segment)
          if (segment.kind === 'gap') {
            const slot = slotForGap(segment, day, now, today)
            const current = day === today && segment.start <= now && now < segment.end
            const available = current ? Math.max(0, segment.end - now) : segment.end - segment.start
            return (
              <View key={key} style={[styles.timelineGap, { minHeight: height }]}>
                <View style={styles.timelineTimeColumn}><AppText variant="caption" tone="secondary">{formatTime(segment.start, timeFormat)}</AppText></View>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`${durationLabel(available)} free. Add a task or event.`}
                  disabled={!slot}
                  onPress={() => slot && onCapture(slot)}
                  onPressIn={() => pauseSnap(true)}
                  onPressOut={() => pauseSnap(false)}
                  style={({ pressed }) => [styles.freeGap, { borderColor: colors.separator, backgroundColor: colors.surface }, pressed && { opacity: 0.72 }, !slot && { opacity: 0.48 }]}
                >
                  <View style={styles.freeGapCopy}>
                    <AppText variant="caption" weight="500" numberOfLines={1}>{slot ? `${durationLabel(available)} free` : 'A short gap'}</AppText>
                    <AppText variant="caption" tone="secondary" numberOfLines={1}>{formatTime(segment.start, timeFormat)} – {formatTime(segment.end, timeFormat)}</AppText>
                  </View>
                  {slot ? <AppIcon name={{ ios: 'plus', android: 'add', web: 'add' }} size={17} color={colors.accent} /> : null}
                </Pressable>
                <View style={styles.timelineEndTime}><AppText variant="caption" tone="muted">{formatTime(segment.end, timeFormat)}</AppText></View>
              </View>
            )
          }
          return (
            <View key={key} style={[styles.busyGroup, { minHeight: height }]}>
              {segment.activities.length > 1 ? <AppText variant="caption" tone="secondary" style={styles.overlapLabel}>{segment.activities.length} overlapping</AppText> : null}
              {segment.activities.map((activity) => {
                const color = activity.kind === 'event'
                  ? eventDisplayColor(activity.event, colors.warning)
                  : taskColor(activity.block.task, colors.accent)
                return (
                  <View key={activity.id} style={styles.timelineActivity}>
                    <View style={styles.timelineTimeColumn}>
                      <AppText variant="caption" weight="600" tone="secondary">{formatTime(activity.start, timeFormat)}</AppText>
                      {activity.end - activity.start > 60_000 ? <AppText variant="caption" tone="muted">{formatTime(activity.end, timeFormat)}</AppText> : null}
                    </View>
                    <View style={[styles.activityAccent, { backgroundColor: color }]} />
                    <View style={styles.activityBody}>
                      {activity.kind === 'event' ? (
                        <CalendarEventCard event={activity.event} timeLabel={eventTime(activity.event)} onPress={() => onOpenEvent(activity.event)} />
                      ) : (
                        <TaskRow
                          task={activity.block.task}
                          category={categories.find((item) => item.id === activity.block.task.category_id)}
                          today={day}
                          metadataAppearance="plain"
                          showDivider={false}
                          showDeadline={activity.block.id?.startsWith('deadline:') || undefined}
                          scheduledBlock={activity.block.id?.startsWith('deadline:') ? null : activity.block}
                          completionDisabled={busy}
                          onPress={() => onOpenTask(activity.block.task)}
                          onToggleComplete={() => onCompleteTask(activity.block.task, activity.block.occurrence_id ?? undefined)}
                          onActions={() => onTaskActions(activity.block.task, activity.block)}
                        />
                      )}
                    </View>
                  </View>
                )
              })}
            </View>
          )
        })}
        {marker !== undefined ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Current time ${formatTime(now, timeFormat)}. Open the current timeline item or add a task in free time.`}
            onPress={activateNow}
            onPressIn={() => pauseSnap(true)}
            onPressOut={() => pauseSnap(false)}
            style={[styles.nowScrubber, { top: Math.max(0, marker - 16) }]}
          >
            <View style={[styles.nowLabel, { backgroundColor: colors.danger }]}><AppText variant="caption" weight="700" style={{ color: '#FFFFFF' }}>{formatTime(now, timeFormat)}</AppText></View>
            <View style={[styles.nowLine, { backgroundColor: colors.danger }]} />
          </Pressable>
        ) : null}
      </View>
    </View>
  )
}

function TaskActionsSheet({
  active,
  selectedDay,
  today,
  onEdit,
  onComplete,
  onRemoveTime,
  onMoveToAnytime,
}: {
  active: ActiveTask | null
  selectedDay: string
  today: string
  onEdit: () => void
  onComplete: () => void
  onRemoveTime: () => void
  onMoveToAnytime: () => void
}) {
  const colors = useHomeTheme()
  if (!active) return null
  const isPersistedBlock = Boolean(active.block?.id && !active.block.id.startsWith('projected-') && !active.block.id.startsWith('deadline:'))
  return (
    <View style={styles.sheetContent}>
      <AppText variant="title" weight="700">{active.task.title}</AppText>
      <AppText variant="caption" tone="secondary">{active.task.list?.title ?? 'Unsorted'} · {fullDate(selectedDay, today)}</AppText>
      <View style={[styles.sheetDivider, { backgroundColor: colors.separator }]} />
      <SheetAction title="Edit task" icon={{ ios: 'pencil', android: 'edit', web: 'edit' }} onPress={onEdit} />
      <SheetAction title={active.task.completed ? 'Reopen task' : 'Complete task'} icon={{ ios: active.task.completed ? 'arrow.uturn.backward' : 'checkmark', android: active.task.completed ? 'undo' : 'check', web: active.task.completed ? 'undo' : 'check' }} onPress={onComplete} />
      {active.task.due_time && !active.task.recurrence_rule ? <SheetAction title="Remove due time" icon={{ ios: 'clock.badge.xmark', android: 'schedule', web: 'schedule' }} onPress={onRemoveTime} /> : null}
      {isPersistedBlock ? <SheetAction title="Move to Anytime" icon={{ ios: 'arrow.down.to.line', android: 'south', web: 'south' }} onPress={onMoveToAnytime} /> : null}
    </View>
  )
}

function SheetAction({ title, icon, onPress }: { title: string; icon: ComponentProps<typeof AppIcon>['name']; onPress: () => void }) {
  const colors = useHomeTheme()
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={({ pressed }) => [styles.sheetAction, { borderBottomColor: colors.separator }, pressed && { opacity: 0.7 }]}>
      <AppIcon name={icon} size={19} color={colors.accent} />
      <AppText variant="body" weight="500" style={{ flex: 1 }}>{title}</AppText>
      <AppIcon name={{ ios: 'chevron.right', android: 'chevron_right', web: 'chevron_right' }} size={15} color={colors.muted} />
    </Pressable>
  )
}

export function HomeScreen() {
  const {
    status,
    data,
    busy,
    day: today,
    now,
    mode,
    refresh,
    refreshing,
    startPreview,
    endPreview,
    notice,
    dismissNotice,
    run,
    loadDay,
    createEvent,
    moveScheduledBlockToAnytime,
  } = useHome()
  const colors = useHomeTheme()
  const { lockVault, state: authState, notesSource } = useAuth()
  const insets = useSafeAreaInsets()
  const [selectedDate, setSelectedDate] = useState<string | null>(null)
  const selectedDay = selectedDate ?? today
  const [loadedDay, setLoadedDay] = useState<string | null>(null)
  const [loadedSnapshot, setLoadedSnapshot] = useState<HomeSnapshot | null>(null)
  const selectedSnapshot = selectedDay === today ? data : loadedDay === selectedDay ? loadedSnapshot : null
  const [dateLoading, setDateLoading] = useState(false)
  const [dateError, setDateError] = useState(false)
  const [sheet, setSheet] = useState<SheetKind>(null)
  const [capture, setCapture] = useState<CaptureContext | null>(null)
  const [activeTask, setActiveTask] = useState<ActiveTask | null>(null)
  const [sourcesPresented, setSourcesPresented] = useState(false)
  const [sourceSheetKey, setSourceSheetKey] = useState(0)
  const [overdueExpanded, setOverdueExpanded] = useState(false)
  const [anytimeExpanded, setAnytimeExpanded] = useState(false)
  const [completedExpanded, setCompletedExpanded] = useState(false)
  const [recentNotes, setRecentNotes] = useState<PlainNote[] | null>(null)
  const [notesBusy, setNotesBusy] = useState(false)
  const [eventTitle, setEventTitle] = useState('')
  const [eventLocation, setEventLocation] = useState('')
  const [eventDescription, setEventDescription] = useState('')
  const [eventDateKey, setEventDateKey] = useState(selectedDay)
  const [eventStart, setEventStart] = useState(() => new Date(`${today}T09:00:00`))
  const [eventEnd, setEventEnd] = useState(() => new Date(`${today}T10:00:00`))
  const [eventAllDay, setEventAllDay] = useState(false)
  const [eventRepeat, setEventRepeat] = useState<'never' | 'daily' | 'weekly' | 'monthly'>('never')
  const [reduceMotion, setReduceMotion] = useState(false)
  const [snapAnchor, setSnapAnchor] = useState(0)
  const [viewportHeight, setViewportHeight] = useState(0)
  const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null)
  const scrollY = useRef(0)
  const lastVelocity = useRef(0)
  const snapPaused = useRef(false)
  const snapPauseTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const snapTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const programmaticScroll = useRef(false)
  const requestRef = useRef(0)

  useEffect(() => {
    let active = true
    void AccessibilityInfo.isReduceMotionEnabled().then((enabled) => { if (active) setReduceMotion(enabled) })
    const listener = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduceMotion)
    return () => { active = false; listener.remove() }
  }, [])

  const loadSelectedDay = useCallback(async (date: string) => {
    const request = ++requestRef.current
    setDateLoading(true)
    setDateError(false)
    try {
      const result = await loadDay(date)
      if (requestRef.current === request) {
        setLoadedSnapshot(result)
        setLoadedDay(date)
      }
    } catch {
      if (requestRef.current === request) {
        setDateError(true)
      }
    } finally {
      if (requestRef.current === request) setDateLoading(false)
    }
  }, [loadDay])

  useFocusEffect(useCallback(() => {
    if (status === 'ready' && selectedDay !== today) void loadSelectedDay(selectedDay)
    return () => { requestRef.current += 1 }
  }, [loadSelectedDay, selectedDay, status, today]))

  const projection = useMemo(() => selectedSnapshot ? projectMobileHomeDay(selectedDay, selectedSnapshot, new Date(now)) : null, [now, selectedDay, selectedSnapshot])
  const activeAnytime = projection?.tasks.anytime.filter((entry) => !entry.task.completed) ?? []
  const completedAnytime = projection?.tasks.anytime.filter((entry) => entry.task.completed) ?? []
  const overdue = selectedDay === today ? projection?.tasks.overdue ?? [] : []

  useFocusEffect(useCallback(() => {
    let active = true
    if (!notesSource) {
      setRecentNotes([])
      return () => { active = false }
    }
    void notesSource.getRecentNotes().then((notes) => { if (active) setRecentNotes(notes.slice(0, 4)) }).catch(() => { if (active) setRecentNotes([]) })
    return () => { active = false }
  }, [notesSource]))

  function pauseSnap(paused: boolean) {
    snapPaused.current = paused
    if (snapPauseTimer.current) clearTimeout(snapPauseTimer.current)
    if (!paused) snapPauseTimer.current = setTimeout(() => { snapPaused.current = false }, 250)
  }

  function presentSources() {
    setSourceSheetKey((key) => key + 1)
    setSourcesPresented(true)
  }

  function scrollToRest(position: 'top' | 'anytime') {
    const y = position === 'top' ? 0 : snapAnchor
    if (position === 'anytime' && y <= 0) return
    programmaticScroll.current = true
    scrollRef.current?.scrollTo({ y, animated: !reduceMotion })
    setTimeout(() => { programmaticScroll.current = false }, reduceMotion ? 0 : 450)
    void Haptics.selectionAsync().catch(() => {})
  }

  function snapAfterRelease() {
    if (programmaticScroll.current || sheet || activeTask || snapPaused.current || snapAnchor <= 0) return
    const y = scrollY.current
    if (y < 0 || y > snapAnchor + 18) return
    const velocity = lastVelocity.current
    let target: 'top' | 'anytime' | null = null
    if (velocity > 0.35 && y > Math.min(72, snapAnchor * 0.2) && snapAnchor - y < Math.max(viewportHeight * 0.9, 220)) target = 'anytime'
    else if (velocity < -0.35 && y < viewportHeight * 0.62) target = 'top'
    else if (Math.abs(velocity) <= 0.35 && y > 18 && y < snapAnchor) target = y > snapAnchor * 0.54 ? 'anytime' : y < viewportHeight * 0.5 ? 'top' : null
    if (target) scrollToRest(target)
  }

  function scheduleSnap() {
    if (snapTimer.current) clearTimeout(snapTimer.current)
    snapTimer.current = setTimeout(snapAfterRelease, 130)
  }

  function chooseDay(date: string) {
    if (date === selectedDay) return
    const wasAtAnytime = snapAnchor > 0 && scrollY.current >= snapAnchor - 48
    setSelectedDate(date === today ? null : date)
    setAnytimeExpanded(false)
    setOverdueExpanded(false)
    setDateError(false)
    if (date === today) {
      requestRef.current += 1
      setDateLoading(false)
    } else setDateLoading(true)
    void Haptics.selectionAsync().catch(() => {})
    if (wasAtAnytime) setTimeout(() => scrollToRest('anytime'), 80)
  }

  function openTask(task: TaskWithList) {
    pauseSnap(true)
    router.push({ pathname: '/task', params: { id: task.id } })
  }

  function completeTask(task: TaskWithList, occurrenceId?: string) {
    const persistedOccurrenceId = occurrenceId?.startsWith('projected:') ? undefined : occurrenceId
    const command = { type: 'complete' as const, id: task.id, completed: !task.completed, day: selectedDay, ...(persistedOccurrenceId ? { occurrenceId: persistedOccurrenceId } : {}) }
    void run(command, task.recurrence_rule ? 'Occurrence updated' : task.completed ? 'Task reopened' : 'Task completed', { ...command, completed: task.completed }, { optimistic: false }).then((ok) => {
      if (ok) void loadSelectedDay(selectedDay)
    })
  }

  function openCapture(context: CaptureContext) {
    setCapture(context)
    setSheet('capture')
  }

  function openTaskFromCapture() {
    const context = capture
    setSheet(null)
    setCapture(null)
    if (!context) return
    const dueTime = context.slot ? timeInput(new Date(context.slot.start)) : undefined
    router.push({ pathname: '/add-task', params: { dueDate: context.day, ...(dueTime ? { dueTime } : {}) } })
  }

  function openEventFromCapture() {
    const start = capture?.slot?.start ?? localTimeCandidates(selectedDay, '09:00')[0] ?? new Date(`${selectedDay}T09:00:00`).getTime()
    const end = capture?.slot?.end ?? start + 60 * 60_000
    setEventDateKey(selectedDay)
    setEventStart(new Date(start))
    setEventEnd(new Date(end))
    setEventTitle('')
    setEventLocation('')
    setEventDescription('')
    setEventAllDay(false)
    setEventRepeat('never')
    setSheet('event')
  }

  function openTaskActions(task: TaskWithList, block?: AgendaBlock, occurrenceId?: string) {
    setActiveTask({ task, block, occurrenceId })
    setSheet('capture')
  }

  function closeSheet() {
    setSheet(null)
    setActiveTask(null)
    setCapture(null)
    pauseSnap(false)
  }

  function removeTaskDueTime() {
    if (!activeTask) return
    const task = activeTask.task
    const draft = {
      title: task.title,
      notes: task.notes ?? '',
      listId: task.list_id,
      categoryId: task.category_id ?? null,
      dueDate: task.due_date,
      dueTime: null,
      focused: task.focused,
    }
    setSheet(null)
    setActiveTask(null)
    void run({ type: 'save', id: task.id, draft, creating: false }, 'Time removed').then((ok) => { if (ok) void loadSelectedDay(selectedDay) })
  }

  function moveTaskToAnytime() {
    if (!activeTask?.block) return
    const block = activeTask.block
    setSheet(null)
    setActiveTask(null)
    void moveScheduledBlockToAnytime(block, selectedDay).then((ok) => { if (ok) void loadSelectedDay(selectedDay) })
  }

  async function saveEvent() {
    const occurrenceRule: RecurrenceRule | null = eventRepeat === 'never' ? null : { frequency: eventRepeat, startDate: eventDateKey }
    const startsAt = eventAllDay ? null : localTimeCandidates(eventDateKey, timeInput(eventStart))[0] ?? null
    let endsAt = eventAllDay ? null : localTimeCandidates(eventDateKey, timeInput(eventEnd))[0] ?? null
    if (!eventAllDay && startsAt !== null && (endsAt === null || endsAt <= startsAt)) endsAt = startsAt + 60 * 60_000
    const draft: HomeEventDraft = {
      title: eventTitle,
      description: eventDescription,
      location: eventLocation,
      date: eventDateKey,
      startsAt,
      endsAt,
      allDay: eventAllDay,
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
      recurrenceRule: occurrenceRule,
    }
    const ok = await createEvent(draft)
    if (ok) {
      setSheet(null)
      await loadSelectedDay(selectedDay)
    }
  }

  async function toggleNotePin(note: PlainNote) {
    if (!notesSource || notesBusy) return
    setNotesBusy(true)
    try {
      await notesSource.setNotePinned(note.id, !note.pinned)
      setRecentNotes((current) => current?.map((item) => item.id === note.id ? { ...item, pinned: !item.pinned } : item) ?? [])
    } catch {
      // Keep the Home preview available if a note metadata write fails.
    } finally {
      setNotesBusy(false)
    }
  }

  function openNote(note: PlainNote) {
    pauseSnap(true)
    router.push({ pathname: '/notes/[id]', params: { id: note.id } } as never)
  }

  function selectDatePicker(value: Date | undefined) {
    if (!value) return
    chooseDay(localDateKey(value))
    setSheet(null)
  }

  const selectedDateValue = dateValue(selectedDay)
  const datePickerValue = sheet === 'event-date' ? dateValue(eventDateKey) : selectedDateValue
  const eventPickerValue = sheet === 'event-start' ? eventStart : eventEnd
  const isPickerSheet = sheet === 'date' || sheet === 'event-date' || sheet === 'event-start' || sheet === 'event-end'

  function datePickerChanged(_: unknown, value?: Date) {
    if (!value) return
    if (sheet === 'date') {
      selectDatePicker(value)
    } else if (sheet === 'event-date') {
      setEventDateKey(localDateKey(value))
      setSheet('event')
    } else if (sheet === 'event-start') {
      setEventStart(value)
      if (value >= eventEnd) setEventEnd(new Date(value.getTime() + 60 * 60_000))
      setSheet('event')
    } else if (sheet === 'event-end') {
      setEventEnd(value)
      setSheet('event')
    }
  }

  function renderTask(task: TaskWithList, divider: boolean, occurrence?: TaskOccurrence) {
    return (
      <TaskRow
        task={task}
        category={selectedSnapshot?.categories.find((item) => item.id === task.category_id)}
        today={selectedDay}
        metadataAppearance="plain"
        showDivider={divider}
        completionDisabled={busy}
        onPress={() => openTask(task)}
        onLongPress={() => openTaskActions(task, undefined, occurrence?.id)}
        onToggleComplete={() => completeTask(task, occurrence?.id)}
        onActions={() => openTaskActions(task, undefined, occurrence?.id)}
      />
    )
  }

  return (
    <View collapsable={false} style={[styles.screen, { backgroundColor: colors.background }]}>
      <Stack.Screen
        options={{
          headerShown: true,
          title: 'Home',
          headerLargeTitleEnabled: false,
          headerShadowVisible: false,
          headerTintColor: colors.accent,
          headerStyle: { backgroundColor: colors.background },
          headerTitleStyle: { color: colors.text },
          ...(Platform.OS === 'android' ? {
            headerLeft: () => <AndroidSearchHeaderButton />,
            headerRight: () => <View style={styles.androidHeaderActions}>
              <Pressable accessibilityRole="button" accessibilityLabel="Choose Home sources" onPress={presentSources} style={styles.headerSourceButton}><AppIcon name={{ ios: 'line.3.horizontal.decrease', android: 'filter_list', web: 'filter_list' }} size={20} color={colors.accent} /></Pressable>
              <AndroidMoreHeaderButton />
              {authState.status === 'unlocked' ? <Pressable accessibilityRole="button" accessibilityLabel="Lock vault" onPress={lockVault} style={styles.headerSourceButton}><AppIcon name={{ ios: 'lock.fill', android: 'lock', web: 'lock' }} size={19} color={colors.secondary} /></Pressable> : null}
            </View>,
          } : {}),
        }}
      />
      <NativeTabToolbar onChooseHomeSources={presentSources} homeSourcesDisabled={status !== 'ready'} />
      <ScrollView
        ref={scrollRef}
        style={styles.scroll}
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        stickyHeaderIndices={[2]}
        scrollEventThrottle={16}
        onLayout={(event) => setViewportHeight(event.nativeEvent.layout.height)}
        onScroll={(event) => { scrollY.current = event.nativeEvent.contentOffset.y }}
        onScrollBeginDrag={() => { if (snapTimer.current) clearTimeout(snapTimer.current) }}
        onScrollEndDrag={(event) => { lastVelocity.current = event.nativeEvent.velocity?.y ?? 0; scheduleSnap() }}
        onMomentumScrollBegin={() => { if (snapTimer.current) clearTimeout(snapTimer.current) }}
        onMomentumScrollEnd={(event) => { scrollY.current = event.nativeEvent.contentOffset.y; snapAfterRelease() }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { void (async () => { await refresh(); if (selectedDay !== today) await loadSelectedDay(selectedDay) })() }} tintColor={colors.accent} />}
        contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 124 }]}
      >
        <View style={styles.contentWidth}>
          <DayNavigation
            day={selectedDay}
            today={today}
            snapshot={selectedSnapshot}
            onPrevious={() => chooseDay(addCalendarDays(selectedDay, -1))}
            onNext={() => chooseDay(addCalendarDays(selectedDay, 1))}
            onToday={() => chooseDay(today)}
            onChooseDate={() => setSheet('date')}
            onSelectDate={chooseDay}
          />
        </View>
        <View style={styles.timelineSection}>
          {dateError ? <View style={styles.loadError}><AppText variant="footnote" tone="secondary">This date could not be loaded.</AppText><AppButton title="Try again" variant="ghost" onPress={() => void loadSelectedDay(selectedDay)} /></View> : null}
          {dateLoading || (status === 'ready' && !selectedSnapshot) ? <View style={styles.loadingTimeline}><ActivityIndicator color={colors.accent} /><AppText variant="caption" tone="secondary">Opening the day…</AppText></View> : null}
          {projection && selectedSnapshot ? (
            <>
              {!projection.timeline.activities.length && !projection.timeline.allDay.length ? (
                <QuietDay title={selectedDay > today ? 'Nothing planned yet' : activeAnytime.length ? 'Your schedule is open' : completedAnytime.length ? 'All caught up' : 'A little room to breathe'} />
              ) : null}
              <TimelineView
                day={selectedDay}
                today={today}
                now={now}
                timeline={projection.timeline}
                onCapture={(slot) => openCapture({ day: selectedDay, slot })}
                onOpenEvent={() => router.navigate({ pathname: '/(tabs)/calendar', params: { date: selectedDay } })}
                onOpenTask={openTask}
                onCompleteTask={completeTask}
                onTaskActions={openTaskActions}
                pauseSnap={pauseSnap}
                busy={busy}
                categories={selectedSnapshot.categories}
              />
              <Pressable accessibilityRole="button" accessibilityLabel={`Anytime, ${activeAnytime.length} tasks`} onPress={() => scrollToRest('anytime')} onPressIn={() => pauseSnap(true)} onPressOut={() => pauseSnap(false)} style={({ pressed }) => [styles.anytimePreview, { borderTopColor: colors.separator }, pressed && { opacity: 0.72 }]}>
                <View style={styles.previewCopy}>
                  <AppText variant="footnote" weight="600">Anytime</AppText>
                  <AppText variant="caption" tone="secondary">{activeAnytime.length ? `${activeAnytime.length} task${activeAnytime.length === 1 ? '' : 's'} without a time` : 'A clear space for the day'}</AppText>
                </View>
                <View style={styles.previewRight}><AppText variant="footnote" weight="600" tone="secondary">{activeAnytime.length}</AppText><AppIcon name={{ ios: 'chevron.down', android: 'expand_more', web: 'expand_more' }} size={18} color={colors.secondary} /></View>
              </Pressable>
            </>
          ) : null}
        </View>
        <DayNavigation
          day={selectedDay}
          today={today}
          snapshot={selectedSnapshot}
          compact
          onPrevious={() => chooseDay(addCalendarDays(selectedDay, -1))}
          onNext={() => chooseDay(addCalendarDays(selectedDay, 1))}
          onToday={() => chooseDay(today)}
          onChooseDate={() => setSheet('date')}
          onSelectDate={chooseDay}
          onLayout={(event) => setSnapAnchor(event.nativeEvent.layout.y)}
        />
        <View style={styles.anytimeSection}>
          <View style={styles.sectionTitleRow}>
            <View style={styles.sectionTitleCopy}>
              <AppText variant="heading" weight="700" accessibilityRole="header">Anytime</AppText>
              <AppText variant="caption" tone="secondary">Due {selectedDay === today ? 'today' : new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }).format(selectedDateValue)}</AppText>
            </View>
            <Pressable accessibilityRole="button" accessibilityLabel="Add an Anytime task" onPress={() => openCapture({ day: selectedDay })} style={styles.addRound}><AppIcon name={{ ios: 'plus', android: 'add', web: 'add' }} size={21} color={colors.accent} /></Pressable>
          </View>
          {dateLoading ? <View style={styles.anytimeLoading}><ActivityIndicator size="small" color={colors.accent} /></View> : null}
          {selectedSnapshot && !dateLoading ? (
            <>
              {overdue.length ? (
                <View style={[styles.overdueSection, { borderTopColor: colors.separator, borderBottomColor: colors.separator }]}>
                  <Pressable accessibilityRole="button" accessibilityState={{ expanded: overdueExpanded }} onPress={() => setOverdueExpanded((value) => !value)} style={styles.collapsibleHeading}>
                    <AppIcon name={{ ios: 'exclamationmark.circle', android: 'error_outline', web: 'error_outline' }} size={17} color={colors.danger} />
                    <AppText variant="footnote" weight="600" style={{ flex: 1 }}>Overdue</AppText>
                    <AppText variant="caption" tone="secondary">{overdue.length}</AppText>
                    <AppIcon name={overdueExpanded ? { ios: 'chevron.up', android: 'expand_less', web: 'expand_less' } : { ios: 'chevron.down', android: 'expand_more', web: 'expand_more' }} size={17} color={colors.secondary} />
                  </Pressable>
                  {overdueExpanded ? <View style={styles.taskRows}>{overdue.map((entry, index) => <View key={`overdue-${entry.task.id}`}>{renderTask(entry.task, index < overdue.length - 1)}</View>)}</View> : null}
                </View>
              ) : null}
              {activeAnytime.length ? (
                <View style={styles.taskRows}>
                  {(anytimeExpanded ? activeAnytime : activeAnytime.slice(0, 5)).map((entry, index, rows) => <View key={`anytime-${entry.task.id}`}>{renderTask(entry.task, index < rows.length - 1, entry.occurrence)}</View>)}
                </View>
              ) : null}
              {activeAnytime.length > 5 ? <Pressable accessibilityRole="button" accessibilityState={{ expanded: anytimeExpanded }} onPress={() => setAnytimeExpanded((value) => !value)} style={styles.expandTasks}><AppText variant="footnote" weight="600" tone="accent">{anytimeExpanded ? 'Show fewer' : `Show all ${activeAnytime.length} tasks`}</AppText><AppIcon name={anytimeExpanded ? { ios: 'chevron.up', android: 'expand_less', web: 'expand_less' } : { ios: 'chevron.down', android: 'expand_more', web: 'expand_more' }} size={16} color={colors.accent} /></Pressable> : null}
              {completedAnytime.length ? (
                <View style={[styles.completedSection, { borderTopColor: colors.separator }]}>
                  <Pressable accessibilityRole="button" accessibilityState={{ expanded: completedExpanded }} onPress={() => setCompletedExpanded((value) => !value)} style={styles.collapsibleHeading}>
                    <AppText variant="caption" tone="secondary" style={{ flex: 1 }}>Completed</AppText><AppText variant="caption" tone="secondary">{completedAnytime.length}</AppText>
                  </Pressable>
                  {completedExpanded ? <View style={styles.taskRows}>{completedAnytime.map((entry, index) => <View key={`completed-${entry.task.id}`}>{renderTask(entry.task, index < completedAnytime.length - 1, entry.occurrence)}</View>)}</View> : null}
                </View>
              ) : null}
            </>
          ) : null}
          {!activeAnytime.length && !overdue.length ? <Pressable accessibilityRole="button" onPress={() => openCapture({ day: selectedDay })} style={styles.emptyAnytimeAdd}><AppIcon name={{ ios: 'plus.circle', android: 'add_circle_outline', web: 'add_circle_outline' }} size={19} color={colors.accent} /><AppText variant="footnote" tone="accent" weight="500">Add a task for Anytime</AppText></Pressable> : null}
        </View>
        <View style={styles.notesSection}>
          <View style={styles.sectionTitleRow}>
            <AppText variant="heading" weight="700" accessibilityRole="header" style={{ flex: 1 }}>Recent Notes</AppText>
            <Pressable accessibilityRole="button" onPress={() => router.push('/(tabs)/notes')} style={styles.seeAllNotes}><AppText variant="footnote" tone="secondary" weight="500">See all</AppText><AppIcon name={{ ios: 'arrow.up.right', android: 'north_east', web: 'north_east' }} size={14} color={colors.secondary} /></Pressable>
          </View>
          {recentNotes?.length ? (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.noteCarousel}>
              {recentNotes.slice(0, 4).map((note) => <View key={note.id} style={styles.noteCard}>
                <NotePaperCard note={note} layout="list" draggable={false} onOpen={() => openNote(note)} onLongPress={() => openNote(note)} onPin={() => void toggleNotePin(note)} onDragStart={noop} onDrop={noopDrop} />
              </View>)}
            </ScrollView>
          ) : recentNotes === null ? (
            <View style={styles.notesLoading}><ActivityIndicator size="small" color={colors.muted} /></View>
          ) : (
            <Pressable accessibilityRole="button" onPress={() => router.push('/(tabs)/notes')} style={[styles.newNotePrompt, { backgroundColor: colors.surface }]}>
              <AppIcon name={{ ios: 'square.and.pencil', android: 'note_add', web: 'note_add' }} size={18} color={colors.accent} />
              <AppText variant="caption" tone="secondary">Start a note</AppText>
            </Pressable>
          )}
        </View>
      </ScrollView>
      <BoundaryFade color={colors.background} bottom={insets.bottom + 78} />

      <SourcesBottomSheet key={sourceSheetKey} isPresented={sourcesPresented} onDismiss={() => setSourcesPresented(false)} />
      {sheet === 'capture' && capture && !activeTask ? (
        <NativeSheet visible onDismiss={closeSheet} snapPoints={['half']}>
          <View style={styles.sheetContent}>
            <AppText variant="title" weight="700">{capture.slot ? 'Use this time' : 'Anytime task'}</AppText>
            <AppText variant="caption" tone="secondary">{capture.slot ? `${formatTime(capture.slot.start, timeFormat)} – ${formatTime(capture.slot.end, timeFormat)}` : fullDate(capture.day, today)}</AppText>
            <View style={[styles.sheetDivider, { backgroundColor: colors.separator }]} />
            <SheetAction title="Create task" icon={{ ios: 'checklist', android: 'checklist', web: 'checklist' }} onPress={openTaskFromCapture} />
            {capture.slot ? <SheetAction title="Create event" icon={{ ios: 'calendar', android: 'event', web: 'event' }} onPress={openEventFromCapture} /> : null}
          </View>
        </NativeSheet>
      ) : null}
      {sheet === 'capture' && activeTask ? (
        <NativeSheet visible onDismiss={closeSheet} snapPoints={['half']}>
          <TaskActionsSheet
            active={activeTask}
            selectedDay={selectedDay}
            today={today}
            onEdit={() => { const task = activeTask.task; closeSheet(); openTask(task) }}
            onComplete={() => { const task = activeTask.task; const occurrenceId = activeTask.occurrenceId ?? activeTask.block?.occurrence_id ?? undefined; closeSheet(); completeTask(task, occurrenceId) }}
            onRemoveTime={removeTaskDueTime}
            onMoveToAnytime={moveTaskToAnytime}
          />
        </NativeSheet>
      ) : null}
      {sheet === 'event' ? (
        <NativeSheet visible onDismiss={closeSheet} snapPoints={['half', 'full']}>
          <View style={styles.sheetContent}>
            <AppText variant="title" weight="700">New event</AppText>
            <TextInput accessibilityLabel="Event title" placeholder="Event title" placeholderTextColor={colors.muted} value={eventTitle} onChangeText={setEventTitle} style={[styles.eventInput, { color: colors.text, borderBottomColor: colors.separator }]} />
            <TextInput accessibilityLabel="Event location" placeholder="Location (optional)" placeholderTextColor={colors.muted} value={eventLocation} onChangeText={setEventLocation} style={[styles.eventInput, { color: colors.text, borderBottomColor: colors.separator }]} />
            <TextInput accessibilityLabel="Event notes" placeholder="Notes (optional)" placeholderTextColor={colors.muted} value={eventDescription} onChangeText={setEventDescription} style={[styles.eventInput, styles.eventNotes, { color: colors.text, borderBottomColor: colors.separator }]} multiline />
            <Pressable accessibilityRole="switch" accessibilityState={{ checked: eventAllDay }} onPress={() => setEventAllDay((value) => !value)} style={styles.eventToggle}>
              <AppText variant="footnote" weight="500" style={{ flex: 1 }}>All day</AppText><AppIcon name={eventAllDay ? { ios: 'checkmark.circle.fill', android: 'check_circle', web: 'check_circle' } : { ios: 'circle', android: 'radio_button_unchecked', web: 'radio_button_unchecked' }} size={20} color={eventAllDay ? colors.accent : colors.secondary} />
            </Pressable>
            <Pressable accessibilityRole="button" onPress={() => setSheet('event-date')} style={[styles.eventField, { borderBottomColor: colors.separator }]}><AppText variant="footnote" weight="500">Date</AppText><AppText variant="footnote" tone="secondary">{new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(dateValue(eventDateKey))} ›</AppText></Pressable>
            {!eventAllDay ? <>
              <Pressable accessibilityRole="button" onPress={() => setSheet('event-start')} style={[styles.eventField, { borderBottomColor: colors.separator }]}><AppText variant="footnote" weight="500">Starts</AppText><AppText variant="footnote" tone="secondary">{formatTime(eventStart, timeFormat)} ›</AppText></Pressable>
              <Pressable accessibilityRole="button" onPress={() => setSheet('event-end')} style={[styles.eventField, { borderBottomColor: colors.separator }]}><AppText variant="footnote" weight="500">Ends</AppText><AppText variant="footnote" tone="secondary">{formatTime(eventEnd, timeFormat)} ›</AppText></Pressable>
            </> : null}
            <View style={styles.repeatControl}>
              <AppText variant="caption" tone="secondary">Repeat</AppText>
              <View style={styles.repeatOptions}>{(['never', 'daily', 'weekly', 'monthly'] as const).map((option) => <Pressable key={option} accessibilityRole="button" accessibilityState={{ selected: eventRepeat === option }} onPress={() => setEventRepeat(option)} style={[styles.repeatOption, eventRepeat === option && { backgroundColor: colors.accentSubtle }]}><AppText variant="caption" weight={eventRepeat === option ? '600' : '400'} tone={eventRepeat === option ? 'accent' : 'secondary'}>{option === 'never' ? 'Never' : option[0].toUpperCase() + option.slice(1)}</AppText></Pressable>)}</View>
            </View>
            <AppButton title={busy ? 'Saving…' : 'Save event'} disabled={busy || !eventTitle.trim()} onPress={() => void saveEvent()} />
          </View>
        </NativeSheet>
      ) : null}
      {isPickerSheet ? (
        <NativeSheet visible onDismiss={() => setSheet(sheet === 'event-date' || sheet === 'event-start' || sheet === 'event-end' ? 'event' : null)} snapPoints={['half']}>
          <View style={styles.pickerContent}>
            <AppText variant="title" weight="700">{sheet === 'date' ? 'Choose a date' : sheet === 'event-date' ? 'Event date' : sheet === 'event-start' ? 'Start time' : 'End time'}</AppText>
            <DateTimePicker
              value={sheet === 'event-start' || sheet === 'event-end' ? eventPickerValue : datePickerValue}
              mode={sheet === 'date' || sheet === 'event-date' ? 'date' : 'time'}
              display={Platform.OS === 'ios' ? 'compact' : 'default'}
              onValueChange={datePickerChanged}
            />
            <AppButton title="Done" variant="ghost" onPress={() => setSheet(sheet === 'event-date' || sheet === 'event-start' || sheet === 'event-end' ? 'event' : null)} />
          </View>
        </NativeSheet>
      ) : null}
      {notice ? <View style={[styles.noticePosition, { bottom: insets.bottom + 88 }]} pointerEvents="box-none"><AppSurface variant="glass" style={styles.notice}><AppText variant="footnote" style={{ flex: 1 }} accessibilityLiveRegion="polite">{notice.text}</AppText>{notice.undo ? <AppButton variant="ghost" title="Undo" disabled={busy} onPress={() => { const undo = notice.undo; dismissNotice(); if (undo) void run(undo, 'Change undone') }} /> : <AppButton variant="ghost" title="OK" accessibilityLabel="Dismiss message" onPress={dismissNotice} />}</AppSurface></View> : null}
      {status !== 'ready' ? <View style={[styles.connection, { backgroundColor: colors.background }]}>
        {status === 'loading' ? <ActivityIndicator size="large" color={colors.accent} /> : <EmptyState title={status === 'error' ? 'Couldn’t load Home' : 'Your day, kept private.'} description={status === 'error' ? 'Check your connection and try again.' : 'Unlock your vault to see your day.'} icon={status === 'error' ? { ios: 'arrow.clockwise', android: 'sync', web: 'sync' } : { ios: 'lock.shield', android: 'lock', web: 'lock' }} action={status === 'error' ? <AppButton title="Try again" onPress={() => void refresh()} /> : mode === 'preview' ? <AppButton title="Leave preview" onPress={endPreview} /> : __DEV__ ? <AppButton title="Explore sample Home" onPress={startPreview} /> : undefined} />}
      </View> : null}
      {__DEV__ && mode === 'preview' ? <View style={styles.previewBadge}><AppText variant="caption" tone="secondary">Sample tasks only · No data is saved</AppText></View> : null}
    </View>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  scroll: { flex: 1 },
  content: { alignItems: 'center', paddingTop: spacing.sm },
  contentWidth: { maxWidth: 680, width: '100%', paddingHorizontal: spacing.lg },
  headerSourceButton: { width: 42, height: 42, alignItems: 'center', justifyContent: 'center', marginRight: spacing.sm },
  androidHeaderActions: { flexDirection: 'row', alignItems: 'center', gap: spacing.xxs },
  dayNavigation: { gap: spacing.md, paddingBottom: spacing.lg },
  dateTitleRow: { minHeight: 66, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.md },
  dateTitle: { flex: 1, gap: spacing.xxs },
  dateControls: { flexDirection: 'row', alignItems: 'center', gap: spacing.xxs },
  dayArrow: { width: 38, height: 38, alignItems: 'center', justifyContent: 'center', borderRadius: radii.pill },
  todayPill: { minHeight: 30, justifyContent: 'center', paddingHorizontal: spacing.md, borderRadius: radii.pill, backgroundColor: '#007AFF14' },
  weekRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.xxs },
  weekArrow: { width: 29, height: 42, alignItems: 'center', justifyContent: 'center' },
  weekDays: { flexDirection: 'row', gap: spacing.xs, paddingVertical: spacing.xxs },
  compactNavigation: { minHeight: 52, width: '100%', maxWidth: 680, paddingHorizontal: spacing.lg, paddingVertical: spacing.xxs, flexDirection: 'row', alignItems: 'center', gap: spacing.xs, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: '#00000012', zIndex: 2 },
  compactDate: { flex: 1, minWidth: 0, minHeight: 44, justifyContent: 'center' },
  timelineSection: { width: '100%', maxWidth: 680, paddingHorizontal: spacing.lg, gap: spacing.sm },
  timelineArea: { gap: spacing.sm },
  summaryRow: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingBottom: spacing.xs },
  summaryCell: { flex: 1, minWidth: 0, gap: spacing.xxs, paddingLeft: spacing.sm, borderLeftWidth: 2, borderLeftColor: '#007AFF55' },
  allDayGroup: { gap: spacing.xs, paddingBottom: spacing.xs },
  allDayRows: { gap: spacing.xs },
  openScheduleLabel: { paddingVertical: spacing.xs },
  timelineTrack: { position: 'relative', gap: 0 },
  timelineRail: { position: 'absolute', left: 69, top: 0, bottom: 0, width: 1 },
  timelineGap: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingVertical: spacing.xxs },
  timelineTimeColumn: { width: 56, alignSelf: 'stretch', alignItems: 'flex-end', justifyContent: 'center', gap: spacing.xxs },
  freeGap: { flex: 1, minHeight: 40, borderWidth: StyleSheet.hairlineWidth, borderStyle: 'dashed', borderRadius: radii.md, paddingHorizontal: spacing.md, paddingVertical: spacing.xs, flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  freeGapCopy: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  timelineEndTime: { position: 'absolute', right: 0, bottom: -5, paddingLeft: spacing.xs, backgroundColor: 'transparent' },
  busyGroup: { justifyContent: 'center', gap: spacing.xs, paddingVertical: spacing.xs },
  overlapLabel: { marginLeft: 70, paddingLeft: spacing.sm },
  timelineActivity: { flexDirection: 'row', alignItems: 'stretch', gap: spacing.sm, minHeight: 68 },
  activityAccent: { width: 3, borderRadius: radii.pill },
  activityBody: { flex: 1, minWidth: 0, justifyContent: 'center' },
  nowScrubber: { position: 'absolute', left: 0, right: 0, height: 32, zIndex: 5, flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  nowLabel: { minWidth: 56, alignItems: 'center', paddingHorizontal: spacing.xs, paddingVertical: spacing.xxs, borderRadius: radii.pill },
  nowLine: { height: 2, flex: 1, borderRadius: radii.pill },
  anytimePreview: { minHeight: 60, flexDirection: 'row', alignItems: 'center', gap: spacing.md, borderTopWidth: StyleSheet.hairlineWidth, marginTop: spacing.md, paddingTop: spacing.md, paddingBottom: spacing.sm },
  previewCopy: { flex: 1, gap: spacing.xxs },
  previewRight: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  anytimeSection: { width: '100%', maxWidth: 680, paddingHorizontal: spacing.lg, paddingTop: spacing.md, paddingBottom: spacing.xl },
  sectionTitleRow: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  sectionTitleCopy: { flex: 1, gap: spacing.xxs },
  addRound: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center', borderRadius: radii.pill, backgroundColor: '#007AFF12' },
  overdueSection: { borderTopWidth: StyleSheet.hairlineWidth, borderBottomWidth: StyleSheet.hairlineWidth, marginTop: spacing.xs, marginBottom: spacing.sm },
  collapsibleHeading: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  taskRows: { paddingBottom: spacing.xs },
  expandTasks: { minHeight: 44, alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: spacing.xs, paddingHorizontal: spacing.sm },
  completedSection: { borderTopWidth: StyleSheet.hairlineWidth, marginTop: spacing.xs, paddingTop: spacing.xs },
  emptyAnytimeAdd: { minHeight: 52, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.xs },
  anytimeLoading: { minHeight: 50, justifyContent: 'center' },
  notesSection: { width: '100%', maxWidth: 680, paddingHorizontal: spacing.lg, paddingTop: spacing.md, gap: spacing.xs },
  seeAllNotes: { minHeight: 42, flexDirection: 'row', alignItems: 'center', gap: spacing.xs, paddingHorizontal: spacing.xs },
  noteCarousel: { gap: spacing.sm, paddingTop: spacing.xs, paddingBottom: spacing.sm },
  noteCard: { width: 270 },
  notesLoading: { minHeight: 70, justifyContent: 'center' },
  newNotePrompt: { minHeight: 48, alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.md, borderRadius: radii.md },
  quietDay: { minHeight: 116, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: spacing.md, paddingVertical: spacing.lg },
  quietArt: { width: 68, height: 68, alignItems: 'center', justifyContent: 'center', borderRadius: radii.pill },
  quietLeaf: { position: 'absolute', right: -1, bottom: 1, width: 27, height: 27, alignItems: 'center', justifyContent: 'center', borderRadius: radii.pill, borderWidth: 2, borderColor: '#FFFFFF' },
  quietTitle: { maxWidth: 205 },
  loadError: { minHeight: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  loadingTimeline: { minHeight: 160, alignItems: 'center', justifyContent: 'center', gap: spacing.sm },
  sheetContent: { gap: spacing.sm, paddingBottom: spacing.sm },
  sheetDivider: { height: StyleSheet.hairlineWidth, marginVertical: spacing.xs },
  sheetAction: { minHeight: 52, flexDirection: 'row', alignItems: 'center', gap: spacing.md, borderBottomWidth: StyleSheet.hairlineWidth },
  pickerContent: { alignItems: 'flex-start', gap: spacing.lg, paddingBottom: spacing.sm },
  eventInput: { width: '100%', minHeight: 44, borderBottomWidth: StyleSheet.hairlineWidth, paddingHorizontal: spacing.xs, fontSize: 16 },
  eventNotes: { minHeight: 58, textAlignVertical: 'top', paddingTop: spacing.sm },
  eventToggle: { minHeight: 42, flexDirection: 'row', alignItems: 'center' },
  eventField: { minHeight: 42, width: '100%', flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderBottomWidth: StyleSheet.hairlineWidth },
  repeatControl: { gap: spacing.xs, paddingVertical: spacing.xs },
  repeatOptions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
  repeatOption: { minHeight: 30, justifyContent: 'center', paddingHorizontal: spacing.md, borderRadius: radii.pill },
  noticePosition: { position: 'absolute', left: spacing.lg, right: spacing.lg, zIndex: 20 },
  notice: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  connection: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center', padding: spacing.xxxl, gap: spacing.lg },
  previewBadge: { position: 'absolute', top: spacing.sm, left: spacing.sm, right: spacing.sm, alignItems: 'center' },
  bottomFade: { position: 'absolute', left: 0, right: 0, height: 32, flexDirection: 'column-reverse' },
})


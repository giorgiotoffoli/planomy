import { useMemo, useState, type ComponentProps } from 'react'
import { I18nManager, LayoutAnimation, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native'
import { interpolateColor } from 'react-native-reanimated'
import * as Haptics from 'expo-haptics'
import type { AgendaBlock, CalendarEventWithList, Category, TaskWithList } from '@planomy/types'
import { formatTime, type TimeFormat } from '@planomy/lib/calendar-preferences'
import { resolveEventColor, resolveInheritedColor } from '@planomy/lib/list-colors'
import { CalendarEventCard } from '@/components/calendar'
import { TaskRow } from '@/components/tasks'
import { AppIcon, AppText } from '@/components/ui/primitives'
import { dayBounds, MINUTE } from '../../../../src/lib/agenda'
import {
  timelineActivityHeight, timelineGapHeight, timelinePosition,
  type TimelineActivity, type TimelineGap, type TimelineSegment,
} from '../../../../src/lib/home-timeline'
import { type projectMobileHomeDay, remainingTimeline, todayCaptureSlot } from './mobile-home-model'
import { hitTargets, listIdentityColors, radii, spacing, useHomeTheme } from './theme'

const spineWidth = 3
const spineGutter = 24

type Box = { top: number; height: number }
type Anchor = { offset: number; color: string }

function activityColor(item: TimelineActivity) {
  if (item.kind === 'event') {
    return resolveEventColor(item.event.color, item.event.category?.color, item.event.list?.color)
  }
  const { task } = item.block
  return resolveInheritedColor(task.category?.color, task.list?.color)
}

function durationLabel(ms: number) {
  const minutes = Math.floor(ms / MINUTE)
  if (minutes < 1) return 'Less than 1 min'
  const hours = Math.floor(minutes / 60)
  const remainder = minutes % 60
  return [hours && `${hours} hr`, remainder && `${remainder} min`].filter(Boolean).join(' ')
}

function segmentKey(segment: TimelineSegment) {
  return segment.kind === 'gap' ? `gap:${segment.start}` : `busy:${segment.activities[0].id}`
}

function spineGradient(anchors: Anchor[], height: number) {
  const first = anchors[0] ?? { offset: height / 2, color: listIdentityColors.teal }
  const last = anchors.at(-1) ?? first
  const fade = spacing.md
  const stops: Anchor[] = [
    { offset: 0, color: first.color + '00' },
    { offset: Math.min(fade, first.offset), color: first.color },
  ]
  // Native gradients interpolate in RGB. Sample the desktop's Oklab curve between card centers.
  anchors.forEach((anchor, index) => {
    const previous = anchors[index - 1]
    if (previous && previous.color !== anchor.color) {
      for (const fraction of [0.25, 0.5, 0.75]) {
        stops.push({
          offset: previous.offset + (anchor.offset - previous.offset) * fraction,
          color: interpolateColor(fraction, [0, 1], [previous.color, anchor.color], 'LAB'),
        })
      }
    }
    stops.push(anchor)
  })
  stops.push({ offset: Math.max(height - fade, last.offset), color: last.color }, { offset: height, color: last.color + '00' })
  return `linear-gradient(to bottom, ${stops.map(({ color, offset }) => `${color} ${(100 * Math.min(height, offset) / height).toFixed(2)}%`).join(', ')})`
}

export function TodayTimeline({
  day, today, now, timeline, timeFormat, reduceMotion, busy, categories,
  onCapture, onOpenEvent, onOpenTask, onCompleteTask, onTaskActions, pauseSnap,
}: {
  day: string
  today: string
  now: number
  timeline: ReturnType<typeof projectMobileHomeDay>['timeline']
  timeFormat: TimeFormat
  reduceMotion: boolean
  busy: boolean
  categories: Category[]
  onCapture: (slot: { start: number; end: number }) => void
  onOpenEvent: (event: CalendarEventWithList) => void
  onOpenTask: (task: TaskWithList) => void
  onCompleteTask: (task: TaskWithList, occurrenceId?: string) => void
  onTaskActions: (task: TaskWithList, block: AgendaBlock) => void
  pauseSnap: (paused: boolean) => void
}) {
  const colors = useHomeTheme()
  const { width, fontScale } = useWindowDimensions()
  const [showEarlier, setShowEarlier] = useState(false)
  const [layouts, setLayouts] = useState<Record<string, Box>>({})
  const [trackHeight, setTrackHeight] = useState(0)
  const isToday = day === today
  const remaining = useMemo(() => isToday ? remainingTimeline(timeline.segments, now) : timeline.segments, [isToday, timeline.segments, now])
  const segments = showEarlier ? timeline.segments : remaining
  const hasEarlier = isToday && (remaining.length !== timeline.segments.length ||
    remaining.some((segment, index) => segment !== timeline.segments[index]))
  const { start, end } = dayBounds(day)
  const timeWidth = Math.min(width * 0.28, (timeFormat === '12h' ? 66 : 42) * Math.max(1, fontScale))
  const contentInset = timeWidth + spineGutter
  const spineCenter = timeWidth + spineGutter / 2
  // Lift the base slightly off the page so low-chroma tints still read against pure black.
  const cardBase = interpolateColor(0.55, [0, 1], [colors.background, colors.surface], 'LAB')
  const currentSegment = isToday ? segments.find((segment) => segment.start <= now && now < segment.end) : undefined
  const currentBox = currentSegment && layouts[segmentKey(currentSegment)]
  const marker = currentSegment && currentBox ? timelinePosition(now, [currentSegment], [currentBox]) : undefined
  const currentItems = isToday ? timeline.activities.filter((item) => item.start <= now && now < item.end) : []
  const next = isToday ? timeline.activities.find((item) => item.start > now) : undefined
  const title = (item: TimelineActivity) => item.kind === 'event' ? item.event.title : item.block.task.title

  const gradient = useMemo(() => {
    if (!trackHeight) return undefined
    const anchors = segments.flatMap((segment) => {
      const box = layouts[segmentKey(segment)]
      if (!box || segment.kind !== 'busy') return []
      return segment.activities.flatMap((item) => {
        const row = layouts[item.id]
        const color = activityColor(item)
        return color && row ? [{ offset: box.top + row.top + row.height / 2, color: listIdentityColors[color] }] : []
      })
    }).sort((left, right) => left.offset - right.offset)
    return spineGradient(anchors, trackHeight)
  }, [layouts, segments, trackHeight])

  function measure(key: string): NonNullable<ComponentProps<typeof View>['onLayout']> {
    return ({ nativeEvent: { layout: { y, height } } }) => {
      setLayouts((previous) => previous[key]?.top === y && previous[key]?.height === height
        ? previous
        : { ...previous, [key]: { top: y, height } })
    }
  }

  function slotForGap(gap: TimelineGap) {
    return todayCaptureSlot(gap, day, isToday ? now : null)
  }

  function openGap(gap: TimelineGap) {
    const slot = slotForGap(gap)
    if (!slot) return
    void Haptics.selectionAsync().catch(() => {})
    onCapture(slot)
  }

  function activateNow() {
    const active = currentItems[0]
    if (active?.kind === 'event') onOpenEvent(active.event)
    else if (active?.kind === 'task') onOpenTask(active.block.task)
    else if (currentSegment?.kind === 'gap') openGap(currentSegment)
  }

  function surface(color: string, current = false, task = false) {
    return {
      backgroundColor: interpolateColor(current ? 0.22 : task ? 0.09 : 0.13, [0, 1], [cardBase, color], 'LAB'),
      borderColor: interpolateColor(current ? 0.65 : 0.33, [0, 1], [colors.separator, color], 'LAB'),
      borderStartColor: color,
    }
  }

  return (
    <View style={styles.timeline}>
      {isToday ? (
        <View style={styles.summary}>
          <View style={styles.summaryCell}>
            <AppText variant="caption" tone="secondary">Now · {formatTime(now, timeFormat)}</AppText>
            <AppText variant="footnote" weight="600" numberOfLines={2}>{currentItems.length ? currentItems.map(title).join(' · ') : 'Free time'}</AppText>
          </View>
          {next ? (
            <View style={styles.summaryCell}>
              <AppText variant="caption" tone="secondary">Next · {formatTime(next.start, timeFormat)}</AppText>
              <AppText variant="footnote" weight="600" numberOfLines={2}>{title(next)}</AppText>
            </View>
          ) : null}
        </View>
      ) : null}

      {timeline.allDay.length ? (
        <View style={styles.allDay}>
          <AppText variant="caption" tone="secondary">All day</AppText>
          {timeline.allDay.map((event) => {
            const color = resolveEventColor(event.color, event.category?.color, event.list?.color)
            return (
              <View key={event.id} style={[styles.card, surface(color ? listIdentityColors[color] : colors.secondary)]}>
                <CalendarEventCard event={event} timelineDetail={event.list?.title ?? ''} onPress={() => onOpenEvent(event)} />
              </View>
            )
          })}
        </View>
      ) : null}

      {hasEarlier ? (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: showEarlier }}
          onPress={() => {
            pauseSnap(true)
            if (!reduceMotion) LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut)
            setShowEarlier(!showEarlier)
            pauseSnap(false)
          }}
          style={styles.earlier}
        >
          <AppIcon name={showEarlier ? { ios: 'chevron.up', android: 'expand_less', web: 'expand_less' } : { ios: 'chevron.down', android: 'expand_more', web: 'expand_more' }} size={14} color={colors.secondary} />
          <AppText variant="footnote" tone="secondary">{showEarlier ? 'Hide earlier today' : 'Show earlier today'}</AppText>
        </Pressable>
      ) : null}

      <View onLayout={({ nativeEvent }) => setTrackHeight(nativeEvent.layout.height)} style={styles.track}>
        <View pointerEvents="none" style={[styles.spine, {
          start: spineCenter - spineWidth / 2,
          experimental_backgroundImage: gradient,
          backgroundColor: gradient ? undefined : listIdentityColors.teal,
        }]} />
        {segments.map((segment) => {
          const key = segmentKey(segment)
          if (segment.kind === 'gap') {
            const current = segment === currentSegment
            const available = segment.end - (current ? now : segment.start)
            const slot = slotForGap(segment)
            const overnight = segment.start === start || segment.end === end
            const scalableHeight = hitTargets.minimum + timelineGapHeight(available) - 20
            const height = Math.min(overnight ? 50 : 64, scalableHeight)
            const label = durationLabel(available) + (current ? ' free remaining' : ' free')
            return (
              <View key={key} onLayout={measure(key)} style={{ paddingStart: contentInset }}>
                {slot ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`${label}. Add a task or event at ${formatTime(slot.start, timeFormat)}`}
                    onPress={() => openGap(segment)}
                    onPressIn={() => pauseSnap(true)}
                    onPressOut={() => pauseSnap(false)}
                    style={({ pressed }) => [styles.gap, { minHeight: height }, pressed && styles.pressed]}
                  >
                    <AppText variant="caption" tone="secondary" style={styles.gapLabel}>{label}</AppText>
                    <AppIcon name={{ ios: 'plus', android: 'add', web: 'add' }} size={15} color={colors.secondary} />
                  </Pressable>
                ) : (
                  <View style={[styles.gap, { minHeight: 22 }]}>
                    <AppText variant="caption" tone="secondary">{label}</AppText>
                  </View>
                )}
              </View>
            )
          }

          return (
            <View key={key} onLayout={measure(key)} style={styles.busyGroup}>
              {segment.activities.length > 1 ? (
                <AppText variant="caption" tone="secondary" style={{ marginStart: contentInset + spacing.sm }}>
                  {segment.activities.length} overlapping
                </AppText>
              ) : null}
              {segment.activities.map((item) => {
                const duration = item.end - item.start
                const colorId = activityColor(item)
                const color = colorId ? listIdentityColors[colorId] : colors.secondary
                const current = isToday && item.start <= now && now < item.end
                const past = isToday && item.end <= now
                const timeLabel = formatTime(item.start, timeFormat) + (duration ? ` – ${formatTime(item.end, timeFormat)}` : '')
                const eventDetail = item.kind === 'event' && duration >= 45 * MINUTE
                  ? [item.event.location, item.event.list?.title, durationLabel(duration)].filter(Boolean).join(' · ')
                  : ''
                return (
                  <View key={item.id} onLayout={measure(item.id)} style={styles.activity}>
                    <View accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={[styles.timeColumn, { width: timeWidth, marginEnd: spineGutter }]}>
                      <AppText variant="caption" weight="600" style={styles.stamp}>{formatTime(item.start, timeFormat)}</AppText>
                      {duration > 0 ? <AppText variant="caption" tone="secondary" style={styles.stamp}>{formatTime(item.end, timeFormat)}</AppText> : null}
                    </View>
                    <View style={[
                      styles.card, styles.activityCard, surface(color, current, item.kind === 'task'),
                      { minHeight: Math.max(hitTargets.minimum, Math.min(108, timelineActivityHeight(duration))) },
                      past && styles.past,
                    ]}>
                      {item.kind === 'event' ? (
                        <CalendarEventCard event={item.event} timeLabel={timeLabel} timelineDetail={eventDetail} onPress={() => onOpenEvent(item.event)} />
                      ) : (
                        <TaskRow
                          task={item.block.task}
                          category={categories.find((category) => category.id === item.block.task.category_id)}
                          today={day}
                          metadataAppearance="plain"
                          showDivider={false}
                          showDeadline={false}
                          showList={duration >= 45 * MINUTE}
                          completionDisabled={busy}
                          accessibilityDetail={`Scheduled, ${timeLabel}`}
                          onPress={() => onOpenTask(item.block.task)}
                          onLongPress={() => onTaskActions(item.block.task, item.block)}
                          onToggleComplete={() => onCompleteTask(item.block.task, item.block.occurrence_id ?? undefined)}
                          onActions={() => onTaskActions(item.block.task, item.block)}
                        />
                      )}
                    </View>
                  </View>
                )
              })}
            </View>
          )
        })}

        {marker !== undefined && trackHeight > 0 ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Current time ${formatTime(now, timeFormat)}`}
            accessibilityHint={currentItems.length ? 'Opens the current item' : 'Opens scheduling for the current free interval'}
            hitSlop={{ [I18nManager.isRTL ? 'right' : 'left']: hitTargets.minimum - spineGutter }}
            disabled={!currentItems.length && (currentSegment?.kind !== 'gap' || !slotForGap(currentSegment))}
            onPress={activateNow}
            onPressIn={() => pauseSnap(true)}
            onPressOut={() => pauseSnap(false)}
            style={[styles.markerTarget, {
              start: spineCenter - spineGutter / 2,
              top: marker - hitTargets.minimum / 2,
            }]}
          >
            <View style={[styles.markerOutline, { borderColor: colors.separator, backgroundColor: colors.background }]}>
              <View style={[styles.markerDot, { backgroundColor: colors.text }]} />
            </View>
          </Pressable>
        ) : null}
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  timeline: { gap: spacing.xs },
  summary: { flexDirection: 'row', gap: spacing.md, paddingVertical: spacing.xs },
  summaryCell: { flex: 1, minWidth: 0, gap: spacing.xxs },
  allDay: { gap: spacing.xs, paddingVertical: spacing.xs },
  earlier: { alignSelf: 'flex-start', minHeight: hitTargets.minimum, flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  track: { position: 'relative', paddingVertical: spacing.xs },
  spine: { position: 'absolute', top: 0, bottom: 0, width: spineWidth, borderRadius: radii.pill, opacity: 0.8 },
  busyGroup: { gap: spacing.xs, paddingVertical: spacing.xxs },
  activity: { flexDirection: 'row', alignItems: 'stretch' },
  timeColumn: { alignItems: 'flex-end', justifyContent: 'center', minWidth: 0 },
  stamp: { textAlign: 'right', fontVariant: ['tabular-nums'] },
  card: { minHeight: hitTargets.minimum, minWidth: 0, justifyContent: 'center', borderWidth: StyleSheet.hairlineWidth, borderStartWidth: spineWidth, borderRadius: radii.sm },
  activityCard: { flex: 1 },
  past: { opacity: 0.8 },
  gap: { alignSelf: 'flex-start', maxWidth: '100%', flexDirection: 'row', alignItems: 'center', paddingHorizontal: spacing.sm, gap: spacing.xs },
  gapLabel: { flexShrink: 1 },
  pressed: { opacity: 0.65 },
  markerTarget: { position: 'absolute', width: spineGutter, height: hitTargets.minimum, alignItems: 'center', justifyContent: 'center' },
  markerOutline: { width: 19, height: 19, borderRadius: radii.pill, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  markerDot: { width: 11, height: 11, borderRadius: radii.pill },
})

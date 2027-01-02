'use client'

import {
  DndContext, DragOverlay, KeyboardSensor, MeasuringStrategy, MouseSensor, TouchSensor, closestCenter, pointerWithin,
  useSensor, useSensors, type DragEndEvent,
} from '@dnd-kit/core'
import { CalendarClock, ChevronDown, Inbox, Plus } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { removeTimeBlock, restoreTimeBlock, saveTimeBlock, skipTimeBlock } from '@/components/agenda/actions'
import { notifyPlanTimeChanged } from '@/components/agenda/mutations'
import { clientMutationQueue } from '@/lib/client-mutation-queue'
import { useE2EE } from '@/components/e2ee/e2ee-provider'
import { createEvent, updateEvent, updateEventOccurrenceWithScope, updateEventTiming } from '@/components/events/actions'
import { notifyEventsChanged } from '@/components/events/mutations'
import EventDialog from '@/components/events/event-dialog'
import { createBlankNote } from '@/components/notes/note-creation'
import { useReminders } from '@/components/reminders/reminders-provider'
import { TimelineReminderPin, TimelineReminderStrip } from '@/components/reminders/timeline-reminders'
import { placeDayReminders } from '@/lib/reminders'
import { useCalendarPreferences } from '@/components/settings/calendar-preferences-provider'
import { changeTaskCategory as changeTaskCategoryAction, createTask, deleteTask as deleteTaskAction, renameTask as renameTaskAction, updateTaskCompleted, updateTaskDueDate as updateTaskDueDateAction, updateTaskNotes as updateTaskNotesAction } from '@/components/tasks/actions'
import { notifyTasksChanged } from '@/components/tasks/mutations'
import { updateTaskOccurrenceCompleted } from '@/components/tasks/recurrence-actions'
import { TaskEditDialog } from '@/components/tasks/task-item/task-edit/task-edit-dialog'
import type { TaskOccurrenceContext } from '@/components/tasks/task-form/task-occurrence-context'
import { TaskItem } from '@/components/tasks/task-item/task-item'
import { removeTaskFromDay, selectTaskForDay } from '@/components/today/actions'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { Skeleton } from '@/components/ui/skeleton'
import { formatTime } from '@/lib/calendar-preferences'
import { encryptString } from '@/lib/crypto/e2ee'
import { dayBounds, MINUTE, SLOT_MINUTES } from '@/lib/agenda'
import { projectHomeTasks, projectHomeTimeline, timelineDropAction, timelinePointerOffset, TIMELINE_DRAG_THRESHOLD, type DayTask } from '@/lib/home-timeline'
import type { ItemColorSource, ListColor } from '@/lib/list-colors'
import { chooseAutomaticListColor } from '@/lib/list-colors'
import { timelineInstantAtPosition, timelineMoveRange, type TimelineActivity } from '@/lib/home-timeline'
import { localDateKey } from '@/lib/today'
import type { AgendaBlock, CalendarEventWithList, TaskWithList } from '@/types'
import { AnytimeDropTarget, DailyTimeline, measureTimelineSegments, TimelineAllDay, timelineDragPoint, UnscheduledDropTarget } from './daily-timeline'
import { QuickCapture, type CaptureContext } from './quick-capture'
import { RecentNotes } from './recent-notes'
import { TimelineDateNavigation } from './timeline-date-navigation'
import { useHomeTimeline } from './use-home-timeline'
import styles from './home-timeline.module.css'

type TaskEdit = { entry: DayTask; block?: AgendaBlock; schedule?: boolean }
type EventEdit = { event: CalendarEventWithList; draftTitle?: string } | { title: string; start: number; end?: number }

let desktopSelectedDay: string | null = null

function isDesktopToday() {
  return typeof window !== 'undefined' && window.matchMedia('(min-width: 48rem)').matches
}

function pointerWithinViewport(pointer: { x: number; y: number } | null, viewport: Element | null | undefined) {
  if (!pointer || !viewport) return true
  const box = viewport.getBoundingClientRect()
  return pointer.x >= box.left && pointer.x <= box.right && pointer.y >= box.top && pointer.y <= box.bottom
}

function occurrenceContext({ entry, block }: TaskEdit): TaskOccurrenceContext | undefined {
  if (!entry.occurrence) return undefined
  return {
    occurrenceId: entry.occurrence.id,
    occurrenceDate: entry.occurrence.occurrence_date,
    sessionId: block?.id,
    sessionIndex: block?.session_index,
    startsAt: block?.starts_at,
    endsAt: block?.ends_at,
  }
}

function showUndo(label: string, undo: () => Promise<void>) {
  toast.success(label, {
    action: { label: 'Undo', onClick: () => void undo().catch(() => toast.error('The change could not be undone.')) },
  })
}

export default function HomePlanner() {
  const { masterKey } = useE2EE()
  const { preferences } = useCalendarPreferences()
  const router = useRouter()
  const [{ clock, timeZone }, setClock] = useState(() => ({
    clock: Date.now(),
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  }))
  const [selectedDay, setSelectedDay] = useState(() => isDesktopToday() ? desktopSelectedDay : null)
  const [positionRequest, setPositionRequest] = useState(0)
  const [expandedAnytimeDay, setExpandedAnytimeDay] = useState<string | null>(null)
  const today = localDateKey(new Date(clock))
  const day = selectedDay ?? today
  const viewingToday = day === today
  const { data, error, refresh } = useHomeTimeline(day, timeZone)
  const { reminders } = useReminders()
  const [openTaskSections, setOpenTaskSections] = useState<Record<string, boolean>>({})
  const [capture, setCapture] = useState<CaptureContext | null>(null)
  const [editingTask, setEditingTask] = useState<TaskEdit | null>(null)
  const [editingEvent, setEditingEvent] = useState<EventEdit | null>(null)
  const [renamingTimelineItem, setRenamingTimelineItem] = useState<TimelineActivity | null>(null)
  const [dragTitle, setDragTitle] = useState<string | null>(null)
  const timelineTrackRef = useRef<HTMLDivElement>(null)
  const dragPointer = useRef<{ x: number; y: number } | null>(null)
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set())
  const overlayOpen = Boolean(capture || editingTask || editingEvent)
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: TIMELINE_DRAG_THRESHOLD } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 220, tolerance: 6 } }),
    useSensor(KeyboardSensor),
  )

  useEffect(() => {
    const desktop = window.matchMedia('(min-width: 48rem)')
    const tick = () => setClock({
      clock: Date.now(),
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    })
    let timer: number | undefined
    function startClock() {
      window.clearInterval(timer)
      tick()
      timer = window.setInterval(tick, desktop.matches ? 1_000 : 15_000)
    }
    startClock()
    desktop.addEventListener('change', startClock)
    document.addEventListener('visibilitychange', tick)
    window.addEventListener('focus', tick)
    return () => {
      window.clearInterval(timer)
      desktop.removeEventListener('change', startClock)
      document.removeEventListener('visibilitychange', tick)
      window.removeEventListener('focus', tick)
    }
  }, [])

  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      if (!overlayOpen && !event.defaultPrevented && event.altKey && event.shiftKey && !event.ctrlKey && !event.metaKey && event.code === 'KeyN') {
        event.preventDefault()
        setCapture({})
      }
    }
    window.addEventListener('keydown', shortcut)
    return () => window.removeEventListener('keydown', shortcut)
  }, [overlayOpen])

  const timeline = useMemo(() => data ? projectHomeTimeline(day, data.events, data.blocks) : null, [data, day])
  const sections = useMemo(() => data && timeline
    ? projectHomeTasks(day, data.planning, data.occurrences, timeline.activities, new Date(clock))
    : null, [clock, data, day, timeline])

  function enqueueOptimistic(key: string, rollback: () => void, persist: () => Promise<void>, message: string, fields?: readonly string[]) {
    const taskId = key.startsWith('task:') ? key.slice('task:'.length) : null
    if (taskId) setBusy(current => new Set(current).add(taskId))
    return clientMutationQueue.enqueue(key, {
      rollback,
      persist,
      onFailure: cause => toast.error(cause instanceof Error ? cause.message : message),
      fields,
    }).finally(() => {
      if (taskId && clientMutationQueue.pending(key) === 0) {
        setBusy(current => {
          if (!current.has(taskId)) return current
          const next = new Set(current)
          next.delete(taskId)
          return next
        })
      }
    })
  }

  function patchTask(task: TaskWithList, patch: Partial<TaskWithList>, persist: () => Promise<unknown>, occurrenceId?: string) {
    const previous = Object.fromEntries(Object.keys(patch).map(key => [key, task[key as keyof TaskWithList]])) as Partial<TaskWithList>
    const optimistic = { taskId: task.id, patch, ...(occurrenceId ? { occurrenceId } : {}) }
    notifyTasksChanged({
      taskId: task.id,
      operation: 'upsert',
      task: { ...task, ...patch },
      ...(occurrenceId ? { occurrenceId } : {}),
      phase: 'optimistic',
    })
    enqueueOptimistic(`task:${task.id}`,
      () => notifyTasksChanged({ ...optimistic, patch: previous, phase: 'rollback' }),
      async () => {
        await persist()
        notifyTasksChanged({ ...optimistic, phase: 'committed' })
      },
      'Task changes could not be saved.',
      Object.keys(patch),
    )
  }

  function saveBlockRange(block: AgendaBlock, startsAt: string, endsAt: string | null, label: string, minimumDurationMinutes = SLOT_MINUTES) {
    const next = { ...block, starts_at: startsAt, ends_at: endsAt, status: 'scheduled' as const }
    const change = { action: 'upsert' as const, taskId: block.task_id, block: next }
    notifyPlanTimeChanged('home', { ...change, phase: 'optimistic' })
    return enqueueOptimistic(`task:${block.task_id}`,
      () => notifyPlanTimeChanged('home', { action: 'upsert', taskId: block.task_id, block, phase: 'rollback' }),
      async () => {
        const saved = await saveTimeBlock(block.task_id, startsAt, endsAt, block.id, block.occurrence_id, true, minimumDurationMinutes)
        const committed = { ...next, status: saved.status }
        notifyPlanTimeChanged('home', { action: 'upsert', taskId: block.task_id, block: committed, phase: 'committed' })
        showUndo(label, () => saveBlockRange(committed, block.starts_at, block.ends_at, label, minimumDurationMinutes))
      },
      'Scheduled time could not be saved.',
      ['planTime'],
    )
  }

  function saveEventRange(event: CalendarEventWithList, startsAt: string, endsAt: string | null, label: string) {
    if (!event.starts_at) return Promise.resolve()
    const eventId = event.source_event_id ?? event.id
    const original = { starts_at: event.starts_at, ends_at: event.ends_at }
    const patch = { starts_at: startsAt, ends_at: endsAt }
    const change = {
      eventId: event.id,
      sourceEventId: eventId,
      occurrenceKey: event.occurrence_key ?? null,
      scope: 'this' as const,
      patch,
    }
    notifyEventsChanged({ ...change, phase: 'optimistic' })
    return enqueueOptimistic(`event:${eventId}`,
      () => notifyEventsChanged({ ...change, patch: original, phase: 'rollback' }),
      async () => {
        await updateEventTiming(eventId, event.occurrence_key ?? null, { allDay: false, startsAt, endsAt }, 'this')
        notifyEventsChanged({ ...change, phase: 'committed' })
        showUndo(label, () => saveEventRange({ ...event, ...patch }, original.starts_at, original.ends_at, label))
      },
      'Event time could not be saved.',
      ['starts_at', 'ends_at'],
    )
  }

  function complete(entry: DayTask, completed: boolean) {
    const { task, occurrence } = entry
    const previous = occurrence?.completed ?? task.completed
    if (occurrence) {
      notifyTasksChanged({ taskId: task.id, occurrenceId: occurrence.id, patch: { completed }, phase: 'optimistic' })
      enqueueOptimistic(`task:${task.id}`,
        () => notifyTasksChanged({ taskId: task.id, occurrenceId: occurrence.id, patch: { completed: previous }, phase: 'rollback' }),
        async () => {
          await updateTaskOccurrenceCompleted(occurrence.id, completed)
          notifyTasksChanged({ taskId: task.id, occurrenceId: occurrence.id, patch: { completed }, phase: 'committed' })
          notifyTasksChanged()
        }, 'Task completion could not be saved.', [`occurrence:${occurrence.id}:completed`])
    } else patchTask(task, { completed, ...(completed ? { focused: false } : {}) }, async () => {
      const result = await updateTaskCompleted(task.id, completed, day)
      if (result.recurring) notifyTasksChanged()
    })
  }

  function assignDay(task: TaskWithList) {
    const change = { taskId: task.id, day, selected: true }
    notifyTasksChanged({ ...change, phase: 'optimistic' })
    enqueueOptimistic(`task:${task.id}`,
      () => notifyTasksChanged({ ...change, selected: false, phase: 'rollback' }),
      async () => {
        const added = await selectTaskForDay(task.id, day)
        notifyTasksChanged({ ...change, phase: 'committed' })
        if (added) showUndo('Added to Anytime', async () => {
          const undo = { taskId: task.id, day, selected: false }
          notifyTasksChanged({ ...undo, phase: 'optimistic' })
          enqueueOptimistic(`task:${task.id}`,
            () => notifyTasksChanged({ ...change, phase: 'rollback' }),
            async () => { await removeTaskFromDay(task.id, day); notifyTasksChanged({ ...undo, phase: 'committed' }) },
            'Task could not be removed from Today.', [`selected:${day}`])
        })
      }, 'Task could not be added to Today.', [`selected:${day}`])
  }

  function moveToAnytime(block: AgendaBlock) {
    const blockId = block.id
    if (!blockId) return
    const addDay = !block.occurrence
    notifyPlanTimeChanged('home', { action: 'remove', taskId: block.task_id, blockId, phase: 'optimistic' })
    if (addDay) notifyTasksChanged({ taskId: block.task_id, day, selected: true, phase: 'optimistic' })
    enqueueOptimistic(`task:${block.task_id}`,
      () => {
        notifyPlanTimeChanged('home', { action: 'upsert', taskId: block.task_id, block, phase: 'rollback' })
        if (addDay) notifyTasksChanged({ taskId: block.task_id, day, selected: false, phase: 'rollback' })
      },
      async () => {
        try {
          if (addDay) await selectTaskForDay(block.task_id, day)
          if (block.occurrence) await skipTimeBlock(blockId)
          else await removeTimeBlock(blockId)
        } catch (failure) {
          if (addDay) await removeTaskFromDay(block.task_id, day).catch(() => {})
          throw failure
        }
        notifyPlanTimeChanged('home', { action: 'remove', taskId: block.task_id, blockId, phase: 'committed' })
        if (addDay) notifyTasksChanged({ taskId: block.task_id, day, selected: true, phase: 'committed' })
      const stillScheduled = timeline?.activities.some(activity => activity.kind === 'task'
        && activity.block.task_id === block.task_id && activity.block.id !== blockId)
      const occurrenceOnAnotherDay = block.occurrence && block.occurrence.occurrence_date !== day
      showUndo(stillScheduled || occurrenceOnAnotherDay ? 'Time block removed' : 'Moved to Anytime', async () => {
        notifyPlanTimeChanged('home', { action: 'upsert', taskId: block.task_id, block, phase: 'optimistic' })
        if (addDay) notifyTasksChanged({ taskId: block.task_id, day, selected: false, phase: 'optimistic' })
        enqueueOptimistic(`task:${block.task_id}`,
          () => {
            notifyPlanTimeChanged('home', { action: 'remove', taskId: block.task_id, blockId, phase: 'rollback' })
            if (addDay) notifyTasksChanged({ taskId: block.task_id, day, selected: true, phase: 'rollback' })
          },
          async () => {
            if (block.occurrence) await restoreTimeBlock(blockId)
            else await saveTimeBlock(block.task_id, block.starts_at, block.ends_at, undefined, undefined, true, SLOT_MINUTES, blockId)
            if (addDay) await removeTaskFromDay(block.task_id, day)
            notifyPlanTimeChanged('home', { action: 'upsert', taskId: block.task_id, block, phase: 'committed' })
            if (addDay) notifyTasksChanged({ taskId: block.task_id, day, selected: false, phase: 'committed' })
          }, 'The move could not be undone.', ['planTime', ...(addDay ? [`selected:${day}`] : [])])
      })
      }, 'Task could not be moved to Anytime.', ['planTime', ...(addDay ? [`selected:${day}`] : [])])
  }

  function moveTaskToUnscheduled(task: TaskWithList, block?: AgendaBlock) {
    if (task.recurrence_rule || block?.occurrence) {
      toast.error('Recurring tasks need an occurrence specific change.')
      return
    }
    const selected = data?.planning.find(entry => entry.task.id === task.id)?.days.includes(day) ?? false
    const dueDate = task.due_date ?? null
    const dueTime = task.due_time ?? null
    if (!block?.id && !selected && !dueDate) return
    const blockId = block?.id
    const clearDate = { taskId: task.id, patch: { due_date: null, due_time: null } }
    if (block?.id) notifyPlanTimeChanged('home', { action: 'remove', taskId: task.id, blockId, phase: 'optimistic' })
    if (dueDate) notifyTasksChanged({ ...clearDate, phase: 'optimistic' })
    if (selected) notifyTasksChanged({ taskId: task.id, day, selected: false, phase: 'optimistic' })
    enqueueOptimistic(`task:${task.id}`,
      () => {
        if (block) notifyPlanTimeChanged('home', { action: 'upsert', taskId: task.id, block, phase: 'rollback' })
        if (dueDate) notifyTasksChanged({ taskId: task.id, patch: { due_date: dueDate, due_time: dueTime }, phase: 'rollback' })
        if (selected) notifyTasksChanged({ taskId: task.id, day, selected: true, phase: 'rollback' })
      },
      async () => {
        try {
          if (block?.id) await removeTimeBlock(block.id)
          if (dueDate) await updateTaskDueDateAction(task.id, '', null)
          if (selected) await removeTaskFromDay(task.id, day)
        } catch (cause) {
          if (dueDate) await updateTaskDueDateAction(task.id, dueDate, dueTime).catch(() => {})
          if (selected) await selectTaskForDay(task.id, day).catch(() => {})
          if (block?.id) await saveTimeBlock(task.id, block.starts_at, block.ends_at, undefined, null, true, SLOT_MINUTES, block.id).catch(() => {})
          throw cause
        }
        if (block?.id) notifyPlanTimeChanged('home', { action: 'remove', taskId: task.id, blockId, phase: 'committed' })
        if (dueDate) notifyTasksChanged({ ...clearDate, phase: 'committed' })
        if (selected) notifyTasksChanged({ taskId: task.id, day, selected: false, phase: 'committed' })
        showUndo('Moved to Unscheduled', async () => {
          if (block) notifyPlanTimeChanged('home', { action: 'upsert', taskId: task.id, block, phase: 'optimistic' })
          if (dueDate) notifyTasksChanged({ taskId: task.id, patch: { due_date: dueDate, due_time: dueTime }, phase: 'optimistic' })
          if (selected) notifyTasksChanged({ taskId: task.id, day, selected: true, phase: 'optimistic' })
          enqueueOptimistic(`task:${task.id}`,
            () => {
              if (block) notifyPlanTimeChanged('home', { action: 'remove', taskId: task.id, blockId, phase: 'rollback' })
              if (dueDate) notifyTasksChanged({ ...clearDate, phase: 'rollback' })
              if (selected) notifyTasksChanged({ taskId: task.id, day, selected: false, phase: 'rollback' })
            },
            async () => {
              if (dueDate) await updateTaskDueDateAction(task.id, dueDate, dueTime)
              if (selected) await selectTaskForDay(task.id, day)
              if (block) await saveTimeBlock(task.id, block.starts_at, block.ends_at, undefined, block.occurrence_id, true, SLOT_MINUTES, block.id)
              if (block) notifyPlanTimeChanged('home', { action: 'upsert', taskId: task.id, block, phase: 'committed' })
              if (dueDate) notifyTasksChanged({ taskId: task.id, patch: { due_date: dueDate, due_time: dueTime }, phase: 'committed' })
              if (selected) notifyTasksChanged({ taskId: task.id, day, selected: true, phase: 'committed' })
            }, 'The move could not be undone.', [
              ...(block ? ['planTime'] : []),
              ...(dueDate ? ['due_date', 'due_time'] : []),
              ...(selected ? [`selected:${day}`] : []),
            ])
        })
      }, 'Task could not be moved to Unscheduled.', [
        ...(block?.id ? ['planTime'] : []),
        ...(dueDate ? ['due_date', 'due_time'] : []),
        ...(selected ? [`selected:${day}`] : []),
      ])
  }

  function finishDrag({ active, over, activatorEvent }: DragEndEvent) {
    setDragTitle(null)
    const point = timelineDragPoint(active, activatorEvent, dragPointer.current?.y)
    dragPointer.current = null
    if (!over) return
    const source = active.data.current
    const target = over.data.current
    const action = timelineDropAction(source?.kind, target?.kind)
    if (action === 'move-to-anytime' && source?.kind === 'timeline-session') {
      moveToAnytime(source.block as AgendaBlock)
      return
    }
    if (action === 'move-to-unscheduled') {
      if (source?.kind === 'timeline-session') {
        const block = source.block as AgendaBlock
        moveTaskToUnscheduled(block.task, block)
      } else if (source?.kind === 'task') {
        moveTaskToUnscheduled(source.task as TaskWithList)
      }
      return
    }
    if (action !== 'schedule' || !timeline) return

    const track = timelineTrackRef.current
    if (!track || !point) return
    const trackTop = track.getBoundingClientRect().top
    const geometry = measureTimelineSegments(track, trackTop)
    const instant = timelineInstantAtPosition(point.clientY - trackTop, timeline.segments, geometry)
    if (instant === undefined) return

    let duration = SLOT_MINUTES * MINUTE
    if (source?.kind === 'timeline-session') {
      const block = source.block as AgendaBlock
      duration = block.ends_at ? Date.parse(block.ends_at) - Date.parse(block.starts_at) : SLOT_MINUTES * MINUTE
    } else if (source?.kind === 'timeline-event') {
      const event = source.event as CalendarEventWithList
      duration = event.ends_at ? Date.parse(event.ends_at) - Date.parse(event.starts_at!) : SLOT_MINUTES * MINUTE
    }
    const visible = source?.item as TimelineActivity | undefined
    const offsetDuration = visible ? visible.end - visible.start : duration
    const offset = point.origin !== undefined && point.initial
      ? timelinePointerOffset(point.origin, point.initial.top, point.initial.height, offsetDuration)
      : offsetDuration / 2
    const bounds = dayBounds(day)
    const moved = timelineMoveRange(instant - offset, instant - offset + Math.max(0, duration), instant - offset)
    const scheduledDuration = source?.kind === 'task' ? Math.max(5 * MINUTE, moved.end - moved.start) : moved.end - moved.start
    const start = Math.max(bounds.start, Math.min(bounds.end - 5 * MINUTE, moved.start))
    const startsAt = new Date(start).toISOString()
    const endsAt = new Date(start + scheduledDuration).toISOString()

    if (source?.kind === 'timeline-session') {
      const block = source.block as AgendaBlock
      if (!block.id) return
      void saveBlockRange(block, startsAt, block.ends_at ? endsAt : null,
        'Task rescheduled', Math.min(5, Math.max(1, duration / MINUTE)))
    } else if (source?.kind === 'task') {
      const task = source.task as TaskWithList
      const occurrenceDate = localDateKey(new Date(start))
      const occurrence = data?.occurrences.find(item => item.task_id === task.id && item.occurrence_date === occurrenceDate)
      const block: AgendaBlock = {
        id: crypto.randomUUID(), task_id: task.id, user_id: task.user_id,
        starts_at: startsAt, ends_at: endsAt, occurrence_id: occurrence?.id ?? null,
        status: 'scheduled', task, occurrence: occurrence ?? null,
      }
      notifyPlanTimeChanged('home', { action: 'upsert', taskId: task.id, block, phase: 'optimistic' })
      enqueueOptimistic(`task:${task.id}`,
        () => notifyPlanTimeChanged('home', { action: 'remove', taskId: task.id, blockId: block.id, phase: 'rollback' }),
        async () => {
          const saved = await saveTimeBlock(task.id, startsAt, endsAt, undefined, occurrence?.id, false, 5, block.id)
          notifyPlanTimeChanged('home', { action: 'upsert', taskId: task.id, block: { ...block, status: saved.status }, phase: 'committed' })
          showUndo('Task scheduled', async () => {
            notifyPlanTimeChanged('home', { action: 'remove', taskId: task.id, blockId: block.id, phase: 'optimistic' })
            return enqueueOptimistic(`task:${task.id}`,
              () => notifyPlanTimeChanged('home', { action: 'upsert', taskId: task.id, block, phase: 'rollback' }),
              async () => {
                await removeTimeBlock(block.id!)
                notifyPlanTimeChanged('home', { action: 'remove', taskId: task.id, blockId: block.id, phase: 'committed' })
              }, 'The schedule could not be removed.', ['planTime'])
          })
        },
        'Task could not be scheduled.',
        ['planTime'],
      )
    } else if (source?.kind === 'timeline-event') {
      const event = source.event as CalendarEventWithList
      if (!event.starts_at) return
      void saveEventRange(event, startsAt, event.ends_at === null ? null : endsAt,
        event.occurrence_key ? 'Event occurrence rescheduled' : 'Event rescheduled')
    }
  }

  async function captureTask(title: string, context: CaptureContext, minimumDurationMinutes = 5, color?: ListColor, colorSource?: ItemColorSource, ids?: { taskId: string; blockId: string }) {
    if (!masterKey) return false
    const id = ids?.taskId ?? crypto.randomUUID()
    const selectedColor = color ?? chooseAutomaticListColor(
      timeline?.activities.map(item => item.kind === 'event' ? item.event.color : item.block.task.color) ?? [],
      `task:${id}`,
    )
    const selectedColorSource = color ? colorSource ?? 'explicit' : colorSource ?? 'automatic'
    const task: TaskWithList = {
      id,
      user_id: data?.planning[0]?.task.user_id ?? data?.blocks[0]?.user_id ?? '',
      list_id: null, title, notes: '', completed: false, due_date: null, due_time: null,
      category_id: null, position: Number.MAX_SAFE_INTEGER, focused: false, stashed: false,
      color: selectedColor, color_source: selectedColorSource, list: null,
    }
    const taskChange = { taskId: id, operation: 'upsert' as const, task,
      ...(context.day ? { day: context.day, selected: true } : {}) }
    const block = context.slot ? {
      id: ids?.blockId ?? crypto.randomUUID(), task_id: id, user_id: task.user_id,
      starts_at: new Date(context.slot.start).toISOString(), ends_at: new Date(context.slot.end).toISOString(),
      status: 'scheduled' as const, task,
    } : null
    notifyTasksChanged({ ...taskChange, phase: 'optimistic' })
    if (block) notifyPlanTimeChanged('home', { action: 'upsert', taskId: id, block, phase: 'optimistic' })
    let persisted = false
    await enqueueOptimistic(`task:${id}`,
      () => {
        if (block) notifyPlanTimeChanged('home', { action: 'remove', taskId: id, blockId: block.id, phase: 'rollback' })
        notifyTasksChanged({ taskId: id, operation: 'delete', phase: 'rollback' })
      },
      async () => {
        const saved = await createTask({
          id,
          title: await encryptString(title, masterKey),
          notes: '', listId: null, categoryId: null, dueDate: null, dueTime: null, focused: false,
          color: selectedColor, colorSource: selectedColorSource,
        })
        const committedTask = { ...saved, title }
        persisted = true
        notifyTasksChanged({ taskId: id, operation: 'upsert', task: committedTask,
          ...(context.day ? { day: context.day, selected: true } : {}), phase: 'committed' })
        if (block) {
          try {
            const savedBlock = await saveTimeBlock(id, block.starts_at, block.ends_at, undefined, undefined, false, minimumDurationMinutes, block.id)
            notifyPlanTimeChanged('home', { action: 'upsert', taskId: id,
              block: { ...block, status: savedBlock.status, task: committedTask }, phase: 'committed' })
            toast.success('Task scheduled')
          } catch {
            notifyPlanTimeChanged('home', { action: 'remove', taskId: id, blockId: block.id, phase: 'rollback' })
            toast.error('Task was created, but its time could not be saved. It is in Unscheduled.')
          }
        } else if (context.day) {
          try {
            await selectTaskForDay(id, context.day)
            toast.success('Added to Anytime')
          } catch {
            notifyTasksChanged({ taskId: id, day: context.day, selected: false, phase: 'rollback' })
            toast.error('Task was created, but it could not be added to Anytime.')
          }
        } else toast.success('Task captured')
      },
      'Task could not be created.',
    )
    return persisted
  }

  function captureEvent(title: string, context: CaptureContext) {
    const start = context.slot?.start ?? new Date(day + 'T09:00:00').getTime()
    setCapture(null)
    setEditingEvent({ title, start, end: context.slot?.end })
  }

  async function createTimelineItem(kind: 'event' | 'task', title: string, slot: { start: number; end: number }, color: ListColor, colorSource: ItemColorSource, ids: { itemId: string; blockId: string }) {
    if (!masterKey) {
      toast.error('Unlock your vault before saving this item.')
      return false
    }
    const id = ids.itemId
    const startsAt = new Date(slot.start).toISOString()
    const endsAt = new Date(slot.end).toISOString()
    if (kind === 'task') {
      const task: TaskWithList = {
        id,
        user_id: data?.planning[0]?.task.user_id ?? data?.blocks[0]?.user_id ?? '',
        list_id: null,
        title,
        notes: '',
        completed: false,
        due_date: null,
        due_time: null,
        category_id: null,
        position: Number.MAX_SAFE_INTEGER,
        focused: false,
        stashed: false,
        color,
        color_source: colorSource,
        list: null,
      }
      const block: AgendaBlock = {
        id: ids.blockId, task_id: id, user_id: task.user_id,
        starts_at: startsAt, ends_at: endsAt, status: 'scheduled', task,
      }
      const taskChange = { taskId: id, operation: 'upsert' as const, task }
      notifyTasksChanged({ ...taskChange, phase: 'optimistic' })
      notifyPlanTimeChanged('home', { action: 'upsert', taskId: id, block, phase: 'optimistic' })
      let persisted = false
      await enqueueOptimistic(`task:${id}`,
        () => {
          notifyPlanTimeChanged('home', { action: 'remove', taskId: id, blockId: block.id, phase: 'rollback' })
          notifyTasksChanged({ taskId: id, operation: 'delete', phase: 'rollback' })
        },
        async () => {
          const saved = await createTask({
            id,
            title: await encryptString(title, masterKey),
            notes: '', listId: null, categoryId: null, dueDate: null, dueTime: null, focused: false,
            color, colorSource,
          })
          const committedTask = { ...saved, title }
          notifyTasksChanged({ taskId: id, operation: 'upsert', task: committedTask, phase: 'committed' })
          try {
            const savedBlock = await saveTimeBlock(id, startsAt, endsAt, undefined, undefined, false, Math.min(5, Math.floor((slot.end - slot.start) / MINUTE)), block.id)
            notifyPlanTimeChanged('home', { action: 'upsert', taskId: id, block: { ...block, id: savedBlock.id, status: savedBlock.status, task: committedTask }, phase: 'committed' })
            persisted = true
            toast.success('Task scheduled')
          } catch {
            notifyPlanTimeChanged('home', { action: 'remove', taskId: id, blockId: block.id, phase: 'rollback' })
            refresh()
            toast.error('Task saved to Unscheduled. Retry to schedule it.')
          }
        },
        'Task could not be created.',
      )
      return persisted
    }

    const event: CalendarEventWithList = {
      id, user_id: data?.planning[0]?.task.user_id ?? '', list_id: null, category_id: null,
      title, description: '', location: '', color, color_source: colorSource,
      all_day: false, starts_at: startsAt, ends_at: endsAt, starts_on: null, ends_on: null,
      time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone, recurrence_rule: null,
      show_in_upcoming: true, show_in_list: true, created_at: new Date().toISOString(), updated_at: new Date().toISOString(), list: null,
    }
    const eventChange = { eventId: id, operation: 'upsert' as const, event }
    notifyEventsChanged({ ...eventChange, phase: 'optimistic' })
    let persisted = false
    await enqueueOptimistic(`event:${id}`,
      () => notifyEventsChanged({ eventId: id, operation: 'delete', phase: 'rollback' }),
      async () => {
        const saved = await createEvent({
          id,
          title: await encryptString(title, masterKey),
          description: '', location: '', listId: null, categoryId: null,
          color, colorSource, showInUpcoming: true,
          timeZone: event.time_zone, recurrenceRule: null,
          allDay: false, startsAt, endsAt,
        })
        persisted = true
        notifyEventsChanged({ eventId: id, operation: 'upsert', event: { ...saved, title, description: '', location: '' }, phase: 'committed' })
        toast.success('Event scheduled')
      },
      'Event could not be created.',
    )
    return persisted
  }

  function resizeTimelineItem(item: TimelineActivity, range: { start: number; end: number }) {
    if (item.kind === 'event') {
      const event = item.event
      if (!event.starts_at) return
      void saveEventRange(event, new Date(range.start).toISOString(), new Date(range.end).toISOString(),
        event.occurrence_key ? 'Event occurrence resized' : 'Event resized')
      return
    }

    const block = item.block
    if (!block.id) return
    void saveBlockRange(block, new Date(range.start).toISOString(), new Date(range.end).toISOString(), 'Task resized',
      Math.min(5, Math.max(1, (item.end - item.start) / MINUTE)))
  }

  async function renameTimelineItem(item: TimelineActivity, title: string) {
    if (!masterKey) {
      toast.error('Unlock your vault before renaming an item.')
      return false
    }
    if (item.kind === 'task') {
      if (item.block.occurrence || item.block.task.recurrence_rule) return false
      const task = item.block.task
      patchTask(task, { title }, async () => renameTaskAction(task.id, await encryptString(title, masterKey)))
    } else {
      const event = item.event
      if (!event.starts_at) return false
      const startsAt = event.starts_at
      const change = {
        eventId: event.id,
        sourceEventId: event.source_event_id ?? event.id,
        occurrenceKey: event.occurrence_key ?? null,
        scope: 'this' as const,
        patch: { title },
      }
      notifyEventsChanged({ ...change, phase: 'optimistic' })
      enqueueOptimistic(`event:${event.source_event_id ?? event.id}`,
        () => notifyEventsChanged({ ...change, patch: { title: event.title }, phase: 'rollback' }),
        async () => {
          const [encryptedTitle, description, location] = await Promise.all([
            encryptString(title, masterKey),
            event.description ? encryptString(event.description, masterKey) : Promise.resolve(''),
            event.location ? encryptString(event.location, masterKey) : Promise.resolve(''),
          ])
          const input = {
            title: encryptedTitle, description, location,
            listId: event.list_id, categoryId: event.category_id ?? null,
            color: event.color ?? null, colorSource: event.color_source ?? null,
            showInUpcoming: event.show_in_upcoming ?? true,
            timeZone: event.time_zone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
            recurrenceRule: event.recurrence_rule,
            allDay: false as const, startsAt, endsAt: event.ends_at,
          }
          if (event.occurrence_key && event.source_event_id) {
            await updateEventOccurrenceWithScope({ ...input, eventId: event.source_event_id, occurrenceKey: event.occurrence_key }, 'this')
          } else {
            await updateEvent({ ...input, eventId: event.id })
          }
          notifyEventsChanged({ ...change, phase: 'committed' })
        },
        'The title could not be updated.',
        ['title'],
      )
    }
    setRenamingTimelineItem(null)
    return true
  }

  function beginTimelineRename(item: TimelineActivity) {
    if (item.kind === 'task' && (item.block.occurrence || item.block.task.recurrence_rule)) {
      onEditBlock(item.block)
      return
    }
    setRenamingTimelineItem(item)
  }

  function onEditBlock(block: AgendaBlock) {
    setEditingTask({ entry: { task: block.task, occurrence: block.occurrence ?? undefined }, block })
  }

  function openTimelineDetails(item: TimelineActivity, title: string) {
    setRenamingTimelineItem(null)
    if (item.kind === 'event') {
      setEditingEvent({ event: item.event, draftTitle: title })
    } else {
      setEditingTask({ entry: { task: { ...item.block.task, title }, occurrence: item.block.occurrence ?? undefined }, block: item.block })
    }
  }

  async function captureNote(title: string) {
    if (!masterKey) return false
    try {
      const note = await createBlankNote(masterKey, null, title || undefined)
      setCapture(null)
      router.push('/notes?note=' + encodeURIComponent(note.id) + '&new=1')
      return true
    } catch {
      toast.error('The note could not be created. Try again.')
      return false
    }
  }

  function deleteTaskOptimistically(task: TaskWithList) {
    const planning = data?.planning.find(entry => entry.task.id === task.id)
    const days = planning?.days ?? []
    const blocks = data?.blocks.filter(block => block.task_id === task.id) ?? []
    const change = { taskId: task.id, operation: 'delete' as const }
    notifyTasksChanged({ ...change, phase: 'optimistic' })
    enqueueOptimistic(`task:${task.id}`,
      () => {
        notifyTasksChanged({ taskId: task.id, operation: 'upsert', task, days, phase: 'rollback' })
        for (const block of blocks) {
          notifyPlanTimeChanged('home', { action: 'upsert', taskId: task.id, block, phase: 'rollback' })
        }
      },
      async () => {
        await deleteTaskAction(task.id)
        notifyTasksChanged({ ...change, phase: 'committed' })
      },
      'Task could not be deleted.',
    )
  }

  function renderTask(entry: DayTask, section: 'anytime' | 'unscheduled' | 'overdue') {
    const { task } = entry
    return <TaskItem key={task.id} task={task} lists={data!.lists} categories={data!.categories}
      currentListId={null} isInbox={false} highlighted={false} shouldHideCompleted={false}
      canReorder={false} canDrag={!task.completed}
      compact homeWidgetStyle dense showCategory
      trailingActions={<TimelineReminderPin reminders={dayReminders.badges.get(`${section}:${task.id}`)} timeFormat={timeFormat} />}
      occurrence={occurrenceContext({ entry })}
      handleOnComplete={(_, completed) => complete(entry, completed)}
      handleOnRename={(id, title) => {
        if (!masterKey) return
        if (entry.occurrence) {
          setEditingTask({ entry })
          return
        }
        patchTask(task, { title }, async () => renameTaskAction(id, await encryptString(title, masterKey)))
      }}
      handleOnDueDateChange={(id, date) => {
        const nextDate = date || null
        patchTask(task, { due_date: nextDate, due_time: nextDate ? task.due_time : null },
          () => updateTaskDueDateAction(id, date))
      }}
      handleOnNotesChange={(id, notes) => {
        if (masterKey) patchTask(task, { notes }, async () => updateTaskNotesAction(id, notes ? await encryptString(notes, masterKey) : ''))
      }}
      handleOnDelete={() => deleteTaskOptimistically(task)}
      handleOnChangeCategory={async (id, categoryId) => {
        const category = data!.categories.find(candidate => candidate.id === categoryId)
        const categorySummary = category
          ? { id: category.id, list_id: category.list_id, color: category.color ?? null }
          : null
        const previous = { category_id: task.category_id ?? null, category: task.category ?? null }
        const change = { taskId: id, categoryId, category: categorySummary }
        notifyTasksChanged({ ...change, phase: 'optimistic' })
        await enqueueOptimistic(`task:${id}`,
          () => notifyTasksChanged({ ...change, categoryId: previous.category_id, category: previous.category, phase: 'rollback' }),
          async () => {
            await changeTaskCategoryAction(id, categoryId)
            notifyTasksChanged({ ...change, phase: 'committed' })
          },
          'Category was not changed.',
          ['category_id'],
        )
      }}
      extraMenuItems={<>
        {!task.completed && <DropdownMenuItem onSelect={() => setEditingTask({ entry, schedule: true })}><CalendarClock /> Schedule task</DropdownMenuItem>}
        {section !== 'anytime' && <DropdownMenuItem onSelect={() => assignDay(task)}><Plus /> Add to Anytime</DropdownMenuItem>}
        {section !== 'unscheduled' && <DropdownMenuItem onSelect={() => moveTaskToUnscheduled(task)}><Inbox /> Move to Unscheduled</DropdownMenuItem>}
      </>}
    />
  }

  const anytime = sections?.anytime.filter(entry => !entry.task.completed) ?? []
  const completed = sections?.anytime.filter(entry => entry.task.completed) ?? []
  const expandedAnytime = expandedAnytimeDay === day
  const visibleAnytime = expandedAnytime ? anytime : anytime.slice(0, 5)
  const dayReminders = placeDayReminders(reminders, day, [
    ...(timeline?.activities.flatMap(item => item.kind === 'task'
      ? [{ id: item.id, taskId: item.block.task_id, startsAt: item.start }] : []) ?? []),
    ...visibleAnytime.map(({ task }) => ({ id: `anytime:${task.id}`, taskId: task.id })),
    ...(openTaskSections.completed ? completed.map(({ task }) => ({ id: `anytime:${task.id}`, taskId: task.id })) : []),
    ...(openTaskSections.unscheduled ? sections?.unscheduled.map(({ task }) => ({ id: `unscheduled:${task.id}`, taskId: task.id })) ?? [] : []),
    ...(openTaskSections.overdue && viewingToday ? sections?.overdue.map(({ task }) => ({ id: `overdue:${task.id}`, taskId: task.id })) ?? [] : []),
  ])
  const lists = data?.lists ?? []
  const categories = data?.categories ?? []
  const anytimeLabel = viewingToday ? 'Anytime today' : 'Anytime'
  const timeFormat = preferences.timeFormat
  const pickDay = (date: string) => {
    const selected = date === today ? null : date
    setSelectedDay(selected)
    if (isDesktopToday()) desktopSelectedDay = selected
    if (date === today) setPositionRequest(current => current + 1)
  }

  return (
    <div className={styles.frame}>
      <DndContext sensors={sensors} measuring={{ droppable: { strategy: MeasuringStrategy.Always } }}
        accessibility={{
          screenReaderInstructions: { draggable: 'Press Space to pick up an item. Use the arrow keys to move, Space to drop, or Escape to cancel.' },
          announcements: {
            onDragStart: () => 'Item picked up.',
            onDragOver: ({ over }) => {
              if (over?.data.current?.kind === 'timeline-anytime') return 'Over Anytime.'
              if (over?.data.current?.kind === 'timeline-unscheduled') return 'Over Unscheduled.'
              if (over?.data.current?.kind === 'timeline-track') return 'Over the timeline.'
              const slot = over?.data.current?.slot as CaptureContext['slot']
              return slot ? 'Available from ' + formatTime(slot.start, timeFormat) + ' to ' + formatTime(slot.end, timeFormat) : 'No drop target.'
            },
            onDragEnd: ({ over }) => over ? 'Item dropped.' : 'Item returned to its original position.',
            onDragCancel: () => 'Drag cancelled.',
          },
        }}
        autoScroll={{ canScroll: element => {
          if (!isDesktopToday()) return true
          if (element === document.scrollingElement) return false
          return !element.hasAttribute('data-timeline-scroll') || pointerWithinViewport(dragPointer.current, element)
        } }}
        collisionDetection={args => {
          // dnd-kit's end-event delta includes scrolling. Keep the viewport pointer for hit-testing.
          dragPointer.current = args.pointerCoordinates
          const withinViewport = !isDesktopToday() || pointerWithinViewport(args.pointerCoordinates, timelineTrackRef.current?.parentElement)
          const source = args.active.data.current?.kind
          const droppableContainers = args.droppableContainers.filter(container => {
            const kind = container.data.current?.kind
            return (withinViewport && (kind === 'timeline-track' || kind === 'timeline-gap')) ||
              (source === 'timeline-session' && kind === 'timeline-anytime') ||
              ((source === 'timeline-session' || source === 'task') && kind === 'timeline-unscheduled')
          })
          return args.pointerCoordinates
            ? pointerWithin({ ...args, droppableContainers })
            : closestCenter({ ...args, droppableContainers })
        }} onDragStart={({ active }) => {
          const source = active.data.current
          setDragTitle(source?.task?.title ?? source?.block?.task.title ?? source?.event?.title ?? null)
        }} onDragCancel={() => {
          dragPointer.current = null
          setDragTitle(null)
        }} onDragEnd={finishDrag}>
        <div className={styles.shell}>
          <div className={styles.workspace}>
            <section aria-label="Daily timeline" className={styles.primary}>
              <TimelineDateNavigation day={day} today={today} onDay={pickDay} />
              {error && <div role="alert" className="flex items-center justify-between gap-2 rounded-lg border p-3 text-sm">
                <p>{error}</p><Button type="button" size="sm" variant="outline" onClick={refresh}>Retry</Button>
              </div>}
              {timeline ? (
                <>
                  <TimelineAllDay allDay={timeline.allDay} pastDay={day < today} timeFormat={timeFormat}
                    onEvent={event => setEditingEvent({ event })} />
                  <TimelineReminderStrip clusters={dayReminders.standalone} timeFormat={timeFormat} />
                  <DailyTimeline key={day + ':' + positionRequest} timeline={timeline} reminderBadges={dayReminders.badges} day={day} trackRef={timelineTrackRef} dragPointer={dragPointer} clock={clock} timeFormat={timeFormat}
                    onEvent={event => setEditingEvent({ event })}
                    onEdit={block => setEditingTask({ entry: { task: block.task, occurrence: block.occurrence ?? undefined }, block })}
                    onComplete={block => complete({ task: block.task, occurrence: block.occurrence ?? undefined }, !block.task.completed)}
                    onAnytime={moveToAnytime} onUnscheduled={block => moveTaskToUnscheduled(block.task, block)}
                    onCreate={createTimelineItem} onResize={resizeTimelineItem}
                    onRename={renameTimelineItem} onOpenDetails={openTimelineDetails} renaming={renamingTimelineItem}
                    onRenameRequest={beginTimelineRename} onCancelRename={() => setRenamingTimelineItem(null)}
                    isBusy={id => busy.has(id)} />
                </>
              ) : !error && <div role="status" aria-label="Loading timeline" className="space-y-3">
                <Skeleton className="h-14 w-full rounded-xl" /><Skeleton className="h-24 w-full rounded-xl" />
                <Skeleton className="h-14 w-full rounded-xl" />
              </div>}
            </section>

            <aside aria-label="Daily essentials" className={styles.essentials}>
              <div className={styles.essentialsTasks}>
                <AnytimeDropTarget>
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <h2 id="home-anytime-heading" className="text-base font-semibold">{anytimeLabel}</h2>
                    <Button type="button" variant="ghost" size="icon-sm" aria-label="Add an Anytime task"
                      onClick={() => setCapture({ day })}><Plus aria-hidden="true" /></Button>
                  </div>
                  {sections && (anytime.length
                    ? <ul id="home-anytime-tasks" className={styles.taskRows}>{visibleAnytime.map(entry => renderTask(entry, 'anytime'))}</ul>
                    : <p className="text-sm text-muted-foreground">No anytime tasks.</p>)}
                  {anytime.length > 5 && <Button type="button" size="sm" variant="ghost" aria-expanded={expandedAnytime}
                    aria-controls="home-anytime-tasks" onClick={() => setExpandedAnytimeDay(expandedAnytime ? null : day)}>
                    {expandedAnytime ? 'Show fewer' : `Show all ${anytime.length} tasks`}
                  </Button>}
                  {!!completed.length && <details className={`mt-3 ${styles.sectionDetails}`}
                    onToggle={event => {
                      const { open } = event.currentTarget
                      setOpenTaskSections(current => ({ ...current, completed: open }))
                    }}>
                    <summary className="cursor-pointer text-sm text-muted-foreground">Completed ({completed.length})</summary>
                    <ul className={`mt-1 ${styles.taskRows}`}>{completed.map(entry => renderTask(entry, 'anytime'))}</ul>
                  </details>}
                </AnytimeDropTarget>

                {sections && <section aria-label="Tasks to plan" className="space-y-2">
                  <UnscheduledDropTarget>
                    <details className={`group border-y py-2.5 ${styles.sectionDetails}`}
                      onToggle={event => {
                        const { open } = event.currentTarget
                        setOpenTaskSections(current => ({ ...current, unscheduled: open }))
                      }}>
                      <summary className="flex cursor-pointer list-none items-center gap-2 text-sm font-medium [&::-webkit-details-marker]:hidden">
                        <Inbox className="size-4 text-muted-foreground" aria-hidden="true" />
                        Unscheduled tasks <span className="text-xs tabular-nums text-muted-foreground">{sections.unscheduled.length}</span>
                        <ChevronDown className="ml-auto size-4 text-muted-foreground group-open:rotate-180" aria-hidden="true" />
                      </summary>
                      {sections.unscheduled.length ? <ul className={`mt-2 ${styles.taskRows}`}>{sections.unscheduled.map(entry => renderTask(entry, 'unscheduled'))}</ul> :
                        <p className="mt-2 text-sm text-muted-foreground">No unplanned tasks.</p>}
                    </details>
                  </UnscheduledDropTarget>
                  {viewingToday && sections.overdue.length > 0 && <details className={styles.sectionDetails}
                    onToggle={event => {
                      const { open } = event.currentTarget
                      setOpenTaskSections(current => ({ ...current, overdue: open }))
                    }}>
                    <summary className="cursor-pointer text-sm text-muted-foreground">Overdue ({sections.overdue.length})</summary>
                    <ul className={`mt-1 ${styles.taskRows}`}>{sections.overdue.map(entry => renderTask(entry, 'overdue'))}</ul>
                  </details>}
                </section>}
              </div>

              <RecentNotes onCreate={() => captureNote('')} />
            </aside>
          </div>
        </div>
        <DragOverlay dropAnimation={null}>
          {dragTitle && <div className={`max-w-56 truncate rounded-lg border bg-background px-3 py-2 text-sm ${styles.dragOverlay}`}>{dragTitle}</div>}
        </DragOverlay>
      </DndContext>

      <Dialog open={capture !== null} onOpenChange={open => { if (!open) setCapture(null) }}>
        {capture && <DialogContent>
          <DialogHeader>
            <DialogTitle>{capture.slot ? 'Schedule something' : capture.day ? 'Add to Anytime' : 'Quick capture'}</DialogTitle>
            <DialogDescription>{capture.slot
              ? formatTime(capture.slot.start, timeFormat) + ' – ' + formatTime(capture.slot.end, timeFormat)
              : capture.day ? new Date(capture.day + 'T12:00:00').toLocaleDateString(undefined, { dateStyle: 'full' })
              : 'Press Enter to capture an unscheduled task.'}</DialogDescription>
          </DialogHeader>
          {capture.slot && capture.slot.end - capture.slot.start < SLOT_MINUTES * MINUTE ? (
            <Button type="button" onClick={() => captureEvent('', capture)}>Create event</Button>
          ) : <QuickCapture label="Task title" onTask={async (title, ids) => {
            const saved = await captureTask(title, capture, 5, undefined, undefined, ids)
            if (saved) setCapture(null)
            return saved
          }} onEvent={!capture.day || capture.slot ? title => captureEvent(title, capture) : undefined}
            onNote={!capture.day ? captureNote : undefined} />}
        </DialogContent>}
      </Dialog>

      {editingTask && <TaskEditDialog task={editingTask.entry.task} lists={lists} categories={categories}
        occurrence={occurrenceContext(editingTask)} focusPlanTime={editingTask.schedule}
        open onOpenChange={open => { if (!open) setEditingTask(null) }} />}
      {editingEvent && <EventDialog lists={lists} categories={categories}
        event={'event' in editingEvent ? editingEvent.event : undefined}
        initialValues={'title' in editingEvent ? { title: editingEvent.title } : editingEvent.draftTitle ? { title: editingEvent.draftTitle } : undefined}
        seed={'start' in editingEvent ? {
          startsAt: new Date(editingEvent.start),
          endsAt: editingEvent.end ? new Date(editingEvent.end) : undefined,
        } : undefined}
        open onOpenChange={open => { if (!open) setEditingEvent(null) }} />}
    </div>
  )
}

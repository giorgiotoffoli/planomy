'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { useE2EE } from '@/components/e2ee/e2ee-provider'
import { encryptString } from '@/lib/crypto/e2ee'
import { applyTaskOrganizationChange } from '@/lib/tasks'
import {
  TASK_ORGANIZATION_CHANGED,
  TASKS_CHANGED,
  notifyTasksChanged,
  taskVisualMutationFromEvent,
  taskOrganizationChangeFromEvent,
} from '@/components/tasks/mutations'
import {
  LISTS_CHANGED,
  listMutationFromEvent,
} from '@/components/lists/mutations'
import {
  PLAN_TIME_CHANGED,
  notifyPlanTimeChanged,
  planTimeMutationFromEvent,
  planTimeChangeOrigin,
} from '@/components/agenda/mutations'
import {
  createTask as createTaskAction,
  updateTaskCompleted as updateTaskCompletedAction,
} from '@/components/tasks/actions'
import { clientMutationQueue } from '@/lib/client-mutation-queue'
import { updateTaskOccurrenceCompleted, updateTaskOccurrenceTimingWithScope } from '@/components/tasks/recurrence-actions'
import { saveTimeBlock } from '@/components/agenda/actions'
import { TaskEditDialog } from '@/components/tasks/task-item/task-edit/task-edit-dialog'
import { projectCalendarItems } from '@/lib/calendar-items'
import {
  isSingleDayTimedRange,
  taskDisplayEnd,
} from '@/lib/calendar-interactions'
import type { CalendarRangeInput } from '@/lib/events'
import type {
  AgendaBlock,
  CalendarEventWithList,
  Category,
  List,
  TaskWithList,
} from '@/types'
import { getCalendarBaseData, getRecurringCalendarData } from './actions'
import CalendarHeader, {
  type CalendarNavigation,
  type CalendarViewMode,
} from './calendar-header'
import CalendarView from './calendar-view'
import type { QuickCreateInput } from './calendar-quick-create'
import { isCreatedScheduleVisible } from '@/lib/task-creation'
import { showTaskCreatedToast } from '@/components/tasks/create-task/task-created-toast'
import { localDateKey } from '@/lib/today'
import {
  EVENTS_CHANGED,
  eventVisualMutationFromEvent,
} from '@/components/events/mutations'
import {
  CATEGORIES_CHANGED,
  categoryVisualMutationFromEvent,
} from '@/components/categories/mutations'
import { useCalendarPreferences } from '@/components/settings/calendar-preferences-provider'
import type { RecurrenceScope } from '@/lib/recurrence-scope'
import type { TaskOccurrenceContext } from '@/components/tasks/task-form/task-occurrence-context'
import {
  calendarBlockInRange,
  calendarEventInRange,
  calendarTaskInRange,
  readCalendarSnapshot,
  updateCalendarSnapshots,
  writeCalendarSnapshot,
} from '@/lib/calendar-client-cache'
import {
  applyEventMutationToEvents,
  applyPlanTimeMutation,
  applyTaskMutationToBlocks,
  applyTaskMutationToTasks,
  applyCategoryMutationToCategory,
  applyCategoryMutationToEvent,
  applyCategoryMutationToTask,
  applyListMutationToEvent,
  applyListMutationToList,
  applyListMutationToTask,
} from '@/lib/live-mutations'
import { decryptTasks, decryptLists, decryptScheduledTasks, decryptEvents, decryptCategories } from './planner-data'
import { Skeleton } from '@/components/ui/skeleton'

function sessionKey(block: Pick<AgendaBlock, 'id' | 'task_id' | 'starts_at'>) {
  return block.id ?? `${block.task_id}:${block.starts_at}`
}

function replaceScheduledBlock(
  blocks: AgendaBlock[],
  next: AgendaBlock | null,
  sessionId: string,
) {
  const remaining = blocks.filter((block) => sessionKey(block) !== sessionId)
  return next ? [...remaining, next] : remaining
}

function applyPendingSchedules(
  blocks: AgendaBlock[],
  pending: Map<string, AgendaBlock | null>,
) {
  let merged = blocks
  for (const [sessionId, block] of pending) {
    merged = replaceScheduledBlock(merged, block, sessionId)
  }
  return merged
}

export default function CalendarPage({
  initialTasks,
  initialLists,
  initialCategories,
}: {
  initialTasks: TaskWithList[]
  initialLists: List[]
  initialCategories: Category[]
}) {
  const { preferences: calendarPreferences } = useCalendarPreferences()
  const { masterKey } = useE2EE()
  const [dueTasks, setDueTasks] = useState<TaskWithList[] | null>(null)
  const [scheduledTasks, setScheduledTasks] = useState<AgendaBlock[]>([])
  const [events, setEvents] = useState<CalendarEventWithList[]>([])
  const [lists, setLists] = useState<List[]>([])
  const [categories, setCategories] = useState<Category[]>([])
  const [viewMode, setViewMode] = useState<CalendarViewMode>('week')
  const [rangeLabel, setRangeLabel] = useState('This week')
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null)
  const [editingTaskId, setEditingTaskId] = useState<string | null>(null)
  const [editingOccurrence, setEditingOccurrence] = useState<TaskOccurrenceContext | undefined>(undefined)
  const [busyTaskIds, setBusyTaskIds] = useState<Set<string>>(() => new Set())
  const [command, setCommand] = useState<{
    id: number
    navigation: CalendarNavigation
  } | null>(null)
  const [createEventRequest, setCreateEventRequest] = useState<{ id: number } | null>(null)
  const loadVersion = useRef(0)
  const visibleRange = useRef<CalendarRangeInput | null>(null)
  const dueTasksRef = useRef<TaskWithList[] | null>(null)
  const scheduledTasksRef = useRef<AgendaBlock[]>([])
  const pendingSchedules = useRef(new Map<string, AgendaBlock | null>())
  const pendingTasks = useRef(new Set<string>())

  const commitDueTasks = useCallback((tasks: TaskWithList[] | null) => {
    dueTasksRef.current = tasks
    setDueTasks(tasks)
  }, [])

  const commitScheduledTasks = useCallback((blocks: AgendaBlock[]) => {
    scheduledTasksRef.current = blocks
    setScheduledTasks(blocks)
  }, [])

  const setTaskBusy = useCallback((taskId: string, busy: boolean) => {
    if (busy) pendingTasks.current.add(taskId)
    else pendingTasks.current.delete(taskId)
    setBusyTaskIds(new Set(pendingTasks.current))
  }, [])

  const loadRange = useCallback(
    async (range: CalendarRangeInput) => {
      if (!masterKey) return
      const version = ++loadVersion.current

      const cached = readCalendarSnapshot(masterKey, range)
      if (cached) {
        commitDueTasks(cached.dueTasks)
        commitScheduledTasks(
          applyPendingSchedules(cached.scheduledTasks, pendingSchedules.current),
        )
        setEvents(cached.events)
        setLists(cached.lists)
        setCategories(cached.categories)
      }

      try {
        const result = await getCalendarBaseData(range)
        const [nextDueTasks, nextEvents, nextLists, nextCategories] =
          await Promise.all([
            decryptTasks(result.dueTasks, masterKey),
            decryptEvents(result.events, masterKey),
            decryptLists(result.lists, masterKey),
            decryptCategories(result.categories, masterKey),
          ])
        const nextScheduledTasks = await decryptScheduledTasks(
          result.scheduledTasks,
          masterKey,
          nextLists,
          nextCategories,
        )
        const baseSnapshot = {
          dueTasks: nextDueTasks,
          scheduledTasks: nextScheduledTasks,
          events: nextEvents,
          lists: nextLists,
          categories: nextCategories,
        }
        // Store even if the user has already navigated away; this makes a
        // quick return to the range instant without persisting plaintext.
        writeCalendarSnapshot(masterKey, range, baseSnapshot)
        if (version === loadVersion.current) {
          commitDueTasks(nextDueTasks)
          commitScheduledTasks(
            applyPendingSchedules(nextScheduledTasks, pendingSchedules.current),
          )
          setEvents(nextEvents)
          setLists(nextLists)
          setCategories(nextCategories)
        }

        // Recurring task sessions are materialized server-side. Let the fast
        // base result paint first, then replace the schedule when expansion is
        // complete instead of making events and due tasks wait for it.
        void getRecurringCalendarData(range)
          .then(async (recurring) => {
            const nextRecurringTasks = await decryptScheduledTasks(
              recurring.scheduledTasks,
              masterKey,
              nextLists,
              nextCategories,
            )
            if (version !== loadVersion.current) return
            const currentSnapshot = readCalendarSnapshot(masterKey, range)
            const snapshot = {
              ...(currentSnapshot ?? baseSnapshot),
              scheduledTasks: nextRecurringTasks,
            }
            commitScheduledTasks(
              applyPendingSchedules(nextRecurringTasks, pendingSchedules.current),
            )
            writeCalendarSnapshot(masterKey, range, snapshot)
          })
          .catch((cause) => {
            if (version === loadVersion.current) {
              toast.error(
                cause instanceof Error
                  ? cause.message
                  : 'Recurring calendar tasks could not be loaded.',
              )
            }
          })
      } catch (cause) {
        if (version === loadVersion.current) {
          toast.error(
            cause instanceof Error
              ? cause.message
              : 'Calendar items could not be loaded.',
          )
        }
      }
    },
    [commitDueTasks, commitScheduledTasks, masterKey],
  )

  useEffect(() => {
    if (!masterKey) return

    let cancelled = false
    Promise.all([
      decryptTasks(initialTasks, masterKey),
      decryptLists(initialLists, masterKey),
      decryptCategories(initialCategories, masterKey),
    ])
      .then(([nextTasks, nextLists, nextCategories]) => {
        if (cancelled) return
        commitDueTasks(nextTasks)
        setLists(nextLists)
        setCategories(nextCategories)
      })
      .catch((cause) => {
        if (!cancelled) {
          toast.error(
            cause instanceof Error
              ? cause.message
              : 'Calendar tasks could not be decrypted.',
          )
        }
      })

    return () => {
      cancelled = true
    }
  }, [commitDueTasks, initialCategories, initialLists, initialTasks, masterKey])

  useEffect(() => {
    document.title = rangeLabel === 'This week'
      ? 'Planomy'
      : `Planomy · ${rangeLabel}`

    return () => {
      document.title = 'Planomy'
    }
  }, [rangeLabel])

  useEffect(() => {
    const refresh = () => {
      if (visibleRange.current) void loadRange(visibleRange.current)
    }
    const handleListsChanged = (event: Event) => {
      const change = listMutationFromEvent(event)
      if (!change) {
        refresh()
        return
      }

      setLists((current) => current.map((list) => applyListMutationToList(list, change)))
      commitDueTasks(
        dueTasksRef.current?.map((task) => applyListMutationToTask(task, change)) ?? null,
      )
      commitScheduledTasks(
        scheduledTasksRef.current.map((block) => ({
          ...block,
          task: applyListMutationToTask(block.task, change),
        })),
      )
      setEvents((current) => current.map((item) => applyListMutationToEvent(item, change)))
      if (masterKey) updateCalendarSnapshots(masterKey, snapshot => ({
        ...snapshot,
        lists: snapshot.lists.map(list => applyListMutationToList(list, change)),
        dueTasks: snapshot.dueTasks.map(task => applyListMutationToTask(task, change)),
        scheduledTasks: snapshot.scheduledTasks.map(block => ({ ...block, task: applyListMutationToTask(block.task, change) })),
        events: snapshot.events.map(item => applyListMutationToEvent(item, change)),
      }))
      if (!change.phase) refresh()
    }
    const handleTasksChanged = (event: Event) => {
      const change = taskVisualMutationFromEvent(event)
      if (!change) {
        refresh()
        return
      }

      loadVersion.current++
      const updateTasks = (tasks: TaskWithList[] | null, range?: CalendarRangeInput | null) => {
        if (!tasks || change.occurrenceId) return tasks
        const shouldTrack = change.operation !== 'upsert' || Boolean(change.task?.due_date)
          || tasks.some(task => task.id === change.taskId)
        return shouldTrack
          ? applyTaskMutationToTasks(tasks, change, lists).filter(task => Boolean(task.due_date) && (!range || calendarTaskInRange(task, range)))
          : tasks
      }
      const activeRange = visibleRange.current
      commitDueTasks(updateTasks(dueTasksRef.current, activeRange))
      commitScheduledTasks(applyTaskMutationToBlocks(scheduledTasksRef.current, change, lists)
        .filter(block => !activeRange || calendarBlockInRange(block, activeRange)))
      if (masterKey) updateCalendarSnapshots(masterKey, (snapshot, range) => ({
        ...snapshot,
        dueTasks: updateTasks(snapshot.dueTasks, range) ?? [],
        scheduledTasks: applyTaskMutationToBlocks(snapshot.scheduledTasks, change, lists)
          .filter(block => calendarBlockInRange(block, range)),
      }))
      if (!change.phase) refresh()
    }
    const handleEventsChanged = (event: Event) => {
      const change = eventVisualMutationFromEvent(event)
      if (!change) {
        refresh()
        return
      }

      loadVersion.current++
      const activeRange = visibleRange.current
      setEvents((current) => applyEventMutationToEvents(current, change, lists)
        .filter(item => !activeRange || calendarEventInRange(item, activeRange)))
      if (masterKey) updateCalendarSnapshots(masterKey, (snapshot, range) => ({
        ...snapshot,
        events: applyEventMutationToEvents(snapshot.events, change, lists)
          .filter(item => calendarEventInRange(item, range)),
      }))
      if (!change.phase) refresh()
    }
    const handleCategoriesChanged = (event: Event) => {
      const change = categoryVisualMutationFromEvent(event)
      if (!change) {
        refresh()
        return
      }
      setCategories((current) => current.map((category) => applyCategoryMutationToCategory(category, change)))
      commitDueTasks(dueTasksRef.current?.map((task) => applyCategoryMutationToTask(task, change)) ?? null)
      commitScheduledTasks(scheduledTasksRef.current.map((block) => ({ ...block, task: applyCategoryMutationToTask(block.task, change) })))
      setEvents((current) => current.map((item) => applyCategoryMutationToEvent(item, change)))
      if (masterKey) updateCalendarSnapshots(masterKey, snapshot => ({
        ...snapshot,
        categories: snapshot.categories.map(category => applyCategoryMutationToCategory(category, change)),
        dueTasks: snapshot.dueTasks.map(task => applyCategoryMutationToTask(task, change)),
        scheduledTasks: snapshot.scheduledTasks.map(block => ({ ...block, task: applyCategoryMutationToTask(block.task, change) })),
        events: snapshot.events.map(item => applyCategoryMutationToEvent(item, change)),
      }))
      if (!change.phase) refresh()
    }
    const organizationChanged = (event: Event) => {
      const change = taskOrganizationChangeFromEvent(event)
      if (!change) return

      loadVersion.current++
      commitDueTasks(
        dueTasksRef.current?.map((task) =>
          applyTaskOrganizationChange(task, lists, change),
        ) ?? null,
      )
      commitScheduledTasks(
        scheduledTasksRef.current.map((block) => ({
          ...block,
          task: applyTaskOrganizationChange(block.task, lists, change),
        })),
      )
    }
    const onVisibility = () => {
      if (!document.hidden) refresh()
    }

    window.addEventListener(TASKS_CHANGED, handleTasksChanged)
    window.addEventListener(EVENTS_CHANGED, handleEventsChanged)
    window.addEventListener(TASK_ORGANIZATION_CHANGED, organizationChanged)
    window.addEventListener(LISTS_CHANGED, handleListsChanged)
    window.addEventListener(CATEGORIES_CHANGED, handleCategoriesChanged)
    const refreshPlanTime = (event: Event) => {
      const change = planTimeMutationFromEvent(event)
      if (!change) {
        if (planTimeChangeOrigin(event) !== 'calendar') refresh()
        return
      }
      loadVersion.current++
      const activeRange = visibleRange.current
      commitScheduledTasks(applyPlanTimeMutation(scheduledTasksRef.current, change)
        .filter(block => !activeRange || calendarBlockInRange(block, activeRange)))
      if (masterKey) updateCalendarSnapshots(masterKey, (snapshot, range) => ({
        ...snapshot,
        scheduledTasks: applyPlanTimeMutation(snapshot.scheduledTasks, change)
          .filter(block => calendarBlockInRange(block, range)),
      }))
      if (!change.phase && change.origin !== 'calendar') refresh()
    }
    window.addEventListener(PLAN_TIME_CHANGED, refreshPlanTime)
    window.addEventListener('focus', refresh)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      window.removeEventListener(TASKS_CHANGED, handleTasksChanged)
      window.removeEventListener(EVENTS_CHANGED, handleEventsChanged)
      window.removeEventListener(
        TASK_ORGANIZATION_CHANGED,
        organizationChanged,
      )
      window.removeEventListener(LISTS_CHANGED, handleListsChanged)
      window.removeEventListener(CATEGORIES_CHANGED, handleCategoriesChanged)
      window.removeEventListener(PLAN_TIME_CHANGED, refreshPlanTime)
      window.removeEventListener('focus', refresh)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [commitDueTasks, commitScheduledTasks, lists, loadRange, masterKey])

  const calendarItems = useMemo(
    () => projectCalendarItems(dueTasks ?? [], scheduledTasks, events, calendarPreferences.timeFormat),
    [calendarPreferences.timeFormat, dueTasks, events, scheduledTasks],
  )
  const editingTask = useMemo(() => {
    if (!editingTaskId) return null
    return (
      dueTasks?.find((task) => task.id === editingTaskId) ??
      scheduledTasks.find((block) => block.task.id === editingTaskId)?.task ??
      null
    )
  }, [dueTasks, editingTaskId, scheduledTasks])

  function navigate(navigation: CalendarNavigation) {
    setCommand((current) => ({
      id: (current?.id ?? 0) + 1,
      navigation,
    }))
  }

  const handleRangeChange = useCallback(
    (range: CalendarRangeInput) => {
      visibleRange.current = range
      void loadRange(range)
    },
    [loadRange],
  )

  const handleTaskSchedule = useCallback(
    async (task: TaskWithList, startsAt: Date, endsAt: Date | null, sessionId?: string, occurrenceId?: string | null, sessionIndex?: number | null, scope: RecurrenceScope = 'this') => {
      const normalizedEndsAt = taskDisplayEnd(startsAt, endsAt)
      if (!isSingleDayTimedRange(startsAt, normalizedEndsAt)) return false

      if (scope !== 'this' && occurrenceId && sessionId) {
        const previous = scheduledTasksRef.current.find(block => sessionKey(block) === sessionId) ?? null
        const optimistic = previous
          ? { ...previous, starts_at: startsAt.toISOString(), ends_at: normalizedEndsAt.toISOString() }
          : null
        if (optimistic) {
          commitScheduledTasks(replaceScheduledBlock(scheduledTasksRef.current, optimistic, sessionId))
          notifyPlanTimeChanged('calendar', { action: 'upsert', taskId: task.id, block: optimistic, phase: 'optimistic' })
        }
        setTaskBusy(task.id, true)
        let persisted = false
        try {
          await clientMutationQueue.enqueue(`task:${task.id}`, {
            rollback: () => {
              if (!previous) return
              commitScheduledTasks(replaceScheduledBlock(scheduledTasksRef.current, previous, sessionId))
              notifyPlanTimeChanged('calendar', { action: 'upsert', taskId: task.id, block: previous, phase: 'rollback' })
            },
            persist: async () => {
              await updateTaskOccurrenceTimingWithScope({
                taskId: task.id,
                occurrenceId,
                sessionId,
                sessionIndex,
                startsAt: startsAt.toISOString(),
                endsAt: normalizedEndsAt.toISOString(),
                scope,
              })
              persisted = true
              notifyPlanTimeChanged('calendar')
              if (visibleRange.current) void loadRange(visibleRange.current)
            },
            onFailure: cause => toast.error(cause instanceof Error ? cause.message : "Couldn't update recurring schedule."),
            fields: ['planTime', 'recurrence_rule'],
          })
          return persisted
        } finally {
          if (clientMutationQueue.pending(`task:${task.id}`) === 0) setTaskBusy(task.id, false)
        }
      }

      const optimisticSessionId = sessionId ?? crypto.randomUUID()
      // A newly scheduled block is visible with its client ID before the first
      // insert finishes. If it is moved again during that write, keep using an
      // upsert with the same ID so the second write can recover if the insert
      // fails instead of updating a row that does not exist yet.
      const isPendingCreate = sessionId ? pendingSchedules.current.has(sessionId) : false
      const previous = sessionId
        ? scheduledTasksRef.current.find((block) => sessionKey(block) === sessionId) ?? null
        : null
      const next: AgendaBlock = {
        id: optimisticSessionId,
        task_id: task.id,
        user_id: task.user_id,
        starts_at: startsAt.toISOString(),
        ends_at: normalizedEndsAt.toISOString(),
        status: 'scheduled',
        task,
      }

      pendingSchedules.current.set(optimisticSessionId, next)
      setTaskBusy(task.id, true)
      commitScheduledTasks(
        replaceScheduledBlock(scheduledTasksRef.current, next, optimisticSessionId),
      )
      notifyPlanTimeChanged('calendar', { action: 'upsert', taskId: task.id, block: next, phase: 'optimistic' })

      try {
        await clientMutationQueue.enqueue(`task:${task.id}`, {
          rollback: () => {
            if (previous) pendingSchedules.current.set(optimisticSessionId, previous)
            else pendingSchedules.current.delete(optimisticSessionId)
            commitScheduledTasks(replaceScheduledBlock(scheduledTasksRef.current, previous, optimisticSessionId))
            notifyPlanTimeChanged('calendar', { action: 'remove', taskId: task.id, blockId: optimisticSessionId, phase: 'rollback' })
            if (previous) notifyPlanTimeChanged('calendar', { action: 'upsert', taskId: task.id, block: previous, phase: 'rollback' })
          },
          persist: async () => {
            const saved = await saveTimeBlock(task.id, next.starts_at, next.ends_at,
              isPendingCreate ? undefined : sessionId,
              occurrenceId,
              false,
              5,
              sessionId && !isPendingCreate ? undefined : optimisticSessionId)
            const savedBlock: AgendaBlock = {
              ...next,
              id: saved.id,
              occurrence_id: saved.occurrence_id,
              status: saved.status,
            }
            if (pendingSchedules.current.get(optimisticSessionId) === next) {
              pendingSchedules.current.delete(optimisticSessionId)
              commitScheduledTasks(replaceScheduledBlock(scheduledTasksRef.current, savedBlock, optimisticSessionId))
              notifyPlanTimeChanged('calendar', { action: 'upsert', taskId: task.id, block: savedBlock, phase: 'committed' })
            }
          },
          onFailure: cause => toast.error(cause instanceof Error ? `Couldn't update scheduled time. ${cause.message}` : "Couldn't update scheduled time. Changes were reverted."),
          fields: ['planTime'],
        })
        return true
      } finally {
        if (clientMutationQueue.pending(`task:${task.id}`) === 0) {
          pendingSchedules.current.delete(optimisticSessionId)
          setTaskBusy(task.id, false)
        }
      }
    },
    [commitScheduledTasks, loadRange, setTaskBusy],
  )

  const handleTaskComplete = useCallback(
    async (task: TaskWithList, occurrenceId?: string | null) => {
      const completed = !task.completed
      const optimisticPatch = occurrenceId
        ? { completed }
        : { completed, ...(completed ? { focused: false } : {}) }
      const change = { taskId: task.id, occurrenceId: occurrenceId ?? undefined, patch: optimisticPatch }
      const applyLocal = (patch: Partial<TaskWithList>) => {
        commitDueTasks(occurrenceId
          ? dueTasksRef.current
          : dueTasksRef.current?.map(candidate => candidate.id === task.id ? { ...candidate, ...patch } : candidate) ?? null)
        commitScheduledTasks(scheduledTasksRef.current.map(block =>
          block.task_id === task.id && (!occurrenceId || block.occurrence_id === occurrenceId)
            ? { ...block, task: { ...block.task, ...patch } }
            : block,
        ))
      }
      setTaskBusy(task.id, true)
      notifyTasksChanged({ ...change, phase: 'optimistic' })
      void clientMutationQueue.enqueue(`task:${task.id}`, {
        rollback: () => {
          const previousPatch = occurrenceId
            ? { completed: task.completed }
            : { completed: task.completed, focused: task.focused }
          applyLocal(previousPatch)
          notifyTasksChanged({ ...change, patch: previousPatch, phase: 'rollback' })
        },
        persist: async () => {
          const result = occurrenceId
            ? null
            : await updateTaskCompletedAction(task.id, completed, localDateKey())
          if (occurrenceId) await updateTaskOccurrenceCompleted(occurrenceId, completed)
          const finalCompleted = result?.recurring ? result.taskCompleted : completed
          const finalPatch = occurrenceId
            ? { completed }
            : { completed: finalCompleted, ...(finalCompleted ? { focused: false } : {}) }
          applyLocal(finalPatch)
          notifyTasksChanged({ ...change, patch: finalPatch, phase: 'committed' })
          if (occurrenceId || result?.recurring) notifyTasksChanged()
        },
        onFailure: cause => toast.error(cause instanceof Error ? cause.message : 'Task could not be updated.'),
        fields: occurrenceId ? [`occurrence:${occurrenceId}:completed`] : ['completed', 'focused'],
      }).finally(() => {
        if (clientMutationQueue.pending(`task:${task.id}`) === 0) setTaskBusy(task.id, false)
      })
      return true
    },
    [commitDueTasks, commitScheduledTasks, setTaskBusy],
  )

  const handleQuickCreate = useCallback(
    async (input: QuickCreateInput) => {
      const endsAt = taskDisplayEnd(input.startsAt, input.endsAt)
      if (!masterKey || !isSingleDayTimedRange(input.startsAt, endsAt)) {
        toast.error('Unlock your vault and choose a valid time range.')
        return false
      }

      const taskId = input.taskId
      const blockId = input.blockId
      const selectedList =
        lists.find((list) => list.id === input.listId) ?? null
      const optimisticTask: TaskWithList = {
        id: taskId,
        user_id:
          scheduledTasksRef.current[0]?.user_id ??
          dueTasksRef.current?.[0]?.user_id ??
          '',
        list_id: input.listId,
        title: input.title,
        notes: '',
        completed: false,
        due_date: null,
        due_time: null,
        category_id: null,
        position: Number.MAX_SAFE_INTEGER,
        focused: false,
        stashed: false,
        list: selectedList,
      }
      const optimisticBlock: AgendaBlock = {
        id: blockId,
        task_id: taskId,
        user_id: optimisticTask.user_id,
        starts_at: input.startsAt.toISOString(),
        ends_at: endsAt.toISOString(),
        status: 'scheduled',
        task: optimisticTask,
      }

      pendingSchedules.current.set(blockId, optimisticBlock)
      setTaskBusy(taskId, true)
      commitScheduledTasks([...scheduledTasksRef.current, optimisticBlock])
      notifyTasksChanged({ taskId, operation: 'upsert', task: optimisticTask, phase: 'optimistic' })
      notifyPlanTimeChanged('calendar', { action: 'upsert', taskId, block: optimisticBlock, phase: 'optimistic' })
      let persisted = false
      await clientMutationQueue.enqueue(`task:${taskId}`, {
        rollback: () => {
          pendingSchedules.current.delete(blockId)
          commitScheduledTasks(scheduledTasksRef.current.filter(block => block.id !== blockId))
          notifyPlanTimeChanged('calendar', { action: 'remove', taskId, blockId, phase: 'rollback' })
          notifyTasksChanged({ taskId, operation: 'delete', phase: 'rollback' })
        },
        persist: async () => {
          const encryptedTitle = await encryptString(input.title, masterKey)
          const savedTask = await createTaskAction({
            id: taskId, title: encryptedTitle, notes: '', listId: input.listId,
            categoryId: null, dueDate: null, dueTime: null, focused: false,
          })
          persisted = true
          const localTask: TaskWithList = { ...savedTask, title: input.title, notes: '', list: selectedList }
          const savedBlock = { ...optimisticBlock, user_id: savedTask.user_id, task: localTask }
          notifyTasksChanged({ taskId, operation: 'upsert', task: localTask, phase: 'committed' })
          try {
            const savedSession = await saveTimeBlock(taskId, savedBlock.starts_at, savedBlock.ends_at, undefined, undefined, false, 5, blockId)
            const persistedBlock = { ...savedBlock, id: savedSession.id, status: savedSession.status }
            pendingSchedules.current.set(blockId, persistedBlock)
            commitScheduledTasks(replaceScheduledBlock(scheduledTasksRef.current, persistedBlock, blockId))
            notifyPlanTimeChanged('calendar', { action: 'upsert', taskId, block: persistedBlock, phase: 'committed' })
            if (!isCreatedScheduleVisible(persistedBlock, visibleRange.current)) showTaskCreatedToast(localTask, lists)
            toast.success('Task scheduled')
          } catch {
            pendingSchedules.current.delete(blockId)
            commitScheduledTasks(scheduledTasksRef.current.filter(block => block.id !== blockId))
            notifyPlanTimeChanged('calendar', { action: 'remove', taskId, blockId, phase: 'rollback' })
            toast.error('Task was created, but its time could not be saved. It is in Unscheduled.')
          }
        },
        onFailure: cause => toast.error(cause instanceof Error ? `Couldn't create scheduled task. ${cause.message}` : "Couldn't create scheduled task. Try again."),
        fields: ['*'],
      }).finally(() => setTaskBusy(taskId, false))
      return persisted
    },
    [commitScheduledTasks, lists, masterKey, setTaskBusy],
  )

  if (dueTasks === null) {
    return (
      <div
        role="status"
        aria-label="Loading encrypted calendar"
        aria-busy="true"
        className="flex min-h-0 flex-1 flex-col overflow-hidden bg-background"
      >
        <div className="flex h-14 shrink-0 items-center justify-between border-b border-border-subtle px-4 sm:px-6">
          <Skeleton className="h-7 w-36" />
          <Skeleton className="h-9 w-48 max-w-[45%] rounded-xl" />
        </div>
        <div className="min-h-0 flex-1 p-2 sm:p-3">
          <Skeleton className="h-full min-h-64 w-full rounded-xl" />
        </div>
      </div>
    )
  }

  return (
    <div className="calendar-page flex min-h-0 flex-1 flex-col overflow-hidden bg-background">
      <CalendarHeader
        rangeLabel={rangeLabel}
        viewMode={viewMode}
        onNavigate={navigate}
        onViewChange={setViewMode}
          onCreate={() => setCreateEventRequest((current) => ({ id: (current?.id ?? 0) + 1 }))}
      />
      <div
        className="flex min-h-0 flex-1 flex-col bg-background pb-2 pt-2 sm:pb-3 lg:pb-4"
        aria-busy={dueTasks === null}
      >
        <div className="flex min-h-0 flex-1 overflow-hidden rounded-xl border border-border-subtle bg-background">
          <CalendarView
            viewMode={viewMode}
            command={command}
            calendarItems={calendarItems}
            lists={lists}
            categories={categories}
            selectedTaskId={selectedTaskId}
            busyTaskIds={busyTaskIds}
            onRangeLabelChange={setRangeLabel}
            onRangeChange={handleRangeChange}
            onTaskSelect={setSelectedTaskId}
            onTaskOpen={(taskId, occurrence) => {
              setEditingTaskId(taskId)
              setEditingOccurrence(occurrence)
            }}
            onTaskSchedule={handleTaskSchedule}
            onTaskComplete={handleTaskComplete}
            onQuickCreate={handleQuickCreate}
            createEventRequest={createEventRequest}
            compactGrid
          />
        </div>
      </div>

      {editingTask ? (
        <TaskEditDialog
          task={editingTask}
          lists={lists}
          categories={categories}
          currentListId={editingTask.list_id}
          open
          onOpenChange={(open) => {
            if (!open) {
              setEditingTaskId(null)
              setEditingOccurrence(undefined)
            }
          }}
          occurrence={editingOccurrence}
        />
      ) : null}
    </div>
  )
}

'use client'

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { DndContext, DragOverlay, KeyboardSensor, MouseSensor, TouchSensor, closestCenter, pointerWithin, useSensor, useSensors, type DragEndEvent, type DragOverEvent } from '@dnd-kit/core'
import { usePathname, useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { useE2EE } from '@/components/e2ee/e2ee-provider'
import { decryptString, encryptString } from '@/lib/crypto/e2ee'
import { AGENDA_SLOT_MINUTES, dayBounds, dragIntent, MINUTE, shiftDay, SLOT_MINUTES, snapInstant, timeLabel } from '@/lib/agenda'
import {
  CALENDAR_SNAP_MINUTES,
  isSingleDayTimedRange,
  TASK_DRAG_DISTANCE,
  TASK_TOUCH_DELAY,
  TASK_TOUCH_TOLERANCE,
} from '@/lib/calendar-interactions'
import { localDateKey } from '@/lib/today'
import { applyTaskOrganizationChange } from '@/lib/tasks'
import type { AgendaBlock, CalendarEventWithList, Category, List, NeedsAttentionItem, TaskWithList, TimeBlock } from '@/types'
import { getCalendarBaseData, getRecurringCalendarData } from '@/components/calendar/actions'
import { getNeedsAttention } from '@/components/home/queries'
import type { QuickCreateInput } from '@/components/calendar/calendar-quick-create'
import {
  createTask as createTaskAction,
  deleteTask as deleteTaskAction,
  moveTask as moveTaskAction,
  updateTaskCompleted as updateTaskCompletedAction,
} from '@/components/tasks/actions'
import { updateTaskOccurrenceCompleted } from '@/components/tasks/recurrence-actions'
import { removeTimeBlock, restoreTimeBlock, saveTimeBlock, skipTimeBlock } from './actions'
import {
  TASK_ORGANIZATION_CHANGED,
  TASKS_CHANGED,
  notifyTasksChanged,
  notifyTaskOrganizationChanged,
  taskVisualMutationFromEvent,
  taskOrganizationChangeFromEvent,
} from '@/components/tasks/mutations'
import { PLAN_TIME_CHANGED, notifyPlanTimeChanged, planTimeChangeOrigin, planTimeMutationFromEvent } from './mutations'
import AgendaPanel from './agenda-panel'
import { isCreatedScheduleVisible } from '@/lib/task-creation'
import { showTaskCreatedToast } from '@/components/tasks/create-task/task-created-toast'
import {
  EVENTS_CHANGED,
  eventVisualMutationFromEvent,
} from '@/components/events/mutations'
import { LISTS_CHANGED, listMutationFromEvent } from '@/components/lists/mutations'
import { CATEGORIES_CHANGED, categoryVisualMutationFromEvent } from '@/components/categories/mutations'
import {
  applyCategoryMutationToEvent,
  applyCategoryMutationToTask,
  applyCategoryMutationToCategory,
  applyEventMutationToEvents,
  applyPlanTimeMutation,
  applyListMutationToEvent,
  applyListMutationToList,
  applyListMutationToTask,
  applyTaskVisualMutation,
  applyTaskMutationToBlocks,
  applyTaskMutationToTasks,
} from '@/lib/live-mutations'
import { useCalendarPreferences } from '@/components/settings/calendar-preferences-provider'
import { applyTaskOccurrenceOverride } from '@/lib/task-occurrence-overrides'
import { clientMutationQueue } from '@/lib/client-mutation-queue'

function blockKey(block: Pick<AgendaBlock, 'id' | 'task_id' | 'starts_at'>) {
  return block.id ?? `${block.task_id}:${block.starts_at}`
}

function dragPointerY(event: Event) {
  if (event instanceof MouseEvent) return event.clientY
  if (typeof TouchEvent !== 'undefined' && event instanceof TouchEvent) {
    return event.touches[0]?.clientY ?? event.changedTouches[0]?.clientY ?? null
  }
  return null
}

export type AgendaDrag = {
  kind: 'task' | 'agenda-block' | 'agenda-resize'
  task: TaskWithList
  block?: TimeBlock
  scope?: string
  reorder?: (active: string, over: string) => void
  changeCategory?: (taskId: string, categoryId: string | null) => Promise<void>
  categoryId?: string | null
}

async function decryptTask(task: TaskWithList, masterKey: Uint8Array) {
  return {
    ...task,
    title: await decryptString(task.title, masterKey),
    notes: task.notes ? await decryptString(task.notes, masterKey) : task.notes,
    list: task.list
      ? {
          ...task.list,
          title: await decryptString(task.list.title, masterKey),
          emoji: task.list.emoji
            ? await decryptString(task.list.emoji, masterKey)
            : task.list.emoji,
        }
      : null,
  }
}

async function decryptBlocks(blocks: AgendaBlock[], masterKey: Uint8Array, lists: List[], categories: Category[]) {
  return Promise.all(
    blocks
      .filter((block) => block.task)
      .map(async (block) => ({
        ...block,
        task: await applyTaskOccurrenceOverride(
          await decryptTask(block.task, masterKey),
          block.occurrence,
          masterKey,
          lists,
          categories,
        ),
      })),
  )
}

async function decryptAttention(
  items: NeedsAttentionItem[],
  masterKey: Uint8Array,
) {
  return Promise.all(items.map(async (item) => ({
    ...item,
    task: await decryptTask(item.task, masterKey),
  })))
}

async function decryptEvents(
  events: CalendarEventWithList[],
  masterKey: Uint8Array,
) {
  return Promise.all(
    events.map(async (event) => ({
      ...event,
      title: await decryptString(event.title, masterKey),
      description: event.description
        ? await decryptString(event.description, masterKey)
        : event.description,
      location: event.location
        ? await decryptString(event.location, masterKey)
        : event.location,
      list: event.list
        ? {
            ...event.list,
            title: await decryptString(event.list.title, masterKey),
            emoji: event.list.emoji
              ? await decryptString(event.list.emoji, masterKey)
              : event.list.emoji,
          }
        : null,
    })),
  )
}

type AgendaContextValue = {
  open: boolean; setOpen: (open: boolean) => void
  day: string; setDay: (day: string) => void
  blocks: AgendaBlock[]; dueTasks: TaskWithList[]; events: CalendarEventWithList[]
  attention: NeedsAttentionItem[]
  lists: List[]; loading: boolean; error: string | null
  reload: () => Promise<void>
  save: (task: TaskWithList, start: number, end: number | null, sessionId?: string) => Promise<boolean>
  remove: (taskId: string, sessionId: string) => Promise<boolean>
  removeTask: (taskId: string) => Promise<boolean>
  skip: (taskId: string, sessionId: string, skipped: boolean) => Promise<boolean>
  complete: (task: TaskWithList, occurrenceId?: string | null) => Promise<boolean>
  create: (input: QuickCreateInput) => Promise<boolean>
  categories: Category[]
  busy: Set<string>
  preview: {
    task: TaskWithList
    start: number
    end: number
    persistedEnd: number | null
    sessionId?: string
  } | null
}
const AgendaContext = createContext<AgendaContextValue | null>(null)
export function useAgenda() {
  const value = useContext(AgendaContext)
  if (!value) throw new Error('AgendaProvider is required')
  return value
}

export default function AgendaProvider({ children }: { children: ReactNode }) {
  const { masterKey } = useE2EE()
  const { preferences: calendarPreferences } = useCalendarPreferences()
  const router = useRouter()
  const pathname = usePathname()
  const plannerAvailable =
    pathname !== '/today' && pathname !== '/calendar' && !pathname.startsWith('/calendar/')
  const [open, setOpenState] = useState(false)
  const [day, setDay] = useState(() => localDateKey())
  const systemDayRef = useRef(localDateKey())
  const [loaded, setLoaded] = useState<{
    day: string
    blocks: AgendaBlock[]
    dueTasks: TaskWithList[]
    events: CalendarEventWithList[]
    lists: List[]
    categories: Category[]
    attention: NeedsAttentionItem[]
  }>({ day: '', blocks: [], dueTasks: [], events: [], lists: [], categories: [], attention: [] })
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(new Set<string>())
  const pending = useRef(new Set<string>())
  const pendingSchedules = useRef(new Map<string, AgendaBlock>())
  const generation = useRef(0)
  const invalidate = useCallback(() => { generation.current++ }, [])
  const [drag, setDrag] = useState<AgendaDrag | null>(null)
  const [preview, setPreview] = useState<AgendaContextValue['preview']>(null)
  const sensors = useSensors(
    useSensor(MouseSensor, {
      activationConstraint: { distance: TASK_DRAG_DISTANCE },
    }),
    useSensor(TouchSensor, {
      activationConstraint: {
        delay: TASK_TOUCH_DELAY,
        tolerance: TASK_TOUCH_TOLERANCE,
      },
    }),
    useSensor(KeyboardSensor),
  )

  const setOpen = useCallback((value: boolean) => {
    setOpenState(value)
    if (value) {
      const today = localDateKey()
      systemDayRef.current = today
      setDay(today)
    }
    try { localStorage.setItem('planomy:agenda:open', String(value)) } catch { /* Private browsing may disable storage. */ }
  }, [])

  useEffect(() => {
    const syncToday = () => setDay((current) => {
      const today = localDateKey()
      const previousSystemDay = systemDayRef.current
      systemDayRef.current = today
      return current === previousSystemDay ? today : current
    })
    syncToday()
    const interval = window.setInterval(syncToday, 60_000)
    return () => window.clearInterval(interval)
  }, [])
  useEffect(() => {
    const timeout = window.setTimeout(() => {
      try {
        const wideEnoughForDockedAgenda = window.matchMedia('(min-width: 1280px)').matches
        const saved = localStorage.getItem('planomy:agenda:open')
        setOpenState(
          plannerAvailable && wideEnoughForDockedAgenda && saved === 'true',
        )
      } catch {
        setOpenState(false)
      }
    }, 0)
    return () => clearTimeout(timeout)
  }, [plannerAvailable])
  useEffect(() => {
    const breakpoint = window.matchMedia('(min-width: 1280px)')
    const syncAgendaLayout = () => {
      if (!plannerAvailable || !breakpoint.matches) {
        setOpenState(false)
        return
      }

      try {
        if (localStorage.getItem('planomy:agenda:open') === 'true') {
          setOpenState(true)
        }
      } catch {
        // Keep the current in-memory state when storage is unavailable.
      }
    }
    breakpoint.addEventListener('change', syncAgendaLayout)
    return () => breakpoint.removeEventListener('change', syncAgendaLayout)
  }, [plannerAvailable])

  const reload = useCallback(async () => {
    if (!masterKey) return
    const request = ++generation.current
    const { start, end } = dayBounds(day)
    setLoading(true)

    const range = {
      startsAt: new Date(start).toISOString(),
      endsAt: new Date(end).toISOString(),
      startsOn: day,
      endsOn: shiftDay(day, 1),
    }

    try {
      const result = await getCalendarBaseData(range)
      const decryptedLists = await Promise.all(result.lists.map(async (list) => ({
        ...list,
        title: await decryptString(list.title, masterKey),
        emoji: list.emoji
          ? await decryptString(list.emoji, masterKey)
          : list.emoji,
      })))
      const [blocks, dueTasks, events, categories] = await Promise.all([
        decryptBlocks(result.scheduledTasks, masterKey, decryptedLists, result.categories),
        Promise.all(result.dueTasks.map((task) => decryptTask(task, masterKey))),
        decryptEvents(result.events, masterKey),
        Promise.all(result.categories.map(async category => ({
          ...category,
          title: await decryptString(category.title, masterKey),
        }))),
      ])
      if (request === generation.current) {
        setLoaded(current => ({ day, lists: decryptedLists, blocks: current.day === day
          ? [...blocks.filter(block => !pending.current.has(block.task_id)), ...current.blocks.filter(block => pending.current.has(block.task_id))]
          : blocks, dueTasks, events, categories, attention: current.day === day ? current.attention : [] }))
        setError(null)
        setLoading(false)
      }

      void getNeedsAttention({ today: day, now: new Date().toISOString() })
        .then((items) => decryptAttention(items, masterKey))
        .then((attention) => {
          if (request === generation.current) {
            setLoaded((current) => ({ ...current, attention }))
          }
        })
        .catch((cause) => {
          if (request === generation.current) {
            setError(cause instanceof Error ? cause.message : 'Agenda attention items could not be loaded.')
          }
        })

      // Recurrence expansion can involve several database writes. Keep it off
      // the critical paint path and replace the schedule once it is ready.
      void getRecurringCalendarData(range)
        .then(async (recurring) => {
          const recurringBlocks = await decryptBlocks(recurring.scheduledTasks, masterKey, decryptedLists, categories)
          if (request === generation.current) {
            setLoaded((current) => ({
              ...current,
              blocks: current.day === day
                ? [
                    ...recurringBlocks.filter(block => !pending.current.has(block.task_id)),
                    ...current.blocks.filter(block => pending.current.has(block.task_id)),
                  ]
                : recurringBlocks,
            }))
          }
        })
        .catch((cause) => {
          if (request === generation.current) {
            setError(cause instanceof Error ? cause.message : 'Recurring agenda tasks could not be loaded.')
          }
        })
    } catch (cause) {
      if (request === generation.current) {
        setError(cause instanceof Error ? cause.message : 'Agenda could not be loaded.')
        setLoading(false)
      }
    }
  }, [day, masterKey])
  const latestReload = useRef(reload)
  useEffect(() => { latestReload.current = reload }, [reload])

  useEffect(() => {
    const timeout = setTimeout(() => { if (open && plannerAvailable) void reload() }, 0)
    return () => { clearTimeout(timeout); invalidate() }
  }, [open, plannerAvailable, reload, invalidate])
  useEffect(() => {
    const changed = () => { router.refresh(); if (open && plannerAvailable) void reload() }
    const tasksChanged = (event: Event) => {
      const change = taskVisualMutationFromEvent(event)
      if (!change) {
        changed()
        return
      }
      generation.current++
      setLoading(false)
      setLoaded((current) => ({
        ...current,
        dueTasks: change.occurrenceId || (change.operation === 'upsert' && !change.task?.due_date
          && !current.dueTasks.some(task => task.id === change.taskId))
          ? current.dueTasks
          : applyTaskMutationToTasks(current.dueTasks, change, current.lists)
            .filter(task => Boolean(task.due_date)),
        blocks: applyTaskMutationToBlocks(current.blocks, change, current.lists),
        attention: change.operation === 'delete'
          ? current.attention.filter(item => item.task.id !== change.taskId)
          : current.attention.map((item) => ({
          ...item,
          task: change.occurrenceId ? item.task : applyTaskVisualMutation(item.task, change, current.lists),
        })),
      }))
      if (!change.phase) changed()
    }
    const eventsChanged = (event: Event) => {
      const change = eventVisualMutationFromEvent(event)
      if (!change) {
        changed()
        return
      }
      generation.current++
      setLoading(false)
      setLoaded((current) => ({
        ...current,
        events: applyEventMutationToEvents(current.events, change, current.lists),
      }))
      if (!change.phase) changed()
    }
    const listsChanged = (event: Event) => {
      const change = listMutationFromEvent(event)
      if (!change) {
        changed()
        return
      }
      setLoaded((current) => ({
        ...current,
        lists: current.lists.map((list) => applyListMutationToList(list, change)),
        dueTasks: current.dueTasks.map((task) => applyListMutationToTask(task, change)),
        blocks: current.blocks.map((block) => ({
          ...block,
          task: applyListMutationToTask(block.task, change),
        })),
        events: current.events.map((item) => applyListMutationToEvent(item, change)),
        attention: current.attention.map((item) => ({
          ...item,
          task: applyListMutationToTask(item.task, change),
        })),
      }))
      if (!change.phase) changed()
    }
    const categoriesChanged = (event: Event) => {
      const change = categoryVisualMutationFromEvent(event)
      if (!change) {
        changed()
        return
      }
      setLoaded((current) => ({
        ...current,
        categories: current.categories.map((category) => applyCategoryMutationToCategory(category, change)),
        dueTasks: current.dueTasks.map((task) => applyCategoryMutationToTask(task, change)),
        blocks: current.blocks.map((block) => ({ ...block, task: applyCategoryMutationToTask(block.task, change) })),
        events: current.events.map((item) => applyCategoryMutationToEvent(item, change)),
        attention: current.attention.map((item) => ({ ...item, task: applyCategoryMutationToTask(item.task, change) })),
      }))
      if (!change.phase) changed()
    }
    const organizationChanged = (event: Event) => {
      const change = taskOrganizationChangeFromEvent(event)
      if (!change) return

      generation.current++
      setLoading(false)
      setLoaded((current) => ({
        ...current,
        dueTasks: current.dueTasks.map((task) =>
          applyTaskOrganizationChange(task, current.lists, change),
        ),
        blocks: current.blocks.map((block) => ({
          ...block,
          task: applyTaskOrganizationChange(
            block.task,
            current.lists,
            change,
          ),
        })),
      }))
    }
    const planTimeChanged = (event: Event) => {
      const change = planTimeMutationFromEvent(event)
      if (change) {
        generation.current++
        setLoading(false)
        setLoaded(current => ({ ...current, blocks: applyPlanTimeMutation(current.blocks, change) }))
        if (!change.phase && change.origin !== 'agenda' && open && plannerAvailable) void reload()
        return
      }
      if (open && plannerAvailable && planTimeChangeOrigin(event) !== 'agenda') void reload()
    }
    window.addEventListener(TASKS_CHANGED, tasksChanged)
    window.addEventListener(EVENTS_CHANGED, eventsChanged)
    window.addEventListener(LISTS_CHANGED, listsChanged)
    window.addEventListener(CATEGORIES_CHANGED, categoriesChanged)
    window.addEventListener(TASK_ORGANIZATION_CHANGED, organizationChanged)
    window.addEventListener(PLAN_TIME_CHANGED, planTimeChanged)
    return () => {
      window.removeEventListener(TASKS_CHANGED, tasksChanged)
      window.removeEventListener(EVENTS_CHANGED, eventsChanged)
      window.removeEventListener(LISTS_CHANGED, listsChanged)
      window.removeEventListener(CATEGORIES_CHANGED, categoriesChanged)
      window.removeEventListener(
        TASK_ORGANIZATION_CHANGED,
        organizationChanged,
      )
      window.removeEventListener(PLAN_TIME_CHANGED, planTimeChanged)
    }
  }, [open, plannerAvailable, reload, router])

  const setTaskBusy = useCallback((taskId: string, isBusy: boolean) => {
    if (isBusy) pending.current.add(taskId)
    else pending.current.delete(taskId)
    setBusy(new Set(pending.current))
  }, [])

  async function save(task: TaskWithList, start: number, end: number | null, sessionId?: string) {
    const normalizedEnd = end ?? start + AGENDA_SLOT_MINUTES * MINUTE
    if (
      !Number.isFinite(start) ||
      !Number.isFinite(normalizedEnd) ||
      normalizedEnd - start < SLOT_MINUTES * MINUTE
    ) {
      toast.error('Choose valid times at least 15 minutes apart.')
      return false
    }
    const starts_at = new Date(start).toISOString()
    const ends_at = new Date(normalizedEnd).toISOString()
    const optimisticId = sessionId ?? crypto.randomUUID()
    const isPendingCreate = sessionId ? pendingSchedules.current.has(sessionId) : false
    const previous = sessionId ? loaded.blocks.find(block => blockKey(block) === sessionId) ?? null : null
    const optimistic: AgendaBlock = {
      id: optimisticId,
      task_id: task.id,
      user_id: task.user_id,
      starts_at,
      ends_at,
      status: 'scheduled',
      task,
    }
    pendingSchedules.current.set(optimisticId, optimistic)
    setTaskBusy(task.id, true)
    generation.current++
    setLoaded(current => ({
      ...current,
      blocks: [
        ...current.blocks.filter(block => blockKey(block) !== optimisticId),
        optimistic,
      ],
    }))
    notifyPlanTimeChanged('agenda', { action: 'upsert', taskId: task.id, block: optimistic, phase: 'optimistic' })
    try {
      await clientMutationQueue.enqueue(`task:${task.id}`, {
        rollback: () => {
          if (previous) pendingSchedules.current.set(optimisticId, previous)
          else pendingSchedules.current.delete(optimisticId)
          setLoaded(current => ({
            ...current,
            blocks: [
              ...current.blocks.filter(block => blockKey(block) !== optimisticId),
              ...(previous && current.day === loaded.day ? [previous] : []),
            ],
          }))
          notifyPlanTimeChanged('agenda', { action: 'remove', taskId: task.id, blockId: optimisticId, phase: 'rollback' })
          if (previous) notifyPlanTimeChanged('agenda', { action: 'upsert', taskId: task.id, block: previous, phase: 'rollback' })
        },
        persist: async () => {
          const saved = await saveTimeBlock(task.id, starts_at, ends_at,
            isPendingCreate ? undefined : sessionId,
            undefined,
            false,
            5,
            sessionId && !isPendingCreate ? undefined : optimisticId)
          const persisted = { ...optimistic, id: saved.id, status: saved.status }
          if (pendingSchedules.current.get(optimisticId) !== optimistic) return
          pendingSchedules.current.delete(optimisticId)
          setLoaded(current => ({
            ...current,
            blocks: [
              ...current.blocks.filter(block => blockKey(block) !== optimisticId),
              persisted,
            ],
          }))
          notifyPlanTimeChanged('agenda', { action: 'upsert', taskId: task.id, block: persisted, phase: 'committed' })
        },
        onFailure: cause => toast.error(cause instanceof Error ? cause.message : 'Schedule was not saved.'),
        fields: ['planTime'],
      })
      return true
    } finally {
      if (clientMutationQueue.pending(`task:${task.id}`) === 0) {
        pendingSchedules.current.delete(optimisticId)
        setTaskBusy(task.id, false)
      }
    }
  }
  async function remove(taskId: string, sessionId: string) {
    if (pending.current.has(taskId)) return false
    const previous = loaded.blocks.find(block => blockKey(block) === sessionId) ?? null
    if (!previous) return true
    pending.current.add(taskId)
    setBusy(new Set(pending.current))
    generation.current++
    setLoaded(current => ({ ...current, blocks: current.blocks.filter(block => blockKey(block) !== sessionId) }))
    notifyPlanTimeChanged('agenda', { action: 'remove', taskId, blockId: sessionId, phase: 'optimistic' })
    try {
      await removeTimeBlock(sessionId)
      notifyPlanTimeChanged('agenda', { action: 'remove', taskId, blockId: sessionId, phase: 'committed' })
      return true
    } catch (cause) {
      setLoaded(current => ({ ...current, blocks: [...current.blocks.filter(block => blockKey(block) !== sessionId), previous] }))
      notifyPlanTimeChanged('agenda', { action: 'upsert', taskId, block: previous, phase: 'rollback' })
      toast.error(cause instanceof Error ? cause.message : 'Schedule was not removed.')
      return false
    } finally {
      pending.current.delete(taskId)
      setBusy(new Set(pending.current))
    }
  }
  async function removeTask(taskId: string) {
    if (pending.current.has(taskId)) return false

    const previousBlocks = loaded.blocks
    const previousDueTasks = loaded.dueTasks
    const previousAttention = loaded.attention
    const previousTask = previousBlocks.find(block => block.task_id === taskId)?.task
      ?? previousDueTasks.find(task => task.id === taskId)
      ?? previousAttention.find(item => item.task.id === taskId)?.task
    pending.current.add(taskId)
    setBusy(new Set(pending.current))
    generation.current++
    setLoaded(current => ({
      ...current,
      blocks: current.blocks.filter(block => block.task_id !== taskId),
      dueTasks: current.dueTasks.filter(task => task.id !== taskId),
      attention: current.attention.filter(item => item.task.id !== taskId),
    }))
    notifyTasksChanged({ taskId, operation: 'delete', phase: 'optimistic' })

    try {
      await deleteTaskAction(taskId)
      notifyTasksChanged({ taskId, operation: 'delete', phase: 'committed' })
      return true
    } catch (cause) {
      setLoaded(current => ({
        ...current,
        blocks: previousBlocks,
        dueTasks: previousDueTasks,
        attention: previousAttention,
      }))
      if (previousTask) notifyTasksChanged({ taskId, operation: 'upsert', task: previousTask, phase: 'rollback' })
      for (const block of previousBlocks.filter(block => block.task_id === taskId)) {
        notifyPlanTimeChanged('agenda', { action: 'upsert', taskId, block, phase: 'rollback' })
      }
      toast.error(cause instanceof Error ? cause.message : 'Task was not deleted.')
      return false
    } finally {
      pending.current.delete(taskId)
      setBusy(new Set(pending.current))
    }
  }
  async function skip(taskId: string, sessionId: string, skipped: boolean) {
    if (pending.current.has(taskId)) return false
    const previous = loaded.blocks.find(block => blockKey(block) === sessionId) ?? null
    if (!previous) return false
    pending.current.add(taskId)
    setBusy(new Set(pending.current))
    generation.current++
    const optimistic = { ...previous, status: skipped ? 'skipped' as const : 'scheduled' as const }
    setLoaded(current => ({
      ...current,
      blocks: current.blocks.map(block => blockKey(block) === sessionId ? optimistic : block),
    }))
    notifyPlanTimeChanged('agenda', { action: 'upsert', taskId, block: optimistic, phase: 'optimistic' })
    try {
      if (skipped) await skipTimeBlock(sessionId)
      else await restoreTimeBlock(sessionId)
      notifyPlanTimeChanged('agenda', { action: 'upsert', taskId, block: optimistic, phase: 'committed' })
      return true
    } catch (cause) {
      setLoaded(current => ({ ...current, blocks: current.blocks.map(block => blockKey(block) === sessionId ? previous : block) }))
      notifyPlanTimeChanged('agenda', { action: 'upsert', taskId, block: previous, phase: 'rollback' })
      toast.error(cause instanceof Error ? cause.message : 'Session state was not saved.')
      return false
    } finally {
      pending.current.delete(taskId)
      setBusy(new Set(pending.current))
    }
  }
  async function complete(task: TaskWithList, occurrenceId?: string | null) {
    const completed = !task.completed
    const optimisticPatch = occurrenceId ? { completed } : { completed, ...(completed ? { focused: false } : {}) }
    const change = { taskId: task.id, occurrenceId: occurrenceId ?? undefined, patch: optimisticPatch }
    const applyLocal = (patch: Partial<TaskWithList>) => setLoaded(current => ({
      ...current,
      dueTasks: occurrenceId
        ? current.dueTasks
        : current.dueTasks.map(candidate => candidate.id === task.id ? { ...candidate, ...patch } : candidate),
      blocks: current.blocks.map(block => block.task_id === task.id && (!occurrenceId || block.occurrence_id === occurrenceId)
        ? { ...block, task: { ...block.task, ...patch } }
        : block),
    }))
    setTaskBusy(task.id, true)
    notifyTasksChanged({ ...change, phase: 'optimistic' })
    void clientMutationQueue.enqueue(`task:${task.id}`, {
      rollback: () => {
        const previousPatch = occurrenceId ? { completed: task.completed } : { completed: task.completed, focused: task.focused }
        applyLocal(previousPatch)
        notifyTasksChanged({ ...change, patch: previousPatch, phase: 'rollback' })
      },
      persist: async () => {
        const result = occurrenceId ? null : await updateTaskCompletedAction(task.id, completed, localDateKey())
        if (occurrenceId) await updateTaskOccurrenceCompleted(occurrenceId, completed)
        const finalCompleted = result?.recurring ? result.taskCompleted : completed
        const finalPatch = occurrenceId ? { completed } : { completed: finalCompleted, ...(finalCompleted ? { focused: false } : {}) }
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
  }
  async function create(input: QuickCreateInput) {
    const endsAt = input.endsAt ?? new Date(input.startsAt.getTime() + AGENDA_SLOT_MINUTES * MINUTE)
    if (
      !masterKey ||
      loaded.day !== day ||
      !isSingleDayTimedRange(input.startsAt, endsAt)
    ) {
      toast.error('Unlock your vault and choose a valid time range.')
      return false
    }

    const taskId = input.taskId
    const blockId = input.blockId
    const selectedList = loaded.lists.find(list => list.id === input.listId) ?? null
    const optimisticTask: TaskWithList = {
      id: taskId,
      user_id:
        loaded.lists[0]?.user_id ??
        loaded.blocks[0]?.user_id ??
        loaded.dueTasks[0]?.user_id ??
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

    setTaskBusy(taskId, true)
    setLoaded(current => ({
      ...current,
      blocks: [...current.blocks.filter(block => block.id !== blockId), optimisticBlock],
    }))
    notifyTasksChanged({ taskId, operation: 'upsert', task: optimisticTask, phase: 'optimistic' })
    notifyPlanTimeChanged('agenda', { action: 'upsert', taskId, block: optimisticBlock, phase: 'optimistic' })
    let persisted = false
    await clientMutationQueue.enqueue(`task:${taskId}`, {
      rollback: () => {
        notifyPlanTimeChanged('agenda', { action: 'remove', taskId, blockId, phase: 'rollback' })
        notifyTasksChanged({ taskId, operation: 'delete', phase: 'rollback' })
      },
      persist: async () => {
        const encryptedTitle = await encryptString(input.title, masterKey)
        const savedTask = await createTaskAction({
          id: taskId,
          title: encryptedTitle,
          notes: '',
          listId: input.listId,
          categoryId: null,
          dueDate: null,
          dueTime: null,
          focused: false,
        })
        persisted = true
        const localTask = { ...savedTask, title: input.title, notes: '', list: selectedList }
        const savedBlock = { ...optimisticBlock, task: localTask, user_id: savedTask.user_id }
        notifyTasksChanged({ taskId, operation: 'upsert', task: localTask, phase: 'committed' })
        try {
          const savedSession = await saveTimeBlock(taskId, savedBlock.starts_at, savedBlock.ends_at, undefined, undefined, false, 5, blockId)
          const persistedBlock = { ...savedBlock, id: savedSession.id, status: savedSession.status }
          notifyPlanTimeChanged('agenda', { action: 'upsert', taskId, block: persistedBlock, phase: 'committed' })
          const bounds = dayBounds(day)
          if (!isCreatedScheduleVisible(persistedBlock, {
            startsAt: new Date(bounds.start).toISOString(),
            endsAt: new Date(bounds.end).toISOString(),
          })) showTaskCreatedToast(localTask, loaded.lists)
          toast.success('Task scheduled')
        } catch {
          notifyPlanTimeChanged('agenda', { action: 'remove', taskId, blockId, phase: 'rollback' })
          toast.error('Task was created, but its time could not be saved. It is in Unscheduled.')
        }
      },
      onFailure: cause => toast.error(cause instanceof Error ? cause.message : "Couldn't create scheduled task. Try again."),
    }).finally(() => {
      if (clientMutationQueue.pending(`task:${taskId}`) === 0) setTaskBusy(taskId, false)
    })
    return persisted
  }
  function proposal(event: DragOverEvent | DragEndEvent) {
    const source = event.active.data.current as AgendaDrag | undefined
    const target = event.over?.data.current
    if (!source || dragIntent(source, target) !== 'schedule') return null
    const slotStart = Number(target!.instant)
    const persistedDuration = source.block?.ends_at
      ? Date.parse(source.block.ends_at) - Date.parse(source.block.starts_at)
      : null
    const durationForClamp = source.kind === 'agenda-resize'
      ? SLOT_MINUTES
      : persistedDuration === null
        ? AGENDA_SLOT_MINUTES
        : Math.max(SLOT_MINUTES, Math.ceil(persistedDuration / MINUTE))
    const initialPointerY = dragPointerY(event.activatorEvent)
    const overRect = event.over?.rect
    const laneMinutes = AGENDA_SLOT_MINUTES
    const laneOffset = initialPointerY !== null && overRect && overRect.height > 0
      ? Math.max(0, Math.min(laneMinutes, ((initialPointerY + event.delta.y - overRect.top) / overRect.height) * laneMinutes))
      : 0
    const instant = snapInstant(
      day,
      (slotStart - dayBounds(day).start) / MINUTE + laneOffset,
      CALENDAR_SNAP_MINUTES,
      durationForClamp,
    )
    if (source.kind === 'agenda-resize' && source.block) {
      const start = Date.parse(source.block.starts_at)
      const end = Math.max(start + 15 * MINUTE, instant + 15 * MINUTE)
      return { task: source.task, sessionId: source.block.id, start, end, persistedEnd: end }
    }
    const displayDuration = persistedDuration ?? AGENDA_SLOT_MINUTES * MINUTE
    return {
      task: source.task,
      sessionId: source.block?.id,
      start: instant,
      end: instant + displayDuration,
      persistedEnd: instant + displayDuration,
    }
  }
  function finishDrag(event: DragEndEvent) {
    const next = proposal(event)
    const source = event.active.data.current as AgendaDrag | undefined
    const target = event.over?.data.current as { kind?: string; categoryId?: string | null; listId?: string | null } | undefined

    if (source?.kind === 'task' && target?.kind === 'list-target' && source.task.list_id !== target.listId) {
      const task = source.task
      const listId = target.listId ?? null
      const list = loaded.lists.find(candidate => candidate.id === listId) ?? null
      const nextTask: TaskWithList = { ...task, list_id: listId, category_id: null, list, category: null }
      notifyTaskOrganizationChanged({ taskId: task.id, listId, categoryId: null })
      notifyTasksChanged({ taskId: task.id, operation: 'upsert', task: nextTask, phase: 'optimistic' })
      void clientMutationQueue.enqueue(`task:${task.id}`, {
        rollback: () => {
          notifyTaskOrganizationChanged({ taskId: task.id, listId: task.list_id, categoryId: task.category_id ?? null })
          notifyTasksChanged({ taskId: task.id, operation: 'upsert', task, phase: 'rollback' })
        },
        persist: async () => {
          await moveTaskAction(task.id, listId, null)
          notifyTaskOrganizationChanged({ taskId: task.id, listId, categoryId: null })
          notifyTasksChanged({ taskId: task.id, patch: { list_id: listId, category_id: null }, phase: 'committed' })
          toast.success(listId ? 'Task moved to list' : 'Task moved to Inbox')
        },
        onFailure: cause => toast.error(cause instanceof Error ? cause.message : 'Task could not be moved.'),
        fields: ['list_id', 'category_id'],
      })
    } else if (source?.kind === 'task' && source.changeCategory &&
      (target?.kind === 'task-category' || target?.kind === 'task') &&
      source.categoryId !== (target.categoryId ?? null)) {
      void source.changeCategory(source.task.id, target.categoryId ?? null).catch(error => {
        toast.error(error instanceof Error ? error.message : 'Category was not changed.')
      })
    } else if (next) {
      void save(next.task, next.start, next.persistedEnd, next.sessionId)
    } else if (source && dragIntent(source, target) === 'reorder' && event.over) {
      source.reorder?.(source.task.id, String(event.over.id))
    }
    setDrag(null); setPreview(null)
  }

  return <AgendaContext.Provider value={{ open, setOpen, day, setDay, blocks: loaded.day === day ? loaded.blocks : [], dueTasks: loaded.day === day ? loaded.dueTasks : [], events: loaded.day === day ? loaded.events : [], attention: loaded.attention, lists: loaded.lists, categories: loaded.categories, loading: loading || (loaded.day !== day && !error), error, reload, save, remove, removeTask, skip, complete, create, busy, preview }}>
    <DndContext sensors={sensors} collisionDetection={args => {
      // Pointer drags must actually enter a target; keyboard drags use nearest target.
      const candidates = args.droppableContainers.filter(container => {
        const source = args.active.data.current
        const target = container.data.current
        return dragIntent(source ?? {}, target) !== 'none' ||
          (source?.kind === 'task' && target?.kind === 'list-target' && source.task?.list_id !== target.listId)
      })
      return args.pointerCoordinates ? pointerWithin({ ...args, droppableContainers: candidates }) : closestCenter({ ...args, droppableContainers: candidates })
    }} onDragStart={event => {
      const source = event.active.data.current as AgendaDrag
      setDrag(source)
    }} onDragOver={event => setPreview(proposal(event))} onDragEnd={finishDrag} onDragCancel={() => { setDrag(null); setPreview(null) }}>
      <div className="flex h-dvh min-w-0 overflow-hidden">
        <main className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background selection:bg-primary selection:text-primary-foreground">{children}</main>
        {plannerAvailable ? <AgendaPanel /> : null}
      </div>
      <DragOverlay dropAnimation={null}>{drag && <div className="max-w-60 rounded-lg border bg-background p-3 text-sm shadow-lg"><p className="truncate font-medium">{drag.task.title}</p>{preview ? <p className="text-xs text-muted-foreground">{timeLabel(preview.start, calendarPreferences.timeFormat)} – {timeLabel(preview.end, calendarPreferences.timeFormat)}</p> : drag.kind === 'task' ? <p className="text-xs text-muted-foreground">Drop on a time slot to schedule</p> : null}</div>}</DragOverlay>
    </DndContext>
  </AgendaContext.Provider>
}

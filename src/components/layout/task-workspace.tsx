'use client'

import { CalendarEventWithList, Category, List, TaskWithList } from '@/types'
import type { ListColor } from '@/lib/list-colors'
import {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useId,
  type ReactNode,
  useRef,
  useState,
} from 'react'
import TaskList from '../lists/task-list'
import TaskBoard from '../boards/task-board'
import {
  TASK_ORGANIZATION_CHANGED,
  TASKS_CHANGED,
  notifyTasksChanged,
  reorderTasks,
  notifyTaskOrganizationChanged,
  taskVisualMutationFromEvent,
  taskOrganizationChangeFromEvent,
} from '../tasks/mutations'
import {
  deleteTask as deleteTaskAction,
  moveTask as moveTaskAction,
  changeTaskCategory as changeTaskCategoryAction,
  renameTask as renameTaskAction,
  updateTaskCompleted as updateTaskCompletedAction,
  updateTaskDueDate as updateTaskDueDateAction,
  updateTaskNotes as updateTaskNotesAction,
} from '../tasks/actions'
import { clientMutationQueue } from '@/lib/client-mutation-queue'
import { getTasks } from '../tasks/queries'
import { getListEvents, getListTasks, getUserLists } from '../lists/queries'
import { Skeleton } from '../ui/skeleton'
import { usePathname, useRouter } from 'next/navigation'
import Link from 'next/link'
import { ArrowLeft, ChevronDown, Inbox, ListFilter, PanelLeft, PanelLeftClose } from 'lucide-react'
import { useDndMonitor, useDroppable } from '@dnd-kit/core'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { toast } from 'sonner'
import CollapsiblePageHeader from './header/collapsible-page-header'
import HeaderViewToggle from './header/header-view-toggle'
import { useE2EE } from '@/components/e2ee/e2ee-provider'
import { decryptString, encryptString } from '@/lib/crypto/e2ee'
import { arrayMove } from '@dnd-kit/sortable'
import TaskSortSelect from '../lists/task-sort-select'
import { SidebarTrigger } from '../ui/sidebar'
import { waitForTaskExit } from '../tasks/task-item/task-item'
import {
  isTaskSortOption,
  sortTasks,
  type TaskSortOption,
} from '../lists/task-sorting'
import {
  createCategory,
  deleteCategory,
  renameCategory,
  reorderCategories,
} from '../categories/actions'
import CreateTaskButton from '../tasks/create-task/create-task-button'
import CreateTaskAction from '../tasks/create-task/create-task-action'
import AgendaToggle from '@/components/agenda/agenda-toggle'
import { ListEmoji } from '../lists/list-emoji'
import listStyles from '@/components/lists/lists-experience.module.css'
import Header from './header/app-header'
import { applyTaskOrganizationChange } from '@/lib/tasks'
import type { TaskCreationView } from '@/lib/task-creation'
import { addCalendarDays, localDateKey } from '@/lib/today'
import EventList from '@/components/lists/event-list'
import { useIsMobile } from '@/hooks/use-mobile'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { TasksSidebar, taskViews } from '@/components/lists/tasks-sidebar'
import { InlineTaskCapture } from '@/components/lists/inline-task-capture'
import { getPendingCaptures } from '@/components/lists/quick-capture-mutations'
import { useCalendarPreferences } from '@/components/settings/calendar-preferences-provider'
import { RemindersPanel } from '@/components/reminders/reminders-panel'
import { useReminders } from '@/components/reminders/reminders-provider'
import { getWorkspaceSchedule } from '@/components/lists/workspace-schedule'
import {
  compareTaskGroups, decodeWorkspaceRows, projectTaskViews, taskCompletionGroup, taskGroupLabel, taskReorderPositions,
  taskListHref, taskSelectionKey, taskViewHref,
  type TaskView, type WorkspaceTiming,
} from '@/lib/tasks-workspace'
import { PLAN_TIME_CHANGED, planTimeMutationFromEvent } from '@/components/agenda/mutations'
import workspaceStyles from '@/components/lists/tasks-workspace.module.css'

import {
  EVENTS_CHANGED,
  eventVisualMutationFromEvent,
} from '@/components/events/mutations'
import {
  LISTS_CHANGED,
  listMutationFromEvent,
  notifyListsChanged,
} from '@/components/lists/mutations'
import {
  applyEventMutationToEvents,
  applyCategoryMutationToEvent,
  applyCategoryMutationToTask,
  applyCategoryMutationToCategory,
  applyListMutationToEvent,
  applyListMutationToList,
  applyListMutationToTask,
  applyTaskMutationToTasks,
  type TaskVisualMutation,
} from '@/lib/live-mutations'
import {
  CATEGORIES_CHANGED,
  categoryVisualMutationFromEvent,
  notifyCategoriesChanged,
} from '@/components/categories/mutations'

interface TaskWorkspaceProps {
  tasks: TaskWithList[]
  lists: List[]
  listId: string | null
  categories?: Category[]
  currentView: 'list' | 'board'
  headerTitle: string
  headerEmoji?: string | null
  events?: CalendarEventWithList[]
  workspaceView?: TaskView
  narrowOverview?: ReactNode
}

const EMPTY_CALENDAR_EVENTS: CalendarEventWithList[] = []
type ExitingTaskRow = { task: TaskWithList; index: number; scope: string; timing?: WorkspaceTiming }
const TASK_FILTERS = ['all', 'dated', 'undated', 'repeating', 'completed']

function compareManualOrder(a: TaskWithList, b: TaskWithList) {
  return a.position - b.position || (b.created_at ?? '').localeCompare(a.created_at ?? '')
}

function ListDropTarget({
  task,
  listId,
  title,
  emoji,
  onMove,
}: {
  task: TaskWithList | null
  listId: string | null
  title: string
  emoji?: string | null
  onMove: (task: TaskWithList, listId: string | null) => void
}) {
  const { isOver, setNodeRef } = useDroppable({
    id: `workspace-list-target:${listId ?? 'inbox'}`,
    data: { kind: 'list-target', listId },
    disabled: !task || task.list_id === listId,
  })

  return (
    <button
      ref={setNodeRef}
      type="button"
      className={listStyles.dropTarget}
      data-over={isOver || undefined}
      data-list-drop-target={listId ?? 'inbox'}
      aria-label={task ? `Move ${task.title} to ${title}` : `Drop a task in ${title}`}
      disabled={!task || task.list_id === listId}
      onClick={() => { if (task) onMove(task, listId) }}
    >
      {listId ? <ListEmoji emoji={emoji ?? null} className="text-base" /> : <Inbox aria-hidden="true" />}
      <span>{title}</span>
    </button>
  )
}

function ListDropTray({ lists }: { lists: List[] }) {
  const [task, setTask] = useState<TaskWithList | null>(null)

  useDndMonitor({
    onDragStart({ active }) {
      const data = active.data.current as { kind?: string; task?: TaskWithList } | undefined
      setTask(data?.kind === 'task' ? data.task ?? null : null)
    },
    onDragEnd() { setTask(null) },
    onDragCancel() { setTask(null) },
  })

  if (!task) return null
  const targets = lists.filter(list => list.id !== task.list_id)
  const showInbox = task.list_id !== null
  if (!targets.length && !showInbox) return null

  const move = (activeTask: TaskWithList, listId: string | null) => {
    const selectedList = lists.find(candidate => candidate.id === listId) ?? null
    const nextTask = { ...activeTask, list_id: listId, category_id: null, list: selectedList, category: null }
    notifyTaskOrganizationChanged({ taskId: activeTask.id, listId, categoryId: null })
    notifyTasksChanged({ taskId: activeTask.id, operation: 'upsert', task: nextTask, phase: 'optimistic' })
    void clientMutationQueue.enqueue(`task:${activeTask.id}`, {
      rollback: () => {
        notifyTaskOrganizationChanged({ taskId: activeTask.id, listId: activeTask.list_id, categoryId: activeTask.category_id ?? null })
        notifyTasksChanged({ taskId: activeTask.id, operation: 'upsert', task: activeTask, phase: 'rollback' })
      },
      persist: async () => {
        await moveTaskAction(activeTask.id, listId, null)
        notifyTaskOrganizationChanged({ taskId: activeTask.id, listId, categoryId: null })
        notifyTasksChanged({ taskId: activeTask.id, patch: { list_id: listId, category_id: null }, phase: 'committed' })
        toast.success(listId ? 'Task moved to list' : 'Task moved to Inbox')
      },
      onFailure: error => toast.error(error instanceof Error ? error.message : 'Task could not be moved.'),
      fields: ['list_id', 'category_id'],
    })
  }

  return (
    <div className={listStyles.dropTray} data-active role="group" aria-label={`Move ${task.title} to a list`}>
      <span className={listStyles.dropHint}>Move to</span>
      {showInbox ? <ListDropTarget task={task} listId={null} title="Inbox" onMove={move} /> : null}
      {targets.map(list => (
        <ListDropTarget key={list.id} task={task} listId={list.id} title={list.title} emoji={list.emoji} onMove={move} />
      ))}
    </div>
  )
}

function TaskWorkspaceSkeleton({ error, retry }: { error: boolean; retry: () => void }) {
  return (
    <div className="mx-auto w-full max-w-2xl px-5 py-8" aria-busy={!error}>
      {error ? (
        <div className="flex flex-wrap items-center gap-2">
          <p role="alert" className="text-sm">Encrypted tasks could not be opened.</p>
          <Button type="button" size="sm" variant="outline" onClick={retry}>Retry</Button>
        </div>
      ) : (
        <div role="status" aria-label="Loading encrypted tasks" className="space-y-3">
          <Skeleton className="mb-5 h-7 w-24 motion-reduce:animate-none" />
          <Skeleton className="h-8 w-full motion-reduce:animate-none" />
          <Skeleton className="h-8 w-full motion-reduce:animate-none" />
          <Skeleton className="h-8 w-4/5 motion-reduce:animate-none" />
        </div>
      )}
    </div>
  )
}

function decryptTasks(tasks: TaskWithList[], masterKey: Uint8Array) {
  const links = new Map<string, Promise<TaskWithList['list']>>()
  return decodeWorkspaceRows(tasks, async task => {
    let link: Promise<TaskWithList['list']> | undefined
    if (task.list) {
      const list = task.list
      link = links.get(list.id)
      if (!link) {
        link = (async () => ({
          ...list,
          title: await decryptString(list.title, masterKey),
          emoji: list.emoji ? await decryptString(list.emoji, masterKey) : list.emoji,
        }))().catch(() => null)
        links.set(list.id, link)
      }
    }
    return {
      ...task,
      title: await decryptString(task.title, masterKey),
      notes: task.notes ? await decryptString(task.notes, masterKey) : task.notes,
      list: link ? await link : null,
    }
  })
}

async function decryptLists(lists: List[], masterKey: Uint8Array) {
  return Promise.all(
    lists.map(async (list) => ({
      ...list,
      title: await decryptString(list.title, masterKey),
      emoji: list.emoji
        ? await decryptString(list.emoji, masterKey)
        : list.emoji,
    })),
  )
}

async function decryptCategories(
  categories: Category[],
  masterKey: Uint8Array,
) {
  return Promise.all(
    categories.map(async (category) => ({
      ...category,
      title: await decryptString(category.title, masterKey),
    })),
  )
}

async function decryptEvents(events: CalendarEventWithList[], masterKey: Uint8Array) {
  return Promise.all(events.map(async (event) => ({
    ...event,
    title: await decryptString(event.title, masterKey),
    description: event.description ? await decryptString(event.description, masterKey) : event.description,
    location: event.location ? await decryptString(event.location, masterKey) : event.location,
    list: event.list ? {
      ...event.list,
      title: await decryptString(event.list.title, masterKey),
      emoji: event.list.emoji ? await decryptString(event.list.emoji, masterKey) : event.list.emoji,
    } : null,
  })))
}

export default function TaskWorkspace({
  tasks,
  lists,
  listId,
  categories,
  currentView,
  headerTitle,
  headerEmoji,
  events,
  workspaceView,
  narrowOverview,
}: TaskWorkspaceProps) {
  const workspaceEvents = events ?? EMPTY_CALENDAR_EVENTS
  const [localView, setLocalView] = useState(currentView)
  const [previousView, setPreviousView] = useState(currentView)
  if (previousView !== currentView) {
    setPreviousView(currentView)
    setLocalView(currentView)
  }
  const isMobile = useIsMobile()
  const desktopWorkspace = Boolean(workspaceView && !isMobile)
  const activeView = workspaceView ?? 'inbox'
  const reminderView = !listId && activeView === 'reminders'
  const { reminders, openEditor, offline } = useReminders()
  const reminderCount = reminders.filter(reminder => !reminder.dismissed_at).length
  const loadTaskSchedule = desktopWorkspace && !reminderView
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false)
  const sidebarId = useId()
  const [filter, setFilter] = useState('all')
  const [now, setNow] = useState(Date.now)
  const day = localDateKey(new Date(now))
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone
  const [scheduleError, setScheduleError] = useState(false)
  const [schedule, setSchedule] = useState<Awaited<ReturnType<typeof getWorkspaceSchedule>> | null>(null)
  const [exitingRows, setExitingRows] = useState<Map<string, ExitingTaskRow>>(new Map())
  const [pendingCaptureIds, setPendingCaptureIds] = useState<ReadonlySet<string>>(new Set())
  const [pendingCompletionIds, setPendingCompletionIds] = useState<ReadonlySet<string>>(new Set())
  const completing = useRef(new Set<string>())
  const changesDuringDecrypt = useRef<TaskVisualMutation[] | null>(null)
  const { preferences } = useCalendarPreferences()
  const desktopRows = useRef<HTMLDivElement>(null)
  const listRefreshVersion = useRef(0)
  const [localTasks, setLocalTasks] = useState<TaskWithList[]>([])
  const [localLists, setLocalLists] = useState<List[]>([])
  const [localCategories, setLocalCategories] = useState<Category[]>([])
  const [localEvents, setLocalEvents] = useState<CalendarEventWithList[]>([])
  const [localHeaderTitle, setLocalHeaderTitle] = useState('')
  // Keep encrypted emoji ciphertext out of the first render until the vault
  // has decrypted the list data on the client.
  const [localHeaderEmoji, setLocalHeaderEmoji] = useState<string | null>(null)
  const [decryptedSource, setDecryptedSource] = useState<{
    tasks: TaskWithList[]
    lists: List[]
    categories?: Category[]
    events: CalendarEventWithList[]
    headerTitle: string
    headerEmoji?: string | null
  } | null>(null)
  const [decryptFailed, setDecryptFailed] = useState(false)
  const [decryptAttempt, setDecryptAttempt] = useState(0)
  const [unreadableTasks, setUnreadableTasks] = useState(0)
  const [savingOrder, setSavingOrder] = useState(false)
  const orderSave = useRef(false)
  const [sortOption, setSortOption] = useState<TaskSortOption>('manual')

  const { masterKey, userId } = useE2EE()
  const pathName = usePathname()
  const router = useRouter()
  const sortStorageKey = listId ? `planomy:list-sort:${listId}` : desktopWorkspace ? `planomy:tasks-sort:${userId}:${activeView}` : null
  const filterStorageKey = `planomy:tasks-filter:${userId}:${listId ?? activeView}`
  const collapseStorageKey = `planomy:tasks-sidebar:${userId}`
  const taskLoadVersion = useRef(0)
  const lastTaskRefresh = useRef(now)
  const loadCount = useRef(0)
  const staleLoadPending = useRef(false)
  const dataDecryptVersion = useRef(0)
  const listScrollRootRef = useRef<HTMLDivElement>(null)
  const taskView = pathName === '/completed' ? 'completed' : pathName === '/inbox' ? 'inbox' : 'all'
  const creationView: TaskCreationView = listId
    ? { type: 'list', listId }
    : desktopWorkspace && activeView === 'upcoming' ? { type: 'deadlines' }
        : { type: desktopWorkspace ? activeView === 'completed' ? 'completed' : 'inbox' : taskView }

  const refreshTasks = useCallback(async () => {
    if (!masterKey || !navigator.onLine) return

    lastTaskRefresh.current = Date.now()
    const request = ++taskLoadVersion.current
    loadCount.current++

    try {
      const nextTasks = workspaceView
        ? await getTasks('workspace')
        : listId ? await getListTasks(listId) : await getTasks(taskView)
      const [decryptedTasks, decryptedEvents] = await Promise.all([
        decryptTasks(nextTasks, masterKey),
        listId ? getListEvents(listId).then((value) => decryptEvents(value, masterKey)) : Promise.resolve([]),
      ])

      if (request === taskLoadVersion.current) {
        const captures = getPendingCaptures(userId)
        const ids = new Set(captures.map(task => task.id))
        setPendingCaptureIds(ids)
        setUnreadableTasks(decryptedTasks.unreadable)
        setLocalTasks([...decryptedTasks.values.filter(task => !ids.has(task.id)), ...captures])
        setLocalEvents(decryptedEvents)
      }
    } catch (error) {
      if (request === taskLoadVersion.current) {
        console.error('Failed to refresh task workspace', error)
        if (workspaceView) toast.error('Tasks could not be refreshed.', { id: 'tasks-refresh' })
      }
    } finally {
      loadCount.current = Math.max(0, loadCount.current - 1)
    }
  }, [listId, masterKey, taskView, userId, workspaceView])

  useEffect(() => {
    if (!desktopWorkspace) return
    function refreshOnFocus() {
      if (document.hidden || !navigator.onLine || loadCount.current || clientMutationQueue.pending() ||
          Date.now() - lastTaskRefresh.current < 15_000) return
      void refreshTasks()
    }
    window.addEventListener('focus', refreshOnFocus)
    document.addEventListener('visibilitychange', refreshOnFocus)
    return () => {
      window.removeEventListener('focus', refreshOnFocus)
      document.removeEventListener('visibilitychange', refreshOnFocus)
    }
  }, [desktopWorkspace, refreshTasks])

  const reconcileInFlightLoad = useCallback((phase?: 'optimistic' | 'committed' | 'rollback') => {
    if (!phase) return
    if (phase === 'optimistic') {
      if (loadCount.current > 0) {
        staleLoadPending.current = true
        taskLoadVersion.current++
      }
      return
    }
    if (staleLoadPending.current || loadCount.current > 0) {
      staleLoadPending.current = false
      void refreshTasks()
    }
  }, [refreshTasks])

  function patchTaskOptimistically(task: TaskWithList, patch: Partial<TaskWithList>, persist: () => Promise<unknown>) {
    const previous = Object.fromEntries(Object.keys(patch).map(key => [key, task[key as keyof TaskWithList]])) as Partial<TaskWithList>
    const change = { taskId: task.id, patch }
    notifyTasksChanged({ ...change, phase: 'optimistic' })
    void clientMutationQueue.enqueue(`task:${task.id}`, {
      rollback: () => notifyTasksChanged({ ...change, patch: previous, phase: 'rollback' }),
      persist: async () => {
        await persist()
        notifyTasksChanged({ ...change, phase: 'committed' })
      },
      onFailure: cause => toast.error(cause instanceof Error ? cause.message : 'Task changes could not be saved.'),
      fields: Object.keys(patch),
    })
  }

  useEffect(() => {
    const handleTasksChanged = (event: Event) => {
      const change = taskVisualMutationFromEvent(event)
      if (change) {
        if (!change.occurrenceId) changesDuringDecrypt.current?.push(change)
        const pending = getPendingCaptures(userId).some(task => task.id === change.taskId)
        setPendingCaptureIds(current => {
          if (current.has(change.taskId) === pending) return current
          const ids = new Set(current)
          if (pending) ids.add(change.taskId)
          else ids.delete(change.taskId)
          return ids
        })
        reconcileInFlightLoad(change.phase)
        setLocalTasks(current => {
          if (change.occurrenceId) return current
          if (workspaceView) return applyTaskMutationToTasks(current, change, localLists)
          if (change.operation === 'delete') return current.filter(task => task.id !== change.taskId)
          const exists = current.some(task => task.id === change.taskId)
          if (!exists && change.operation === 'upsert' && change.task) {
            const matches = listId
              ? change.task.list_id === listId
              : taskView === 'inbox'
                ? change.task.list_id === null
                : taskView === 'completed'
                  ? change.task.completed
                  : true
            if (!matches) return current
          }
          return applyTaskMutationToTasks(current, change, localLists).filter(task => {
            if (listId) return task.list_id === listId
            if (taskView === 'inbox') return task.list_id === null && !task.completed
            if (taskView === 'completed') return task.completed
            return !task.completed
          })
        })
        if (!change.phase) void refreshTasks()
        return
      }
      void refreshTasks()
    }
    const handleEventsChanged = (event: Event) => {
      const change = eventVisualMutationFromEvent(event)
      if (change) {
        reconcileInFlightLoad(change.phase)
        setLocalEvents((current) => applyEventMutationToEvents(current, change, localLists))
        if (!change.phase) void refreshTasks()
        return
      }
      void refreshTasks()
    }
    const handleListsChanged = (event: Event) => {
      const change = listMutationFromEvent(event)
      if (!change) {
        void refreshTasks()
        if (workspaceView && masterKey) {
          const request = ++listRefreshVersion.current
          void getUserLists().then(lists => decryptLists(lists, masterKey)).then(lists => {
            if (request === listRefreshVersion.current) setLocalLists(lists)
          }).catch(() => toast.error('Lists could not be refreshed.'))
        }
        return
      }

      if (change.phase === 'optimistic') listRefreshVersion.current++
      reconcileInFlightLoad(change.phase)
      setLocalLists((current) => current.map((list) => applyListMutationToList(list, change)))
      setLocalTasks((current) => current.map((task) => applyListMutationToTask(task, change)))
      setLocalEvents((current) => current.map((item) => applyListMutationToEvent(item, change)))
      if (listId === change.listId) {
        if (change.title !== undefined) setLocalHeaderTitle(change.title)
        if (change.emoji !== undefined) setLocalHeaderEmoji(change.emoji)
      }
      if (!change.phase) void refreshTasks()
    }
    const handleCategoriesChanged = (event: Event) => {
      const change = categoryVisualMutationFromEvent(event)
      if (!change) {
        void refreshTasks()
        return
      }
      reconcileInFlightLoad(change.phase)
      setLocalCategories((current) => current.map((category) => applyCategoryMutationToCategory(category, change)))
      setLocalTasks((current) => current.map((task) => applyCategoryMutationToTask(task, change)))
      setLocalEvents((current) => current.map((item) => applyCategoryMutationToEvent(item, change)))
      if (!change.phase) void refreshTasks()
    }
    const handleTaskOrganizationChanged = (event: Event) => {
      const change = taskOrganizationChangeFromEvent(event)
      if (!change) return

      taskLoadVersion.current++
      if (loadCount.current > 0) {
        staleLoadPending.current = false
        void refreshTasks()
      }
      setLocalTasks((current) => {
        const updated = current.map((task) =>
          applyTaskOrganizationChange(task, localLists, change),
        )
        return !workspaceView && pathName === '/inbox'
          ? updated.filter((task) => task.list_id === null)
          : updated
      })
    }

    window.addEventListener(TASKS_CHANGED, handleTasksChanged)
    window.addEventListener(EVENTS_CHANGED, handleEventsChanged)
    window.addEventListener(LISTS_CHANGED, handleListsChanged)
    window.addEventListener(CATEGORIES_CHANGED, handleCategoriesChanged)
    window.addEventListener(
      TASK_ORGANIZATION_CHANGED,
      handleTaskOrganizationChanged,
    )
    return () => {
      window.removeEventListener(TASKS_CHANGED, handleTasksChanged)
      window.removeEventListener(EVENTS_CHANGED, handleEventsChanged)
      window.removeEventListener(LISTS_CHANGED, handleListsChanged)
      window.removeEventListener(CATEGORIES_CHANGED, handleCategoriesChanged)
      window.removeEventListener(
        TASK_ORGANIZATION_CHANGED,
        handleTaskOrganizationChanged,
      )
    }
  }, [listId, localLists, masterKey, pathName, reconcileInFlightLoad, refreshTasks, taskView, userId, workspaceView])

  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        const savedSort = sortStorageKey && localStorage.getItem(sortStorageKey)
        const savedFilter = desktopWorkspace && localStorage.getItem(filterStorageKey)
        setSortOption(savedSort && isTaskSortOption(savedSort) ? savedSort : 'manual')
        setFilter(savedFilter && TASK_FILTERS.includes(savedFilter) && (savedFilter !== 'completed' || listId) ? savedFilter : 'all')
      } catch {
        setSortOption('manual')
        setFilter('all')
      }
    }, 0)
    return () => window.clearTimeout(timer)
  }, [desktopWorkspace, filterStorageKey, listId, sortStorageKey])

  useEffect(() => {
    if (!desktopWorkspace) return
    const timer = window.setTimeout(() => {
      try { setSidebarCollapsed(localStorage.getItem(collapseStorageKey) === 'true') } catch { /* optional preference */ }
    }, 0)
    return () => window.clearTimeout(timer)
  }, [collapseStorageKey, desktopWorkspace])

  const selectedList = localLists.find(list => list.id === listId)
  const canRememberSelection = !listId || Boolean(selectedList)
  const activeTitle = listId ? selectedList?.title ?? localHeaderTitle : taskViews[activeView].title
  const selectionHref = listId ? taskListHref(listId, currentView) : taskViewHref(activeView)

  useEffect(() => {
    if (!desktopWorkspace || !canRememberSelection) return
    try {
      sessionStorage.setItem(taskSelectionKey(userId), selectionHref)
    } catch {
      // Navigation still works when browser storage is unavailable.
    }
    if (desktopRows.current) desktopRows.current.scrollTop = 0
  }, [canRememberSelection, desktopWorkspace, selectionHref, userId])

  useEffect(() => {
    if (!desktopWorkspace) return
    const updateDay = () => setNow(Date.now())
    const timer = window.setInterval(updateDay, 30_000)
    document.addEventListener('visibilitychange', updateDay)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', updateDay)
    }
  }, [desktopWorkspace])

  useEffect(() => {
    if (!loadTaskSchedule) return
    const start = new Date(`${day}T00:00:00`).toISOString()
    const firstOccurrenceDay = addCalendarDays(day, -2)
    let version = 0
    function load() {
      const request = ++version
      if (!navigator.onLine) return
      void getWorkspaceSchedule(firstOccurrenceDay, start).then(next => {
        if (request === version) {
          setSchedule(next)
          setScheduleError(false)
        }
      }).catch(() => {
        if (request === version) setScheduleError(true)
      })
    }
    function onPlanChange(event: Event) {
      const phase = planTimeMutationFromEvent(event)?.phase
      if (!phase || phase === 'committed' || phase === 'rollback') load()
    }
    function onTaskChange(event: Event) {
      const change = taskVisualMutationFromEvent(event)
      if (!change || (change.occurrenceId && change.phase === 'committed') || (change.task?.recurrence_rule && change.phase === 'committed')) load()
    }
    function online() {
      load()
      notifyListsChanged()
    }
    load()
    window.addEventListener('online', online)
    window.addEventListener('focus', load)
    window.addEventListener(PLAN_TIME_CHANGED, onPlanChange)
    window.addEventListener(TASKS_CHANGED, onTaskChange)
    return () => {
      version++
      window.removeEventListener('online', online)
      window.removeEventListener('focus', load)
      window.removeEventListener(PLAN_TIME_CHANGED, onPlanChange)
      window.removeEventListener(TASKS_CHANGED, onTaskChange)
    }
  }, [day, loadTaskSchedule, timeZone])

  const { views, listCounts, upcoming, planned } = useMemo(
    () => projectTaskViews(localTasks, schedule, day, now),
    [localTasks, schedule, day, now],
  )
  const activeFilter = desktopWorkspace && localView === 'list' ? filter : 'all'
  const listCompleted = Boolean(listId && activeFilter === 'completed')
  const timing = !desktopWorkspace || listId ? null : activeView === 'upcoming' ? upcoming : null
  const groupedView = !desktopWorkspace ? null
    : listCompleted || (!listId && activeView === 'completed') ? 'completed'
      : !listId && activeView === 'upcoming' ? activeView : null
  const workspaceTasks = useMemo(() => {
    if (listId) return localTasks.filter(task => task.list_id === listId && task.completed === listCompleted)
    if (activeView === 'reminders') return []
    if (!workspaceView) return localTasks
    return views[desktopWorkspace ? activeView : taskView === 'completed' ? 'completed' : 'inbox']
  }, [activeView, desktopWorkspace, listCompleted, listId, localTasks, taskView, views, workspaceView])
  const matchesFilter = useCallback((task: TaskWithList) => {
    const timingDueDate = timing?.get(task.id)?.dueDate
    const dueDate = timingDueDate === undefined ? task.due_date : timingDueDate
    if (activeFilter === 'dated') return Boolean(dueDate)
    if (activeFilter === 'undated') return !dueDate
    if (activeFilter === 'repeating') return Boolean(task.recurrence_rule)
    if (activeFilter === 'completed') return task.completed
    return true
  }, [activeFilter, timing])
  const filteredTasks = useMemo(() => workspaceTasks.filter(matchesFilter), [workspaceTasks, matchesFilter])
  const rowScope = `${selectionHref}:${activeFilter}:${sortOption}`
  const displayedTasks = useMemo(() => {
    let ordered = sortOption === 'manual'
      ? [...filteredTasks].sort((a, b) => {
        if (groupedView === 'completed') return (b.completed_at ?? '').localeCompare(a.completed_at ?? '')
        if (timing) return (timing.get(a.id)?.instant ?? Infinity) - (timing.get(b.id)?.instant ?? Infinity) || compareManualOrder(a, b)
        return compareManualOrder(a, b)
      })
      : sortTasks(filteredTasks, sortOption)
    if (timing && sortOption.startsWith('due-date')) {
      const originals = new Map(filteredTasks.map(task => [task.id, task]))
      const projected = filteredTasks.map(task => {
        const due = timing.get(task.id)
        return due?.dueDate === undefined ? task : { ...task, due_date: due.dueDate, due_time: due.dueTime ?? null }
      })
      ordered = sortTasks(projected, sortOption).map(task => originals.get(task.id)!)
    }
    const ids = new Set(ordered.map(task => task.id))
    const exiting = [...exitingRows.values()].filter(row => row.scope === rowScope && !ids.has(row.task.id))
    for (const { task, index } of exiting.sort((a, b) => a.index - b.index)) ordered.splice(index, 0, task)
    return ordered
  }, [exitingRows, filteredTasks, groupedView, rowScope, sortOption, timing])
  const groups = useMemo(() => {
    if (!groupedView) return undefined
    const buckets = new Map<string, TaskWithList[]>()
    for (const task of displayedTasks) {
      const key = groupedView === 'completed' ? taskCompletionGroup(task)
        : timing?.get(task.id)?.group ?? exitingRows.get(task.id)?.timing?.group
      if (!key) continue
      const group = buckets.get(key)
      if (group) group.push(task)
      else buckets.set(key, [task])
    }
    return [...buckets].sort(([a], [b]) => compareTaskGroups(a, b, groupedView))
      .map(([key, tasks]) => ({ key, title: taskGroupLabel(key, day), tasks }))
  }, [day, displayedTasks, exitingRows, groupedView, timing])
  const rowPath = listCompleted ? '/completed' : desktopWorkspace && !listId
    ? activeView === 'completed' ? '/completed' : activeView === 'inbox' ? '/inbox' : '/lists'
    : pathName
  const canReorderTasks = !offline && !savingOrder && pendingCaptureIds.size === 0 && sortOption === 'manual' && activeFilter === 'all' &&
    (rowPath === '/inbox' || Boolean(listId))

  function handleSortChange(nextSortOption: TaskSortOption) {
    setSortOption(nextSortOption)
    if (sortStorageKey) {
      try { localStorage.setItem(sortStorageKey, nextSortOption) } catch { /* optional preference */ }
    }
  }

  useEffect(() => {
    if (!masterKey) return

    const unlockedMasterKey = masterKey
    let isCancelled = false
    const request = ++dataDecryptVersion.current
    const changes: TaskVisualMutation[] = []
    changesDuringDecrypt.current = changes

    async function decryptLoadedData() {
      const [decryptedTasks, decryptedLists, decryptedCategories, decryptedEvents] =
        await Promise.all([
          decryptTasks(tasks, unlockedMasterKey),
          decryptLists(lists, unlockedMasterKey),
          decryptCategories(categories ?? [], unlockedMasterKey),
          decryptEvents(workspaceEvents, unlockedMasterKey),
        ])

      const decryptedHeaderTitle = await decryptString(headerTitle, unlockedMasterKey)
      const decryptedHeaderEmoji = headerEmoji
        ? await decryptString(headerEmoji, unlockedMasterKey)
        : null

      if (!isCancelled && request === dataDecryptVersion.current) {
        const captures = getPendingCaptures(userId)
        const ids = new Set(captures.map(task => task.id))
        const merged = [...decryptedTasks.values.filter(task => !ids.has(task.id)), ...captures]
        setUnreadableTasks(decryptedTasks.unreadable)
        setPendingCaptureIds(ids)
        setLocalTasks(changes.reduce((current, change) => applyTaskMutationToTasks(current, change, decryptedLists), merged))
        setLocalLists(decryptedLists)
        setLocalCategories(decryptedCategories)
        setLocalEvents(decryptedEvents)
        setLocalHeaderTitle(decryptedHeaderTitle)
        setLocalHeaderEmoji(decryptedHeaderEmoji)
        setDecryptedSource({
          tasks,
          lists,
          categories,
          events: workspaceEvents,
          headerTitle,
          headerEmoji,
        })
        setDecryptFailed(false)
        changesDuringDecrypt.current = null
      }
    }

    decryptLoadedData().catch((error) => {
      if (!isCancelled && request === dataDecryptVersion.current) {
        console.error('Failed to decrypt loaded data', error)
        setDecryptFailed(true)
        changesDuringDecrypt.current = null
      }
    })

    return () => {
      isCancelled = true
      if (changesDuringDecrypt.current === changes) changesDuringDecrypt.current = null
    }
  }, [workspaceEvents, masterKey, tasks, lists, categories, headerTitle, headerEmoji, userId, decryptAttempt])

  function removeExitingRow(taskId: string, expected?: ExitingTaskRow) {
    setExitingRows(current => {
      if (!current.has(taskId) || (expected && current.get(taskId) !== expected)) return current
      const next = new Map(current)
      next.delete(taskId)
      return next
    })
  }

  function releaseCompletion(taskId: string) {
    completing.current.delete(taskId)
    setPendingCompletionIds(new Set(completing.current))
  }

  function saveCompletion(task: TaskWithList, isCompleted: boolean, offerUndo: boolean) {
    const taskId = task.id
    if (completing.current.has(taskId)) return
    completing.current.add(taskId)
    setPendingCompletionIds(new Set(completing.current))

    const recurringCompletion = isCompleted && Boolean(task.recurrence_rule)
    const patch = {
      completed: recurringCompletion ? false : isCompleted,
      completed_at: isCompleted && !recurringCompletion ? new Date().toISOString() : null,
      ...(isCompleted && !recurringCompletion ? { focused: false } : {}),
    }
    const change = { taskId, patch }
    notifyTasksChanged({ ...change, phase: 'optimistic' })
    void clientMutationQueue.enqueue(`task:${taskId}`, {
      rollback: () => {
        removeExitingRow(taskId)
        notifyTasksChanged({ ...change, patch: { completed: task.completed, completed_at: task.completed_at, focused: task.focused }, phase: 'rollback' })
      },
      persist: async () => {
        try {
          const result = await updateTaskCompletedAction(taskId, isCompleted, day, timing?.get(taskId)?.occurrenceDay)
          const finalCompleted = result.recurring ? result.taskCompleted : isCompleted
          if (offerUndo && recurringCompletion && finalCompleted) animateRowExit(task)
          notifyTasksChanged({ ...change, patch: { completed: finalCompleted, completed_at: result.completedAt ?? null, ...(finalCompleted ? { focused: false } : {}) }, phase: 'committed' })
          if (result.recurring) {
            const completedDay = result.occurrenceDate
            if (completedDay) {
              setSchedule(current => current && ({
                blocks: current.blocks.filter(block => block.taskId !== taskId || block.occurrenceDay !== completedDay),
                occurrences: [
                  ...current.occurrences.filter(row => row.taskId !== taskId || row.day !== completedDay),
                  { taskId, day: completedDay, inactive: true, storedSlots: [] },
                ],
              }))
            }
            notifyTasksChanged()
          }
          if (offerUndo && recurringCompletion) {
            toast.success(finalCompleted ? 'Task completed' : 'Occurrence completed')
          } else if (offerUndo && !task.recurrence_rule) {
            toast.success(isCompleted ? 'Task completed' : 'Task reopened', {
              id: `task-completion:${taskId}`,
              action: {
                label: 'Undo',
                onClick: () => {
                  removeExitingRow(taskId)
                  saveCompletion({ ...task, completed: finalCompleted, completed_at: result.completedAt ?? null, focused: isCompleted ? false : task.focused }, !isCompleted, false)
                },
              },
            })
          }
        } finally {
          releaseCompletion(taskId)
        }
      },
      onFailure: cause => toast.error(cause instanceof Error ? cause.message : 'Completion was not saved.'),
      fields: ['completed', 'completed_at', 'focused'],
    })
  }

  function animateRowExit(task: TaskWithList) {
    const taskId = task.id
    const index = displayedTasks.findIndex(candidate => candidate.id === taskId)
    const rows = desktopRows.current
    if (index < 0 || !rows) return

    const focusedRow = document.activeElement?.closest<HTMLElement>('[data-task-workspace-row]')
    if (focusedRow?.dataset.taskWorkspaceRow === taskId) {
      const siblings = [...rows.querySelectorAll<HTMLElement>('[data-task-workspace-row]:not([data-exiting])')]
      const rowIndex = siblings.indexOf(focusedRow)
      const checkbox = (row: HTMLElement) => row.querySelector<HTMLButtonElement>('[role="checkbox"]:not(:disabled)')
      const next = siblings.slice(rowIndex + 1).map(checkbox).find(Boolean)
        ?? siblings.slice(0, rowIndex).reverse().map(checkbox).find(Boolean)
      const workspace = rows.closest('section')
      const target = next ?? workspace?.querySelector<HTMLElement>('[data-task-capture]')
        ?? workspace?.querySelector<HTMLElement>('h1[tabindex]')
      target?.focus({ preventScroll: true })
    }

    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const exiting = { task, index, scope: rowScope, timing: timing?.get(taskId) }
    setExitingRows(current => new Map(current).set(taskId, exiting))
    void waitForTaskExit().then(() => removeExitingRow(taskId, exiting))
  }

  function handleOnComplete(taskId: string, isCompleted: boolean) {
    const task = localTasks.find(candidate => candidate.id === taskId)
    if (!task || task.completed === isCompleted || completing.current.has(taskId) || pendingCaptureIds.has(taskId)) return

    if (desktopWorkspace && (!isCompleted || !task.recurrence_rule)) animateRowExit(task)
    saveCompletion(task, isCompleted, desktopWorkspace)
  }

  function handleOnRename(taskId: string, newTitle: string) {
    const task = localTasks.find(candidate => candidate.id === taskId)
    if (!task) return
    if (!masterKey) {
      toast.error('Unlock your vault before renaming a task.')
      return
    }
    patchTaskOptimistically(task, { title: newTitle }, async () => renameTaskAction(taskId, await encryptString(newTitle, masterKey)))
  }

  function handleOnDueDateChange(taskId: string, newDueDate: string) {
    const task = localTasks.find(candidate => candidate.id === taskId)
    if (!task) return
    patchTaskOptimistically(task, { due_date: newDueDate || null, due_time: newDueDate ? task.due_time : null },
      () => updateTaskDueDateAction(taskId, newDueDate))
  }

  function handleOnNotesChange(taskId: string, notes: string) {
    const task = localTasks.find(candidate => candidate.id === taskId)
    if (!task) return
    if (!masterKey) {
      toast.error('Unlock your vault before editing task notes.')
      return
    }
    patchTaskOptimistically(task, { notes }, async () => updateTaskNotesAction(taskId, notes ? await encryptString(notes, masterKey) : ''))
  }

  function handleOnDelete(taskId: string) {
    const task = localTasks.find(candidate => candidate.id === taskId)
    if (!task) return
    const change = { taskId, operation: 'delete' as const }
    notifyTasksChanged({ ...change, phase: 'optimistic' })
    void clientMutationQueue.enqueue(`task:${taskId}`, {
      rollback: () => notifyTasksChanged({ taskId, operation: 'upsert', task, phase: 'rollback' }),
      persist: async () => {
        await deleteTaskAction(taskId)
        notifyTasksChanged({ ...change, phase: 'committed' })
      },
      onFailure: cause => toast.error(cause instanceof Error ? cause.message : 'Task could not be deleted.'),
      fields: ['*'],
    })
  }

  async function handleOnCreateCategory(title: string, color: ListColor | null) {
    if (!listId) throw new Error('Categories belong to a specific list.')
    if (!masterKey) throw new Error('Encryption key is locked.')

    const encryptedTitle = await encryptString(title.trim(), masterKey)
    const savedCategory = await createCategory(listId, encryptedTitle, color)
    const decryptedTitle = await decryptString(savedCategory.title, masterKey)

    setLocalCategories((previousCategories) =>
      [...previousCategories, { ...savedCategory, color, title: decryptedTitle }].sort(
        (a, b) => a.position - b.position,
      ),
    )
  }

  async function handleOnRenameCategory(category: Category, title: string, color: ListColor | null) {
    if (!listId) throw new Error('Categories belong to a specific list.')
    if (!masterKey) throw new Error('Encryption key is locked.')

    const previousCategories = localCategories
    setLocalCategories((currentCategories) => currentCategories.map((currentCategory) =>
      currentCategory.id === category.id ? { ...currentCategory, title, color } : currentCategory,
    ))
    notifyCategoriesChanged({ categoryId: category.id, listId: category.list_id, color, phase: 'optimistic' })

    try {
      const encryptedTitle = await encryptString(title.trim(), masterKey)
      await renameCategory(listId, category.id, encryptedTitle, color)
      notifyCategoriesChanged({ categoryId: category.id, listId: category.list_id, color })
    } catch (error) {
      setLocalCategories(previousCategories)
      notifyCategoriesChanged({ categoryId: category.id, listId: category.list_id, color: category.color ?? null, phase: 'rollback' })
      throw error
    }
  }

  async function handleOnDeleteCategory(category: Category) {
    if (!listId) throw new Error('Categories belong to a specific list.')

    const previousCategories = localCategories
    const previousTasks = localTasks
    const previousEvents = localEvents
    setLocalCategories((currentCategories) =>
      currentCategories.filter(
        (currentCategory) => currentCategory.id !== category.id,
      ),
    )
    setLocalTasks((currentTasks) =>
      currentTasks.map((task) =>
        task.category_id === category.id
          ? { ...task, category_id: null, category: null }
          : task,
      ),
    )
    setLocalEvents((currentEvents) => currentEvents.map((event) =>
      event.category_id === category.id ? { ...event, category_id: null, category: null } : event,
    ))

    try {
      await deleteCategory(listId, category.id)
    } catch (error) {
      setLocalCategories(previousCategories)
      setLocalTasks(previousTasks)
      setLocalEvents(previousEvents)
      throw error
    }
  }

  async function handleOnMoveCategory(
    category: Category,
    direction: 'up' | 'down',
  ) {
    if (!listId) throw new Error('Categories belong to a specific list.')

    const previousCategories = localCategories
    const sortedCategories = [...localCategories].sort(
      (a, b) => a.position - b.position,
    )
    const currentIndex = sortedCategories.findIndex(
      (currentCategory) => currentCategory.id === category.id,
    )
    const nextIndex = direction === 'up' ? currentIndex - 1 : currentIndex + 1

    if (
      currentIndex < 0 ||
      nextIndex < 0 ||
      nextIndex >= sortedCategories.length
    ) {
      return
    }

    const reorderedCategories = arrayMove(
      sortedCategories,
      currentIndex,
      nextIndex,
    ).map((currentCategory, position) => ({
      ...currentCategory,
      position,
    }))

    setLocalCategories(reorderedCategories)

    try {
      await reorderCategories(
        listId,
        reorderedCategories.map(({ id, position }) => ({ id, position })),
      )
    } catch (error) {
      setLocalCategories(previousCategories)
      throw error
    }
  }

  async function handleOnChangeCategory(
    taskId: string,
    categoryId: string | null,
  ) {
    const previousTask = localTasks.find(task => task.id === taskId)
    if (!previousTask) return
    const nextCategory = categoryId ? localCategories.find((category) => category.id === categoryId) : null
    const category = nextCategory ? { id: nextCategory.id, list_id: nextCategory.list_id, color: nextCategory.color ?? null } : null
    setLocalTasks((currentTasks) => currentTasks.map((task) =>
      task.id === taskId
        ? {
            ...task,
            category_id: categoryId,
            category: nextCategory ? { id: nextCategory.id, list_id: nextCategory.list_id, color: nextCategory.color ?? null } : null,
          }
        : task,
    ))
    notifyTaskOrganizationChanged({
      taskId,
      listId: previousTask.list_id,
      categoryId,
      category,
    })
    notifyTasksChanged({ taskId, categoryId, category, phase: 'optimistic' })
    await clientMutationQueue.enqueue(`task:${taskId}`, {
      rollback: () => {
        notifyTaskOrganizationChanged({ taskId, listId: previousTask.list_id, categoryId: previousTask.category_id ?? null, category: previousTask.category ?? null })
        notifyTasksChanged({ taskId, categoryId: previousTask.category_id ?? null, category: previousTask.category ?? null, phase: 'rollback' })
      },
      persist: async () => {
        await changeTaskCategoryAction(taskId, categoryId)
        notifyTasksChanged({ taskId, categoryId, category, phase: 'committed' })
      },
      onFailure: cause => toast.error(cause instanceof Error ? cause.message : 'Category was not changed.'),
      fields: ['category_id'],
    })
  }

  async function handleOnReorder(activeId: string, overId: string) {
    if (!canReorderTasks || orderSave.current) return
    const updates = taskReorderPositions([...workspaceTasks].sort(compareManualOrder), activeId, overId)
    if (!updates.length) return

    orderSave.current = true
    setSavingOrder(true)
    const positions = new Map(updates.map(change => [change.id, change]))
    setLocalTasks(current => current.map(task => {
      const change = positions.get(task.id)
      return change ? { ...task, position: change.position } : task
    }))
    try {
      await reorderTasks(updates.map(({ id, position }) => ({ id, position })))
    } catch {
      setLocalTasks(current => current.map(task => {
        const change = positions.get(task.id)
        return change && task.position === change.position ? { ...task, position: change.previousPosition } : task
      }))
      await refreshTasks()
      toast.error('Task order could not be saved.')
    } finally {
      orderSave.current = false
      setSavingOrder(false)
    }
  }

  function retryWorkspace() {
    setDecryptFailed(false)
    setDecryptAttempt(attempt => attempt + 1)
    router.refresh()
  }

  const isListPage = listId !== null
  const usesPageHeader = isListPage || pathName === '/completed' || pathName === '/inbox'
  const workspaceReady =
    decryptedSource?.tasks === tasks &&
    decryptedSource.lists === lists &&
    decryptedSource.categories === categories &&
    decryptedSource.events === workspaceEvents &&
    decryptedSource.headerTitle === headerTitle &&
    decryptedSource.headerEmoji === headerEmoji

  if (isMobile && narrowOverview && !reminderView) return narrowOverview

  if (!masterKey || (!workspaceReady && !reminderView && !(desktopWorkspace && decryptedSource))) {
    return (
      <TaskWorkspaceSkeleton error={decryptFailed} retry={retryWorkspace} />
    )
  }

  const workspaceContent = (
    <div
      className={
        desktopWorkspace ? 'flex min-w-0 flex-col gap-3' : usesPageHeader
          ? 'flex min-w-0 flex-col gap-4 p-4'
          : 'flex min-h-0 min-w-0 flex-1 flex-col gap-4 overflow-hidden p-4'
      }
    >
      {desktopWorkspace && (unreadableTasks > 0 || decryptFailed) && (
        <div className={workspaceStyles.notice}>
          <span role="status">{decryptFailed ? 'Some updates could not be opened.' : 'Some encrypted tasks could not be opened.'}</span>
          <Button type="button" size="sm" variant="ghost" onClick={retryWorkspace}>Retry</Button>
        </div>
      )}
      {listId ? <EventList compact={desktopWorkspace} events={localEvents} lists={localLists} categories={localCategories} listId={listId} /> : null}

      {!desktopWorkspace && workspaceTasks.length === 0 && pathName === '/inbox' && (
        <p>Your Inbox is clear. Capture a task to give it a place.</p>
      )}

      {!desktopWorkspace && workspaceTasks.length === 0 && pathName === '/all' && (
        <p>No tasks yet. Every good plan starts with one.</p>
      )}
      {!desktopWorkspace && workspaceTasks.length === 0 && pathName === '/completed' && (
        <p>No completed tasks yet. Go plan something awesome.</p>
      )}
      {!desktopWorkspace && workspaceTasks.length === 0 && pathName.includes('/lists/') && (
        <p>This list is empty. Add a task to stay organized.</p>
      )}

      {desktopWorkspace && activeView === 'upcoming' && !listId && scheduleError && (
        <p role="status" className={workspaceStyles.empty}>Planned tasks could not be refreshed.</p>
      )}
      {desktopWorkspace && displayedTasks.length === 0 && !(scheduleError && timing) && (
        <p className={workspaceStyles.empty}>
          {timing && !schedule ? offline ? 'Planned tasks will load when you reconnect.' : 'Loading planned tasks…'
            : listCompleted ? 'No completed tasks in this list.'
              : activeFilter !== 'all' ? 'No tasks match this filter.'
                : listId ? 'No open tasks in this list. Add a task or move one here.' : taskViews[activeView].empty}
        </p>
      )}
      <div
        className={
          usesPageHeader || desktopWorkspace ? 'min-w-0' : 'min-h-0 min-w-0 flex-1 overflow-hidden'
        }
      >
        <Suspense
          fallback={
            <div className="flex w-full max-w-xs flex-col gap-7">
              <div className="flex flex-col gap-3">
                <Skeleton className="h-4 w-20" />
                <Skeleton className="h-8 w-full" />
              </div>
              <div className="flex flex-col gap-3">
                <Skeleton className="h-4 w-24" />
                <Skeleton className="h-8 w-full" />
              </div>
              <Skeleton className="h-8 w-24" />
            </div>
          }
        >
          {localView === 'list' ? (
            <TaskList
              localTasks={displayedTasks}
              localLists={localLists}
              currentListId={listId}
              handleOnReorder={handleOnReorder}
              canReorder={canReorderTasks}
              handleOnComplete={handleOnComplete}
              handleOnRename={handleOnRename}
              handleOnDueDateChange={handleOnDueDateChange}
              handleOnNotesChange={handleOnNotesChange}
              handleOnDelete={handleOnDelete}
              pathName={rowPath}
              compact={desktopWorkspace}
              groups={groups}
              onAddReminder={desktopWorkspace ? task => openEditor({ linkedTask: task }) : undefined}
              workspaceRows={desktopWorkspace ? {
                timing: timing ?? planned,
                exitingTiming: new Map([...exitingRows].flatMap(([id, row]) => row.timing ? [[id, row.timing]] : [])),
                showSources: workspaceTasks.some(task => task.list_id !== null),
                exitingIds: new Set([...exitingRows].filter(([, row]) => row.scope === rowScope).map(([id]) => id)),
                pendingCaptureIds,
                pendingCompletionIds,
                timeFormat: preferences.timeFormat,
              } : undefined}
              categories={listId ? localCategories : undefined}
              listColor={listId ? localLists.find((list) => list.id === listId)?.color : undefined}
              handleOnChangeCategory={listId ? handleOnChangeCategory : undefined}
              handleOnCreateCategory={
                listId ? handleOnCreateCategory : undefined
              }
              handleOnRenameCategory={
                listId ? handleOnRenameCategory : undefined
              }
              handleOnDeleteCategory={
                listId ? handleOnDeleteCategory : undefined
              }
              handleOnMoveCategory={
                listId ? handleOnMoveCategory : undefined
              }
              pageScroll={usesPageHeader || desktopWorkspace}
            />
          ) : (
            <TaskBoard
              tasks={workspaceTasks}
              categories={localCategories}
              listColor={localLists.find((list) => list.id === listId)?.color ?? 'blue'}
              onTaskCategoryChange={handleOnChangeCategory}
              onCreateCategory={handleOnCreateCategory}
              onRenameCategory={handleOnRenameCategory}
              onDeleteCategory={handleOnDeleteCategory}
              onMoveCategory={handleOnMoveCategory}
              pageScroll={usesPageHeader || desktopWorkspace}
            />
          )}
        </Suspense>
      </div>
    </div>
  )

  if (desktopWorkspace || reminderView) {
    const SidebarIcon = sidebarCollapsed ? PanelLeft : PanelLeftClose
    return (
      <div className={workspaceStyles.workspace} data-collapsed={isMobile || sidebarCollapsed || undefined}>
        {!isMobile && <a href={`#${sidebarId}-title`} className={workspaceStyles.skipLink}>Skip to {reminderView ? 'reminders' : 'tasks'}</a>}
        {!isMobile && <TasksSidebar id={sidebarId} collapsed={sidebarCollapsed} lists={localLists}
          activeList={listId} activeView={activeView} listCounts={listCounts}
          counts={{ inbox: views.inbox.length, upcoming: views.upcoming.length,
            reminders: reminderCount, completed: views.completed.length }} />}
        <section className={workspaceStyles.main} aria-labelledby={`${sidebarId}-title`}>
          {!reminderView && <ListDropTray lists={localLists} />}
          <header className={workspaceStyles.header}>
            <div className={workspaceStyles.inner}>
              <div className={workspaceStyles.toolbar}>
                <div className={workspaceStyles.heading}>
                  {isMobile ? <Button variant="ghost" size="icon-sm" asChild>
                    <Link href="/lists" aria-label="Back to Tasks"><ArrowLeft /></Link>
                  </Button> : <Button variant="ghost" size="icon-sm" aria-controls={sidebarId} aria-expanded={!sidebarCollapsed}
                    aria-label={sidebarCollapsed ? 'Show task sidebar' : 'Hide task sidebar'}
                    title={sidebarCollapsed ? 'Show task sidebar' : 'Hide task sidebar'}
                    onClick={() => {
                      const collapsed = !sidebarCollapsed
                      setSidebarCollapsed(collapsed)
                      try { localStorage.setItem(collapseStorageKey, String(collapsed)) } catch { /* optional preference */ }
                    }}>
                    <SidebarIcon aria-hidden="true" />
                  </Button>}
                  {listId && <ListEmoji emoji={selectedList ? selectedList.emoji : localHeaderEmoji} className="size-7 shrink-0 items-center justify-center text-2xl" />}
                  <h1 id={`${sidebarId}-title`} data-tasks-heading tabIndex={-1} title={listId ? activeTitle : undefined}>{activeTitle}</h1>
                  <span className={workspaceStyles.count}>
                    {reminderView ? `${reminderCount} ${reminderCount === 1 ? 'reminder' : 'reminders'}`
                      : `${filteredTasks.length === workspaceTasks.length ? workspaceTasks.length : `${filteredTasks.length} of ${workspaceTasks.length}`} ${workspaceTasks.length === 1 ? 'task' : 'tasks'}`}
                  </span>
                </div>
                {!reminderView && <div className={workspaceStyles.controls}>
                  {localView === 'list' && (
                    <>
                      <TaskSortSelect value={sortOption} onValueChange={handleSortChange} manualLabel={groupedView ? 'Chronological' : undefined} />
                      <Select value={filter} onValueChange={value => {
                        setFilter(value)
                        try { localStorage.setItem(filterStorageKey, value) } catch { /* optional preference */ }
                      }}>
                        <SelectTrigger size="sm" aria-label="Filter tasks"><ListFilter /><SelectValue /></SelectTrigger>
                        <SelectContent align="end">
                          <SelectItem value="all">All tasks</SelectItem>
                          <SelectItem value="dated">Has due date</SelectItem>
                          <SelectItem value="undated">No due date</SelectItem>
                          <SelectItem value="repeating">Repeating</SelectItem>
                          {listId && <SelectItem value="completed">Completed in this list</SelectItem>}
                        </SelectContent>
                      </Select>
                    </>
                  )}
                  {listId && <HeaderViewToggle listId={listId} currentView={currentView} localView={localView} setLocalView={setLocalView} />}
                  <AgendaToggle />
                </div>}
              </div>
              {!reminderView && offline && <p role="status" className={workspaceStyles.notice}>You’re offline. Reconnect to save tasks.</p>}
              {!reminderView && !listCompleted && (listId || activeView !== 'completed') && (
                <InlineTaskCapture key={listId ?? activeView} view={activeView} listId={listId} offline={offline}
                  lists={localLists} categories={localCategories} day={day} creationView={creationView} matchesFilter={matchesFilter} />
              )}
            </div>
          </header>
          <div ref={desktopRows} className={workspaceStyles.rows} aria-busy={savingOrder || undefined}>
            <div className={workspaceStyles.inner}>
              {reminderView ? <Suspense fallback={<p className={workspaceStyles.empty}>Loading reminders…</p>}>
                <RemindersPanel tasks={localTasks} />
              </Suspense> : workspaceContent}
            </div>
          </div>
        </section>
      </div>
    )
  }

  if (usesPageHeader) {
    return (
      <div className="flex min-h-0 flex-1 flex-col bg-background">
        <ListDropTray lists={localLists} />
        <div
          ref={listScrollRootRef}
          className="min-h-0 flex-1 overflow-y-auto bg-background px-4 pb-5 pt-0 sm:px-6 sm:pb-6 sm:pt-8 md:pb-(--workspace-dock-clearance) lg:px-8"
        >
          <CollapsiblePageHeader
            headerTitle={localHeaderTitle}
            taskCount={workspaceTasks.length}
            headerEmoji={localHeaderEmoji}
            scrollRootRef={listScrollRootRef}
            rightSlot={(isCollapsed) => (
              <CreateTaskAction
                creationView={creationView}
                lists={localLists}
                categories={localCategories}
                listId={listId}
                compact
                interactive={isCollapsed}
              />
            )}
          >
            <div className="mx-auto w-full max-w-360">
              <div className="mb-5 flex min-w-0 flex-col gap-4 py-2 sm:py-3">
                <div className="flex min-w-0 items-center gap-3">
                  {listId ? (
                    <Button variant="ghost" size="icon-sm" className="mt-1 shrink-0" asChild>
                      <Link href="/lists" aria-label="Back to lists" title="Back to lists"><ArrowLeft aria-hidden="true" /></Link>
                    </Button>
                  ) : <SidebarTrigger className="mt-1 md:hidden" />}
                  {listId && (
                    <span className="flex size-[clamp(2rem,4vw,3.25rem)] shrink-0 items-center justify-center">
                      <ListEmoji
                        emoji={localHeaderEmoji}
                        className="size-full items-center justify-center text-[clamp(2rem,4vw,3.25rem)]"
                      />
                    </span>
                  )}
                  <h1 className="min-w-0 break-words font-heading text-[clamp(2rem,4vw,3.25rem)] font-semibold leading-none tracking-[-0.055em] text-foreground">
                    {localHeaderTitle}
                  </h1>
                  {listId && localLists.length > 1 ? (
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button type="button" variant="ghost" size="icon-sm" aria-label="Switch list" title="Switch list"><ChevronDown aria-hidden="true" /></Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="start" className="max-h-80 overflow-y-auto">
                        {localLists.map(list => (
                          <DropdownMenuItem key={list.id} asChild>
                            <Link href={`/lists/${list.id}?view=${list.default_view ?? 'list'}`}>
                              <ListEmoji emoji={list.emoji} className="text-sm" />{list.title}
                            </Link>
                          </DropdownMenuItem>
                        ))}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  ) : null}
                </div>
                <div className="flex w-full min-w-0 flex-wrap items-center gap-2">
                  {localView === 'list' && (
                    <TaskSortSelect
                      value={sortOption}
                      onValueChange={handleSortChange}
                      iconOnlyOnMobile
                    />
                  )}
                  {listId && (
                    <HeaderViewToggle
                      listId={listId}
                      currentView={currentView}
                      localView={localView}
                      setLocalView={setLocalView}
                    />
                  )}
                  <CreateTaskAction
                    creationView={creationView}
                    lists={localLists}
                    categories={localCategories}
                    listId={listId}
                    className="sm:ml-auto"
                  />
                  <AgendaToggle />
                </div>
              </div>
            </div>
          </CollapsiblePageHeader>

          <div className="mx-auto w-full max-w-360">
            {workspaceContent}
          </div>
        </div>
      </div>
    )
  }

  return (
    <>
      <Header taskCount={workspaceTasks.length} headerTitle={localHeaderTitle} />
      {workspaceContent}
      <CreateTaskButton
        creationView={creationView}
        listId={null}
        lists={localLists}
        categories={localCategories}
      />
    </>
  )
}

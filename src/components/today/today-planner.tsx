'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ChevronDown, Plus, Star, StarOff } from 'lucide-react'
import { format } from 'date-fns'
import { toast } from 'sonner'
import type { DailySelection, List, TaskWithList } from '@/types'
import { useE2EE } from '@/components/e2ee/e2ee-provider'
import { decryptString, encryptString } from '@/lib/crypto/e2ee'
import { clearTaskFocusOnCompletion, localDateKey, previousDateKey } from '@/lib/today'
import { applyTaskOrganizationChange } from '@/lib/tasks'
import { getTodayData, removeTaskFromDay, selectTaskForDay, setTaskFocused } from './actions'
import { TASK_ORGANIZATION_CHANGED, TASKS_CHANGED, notifyTasksChanged, taskOrganizationChangeFromEvent, taskVisualMutationFromEvent } from '@/components/tasks/mutations'
import { deleteTask as deleteTaskAction, renameTask as renameTaskAction, updateTaskCompleted as updateTaskCompletedAction, updateTaskDueDate as updateTaskDueDateAction, updateTaskNotes as updateTaskNotesAction } from '@/components/tasks/actions'
import { LISTS_CHANGED, listMutationFromEvent } from '@/components/lists/mutations'
import { applyListMutationToList, applyListMutationToTask, applyTaskMutationToTasks } from '@/lib/live-mutations'
import Header from '@/components/layout/header/app-header'
import { TaskItem } from '@/components/tasks/task-item/task-item'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import CreateTaskDialog from '@/components/tasks/create-task/create-task-dialog'
import { clientMutationQueue } from '@/lib/client-mutation-queue'

type LoadedData = { tasks: TaskWithList[]; selections: DailySelection[] }

export default function TodayPlanner({ encryptedLists }: { encryptedLists: List[] }) {
  const { masterKey } = useE2EE()
  const [day, setDay] = useState(() => localDateKey())
  const [data, setData] = useState<LoadedData | null>(null)
  const [lists, setLists] = useState<List[]>([])
  const [error, setError] = useState<string | null>(null)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [retrySelection, setRetrySelection] = useState<string | null>(null)
  const loadVersion = useRef(0)
  const loadCount = useRef(0)
  const staleLoadPending = useRef(false)

  const load = useCallback(async (activeDay: string) => {
    if (!masterKey) return
    const version = ++loadVersion.current
    loadCount.current++
    setError(null)
    try {
      const result = await getTodayData(activeDay)
      const decryptedLists = await Promise.all(encryptedLists.map(async list => ({
        ...list,
        title: await decryptString(list.title, masterKey),
        emoji: list.emoji ? await decryptString(list.emoji, masterKey) : list.emoji,
      })))
      const decryptedTasks = await Promise.all(result.tasks.map(async task => ({
        ...task,
        title: await decryptString(task.title, masterKey),
        notes: task.notes ? await decryptString(task.notes, masterKey) : task.notes,
        list: task.list ? {
          ...task.list,
          title: await decryptString(task.list.title, masterKey),
          emoji: task.list.emoji ? await decryptString(task.list.emoji, masterKey) : task.list.emoji,
        } : null,
      })))
      if (version === loadVersion.current) {
        setLists(decryptedLists)
        setData({ tasks: decryptedTasks, selections: result.selections })
      }
    } catch (cause) {
      if (version === loadVersion.current) setError(cause instanceof Error ? cause.message : 'Today could not be loaded.')
    } finally {
      loadCount.current = Math.max(0, loadCount.current - 1)
    }
  }, [encryptedLists, masterKey])

  const reconcileInFlightLoad = useCallback((phase?: 'optimistic' | 'committed' | 'rollback') => {
    if (!phase) return
    if (phase === 'optimistic') {
      if (loadCount.current > 0) {
        staleLoadPending.current = true
        loadVersion.current++
      }
      return
    }
    if (staleLoadPending.current || loadCount.current > 0) {
      staleLoadPending.current = false
      void load(day)
    }
  }, [day, load])

  useEffect(() => {
    const timeout = window.setTimeout(() => load(day), 0)
    return () => window.clearTimeout(timeout)
  }, [day, load])
  useEffect(() => {
    const refreshDay = () => {
      const next = localDateKey()
      if (next === day) load(next)
      else { setData(null); setDay(next) }
    }
    const interval = window.setInterval(refreshDay, 60_000)
    const onVisibility = () => { if (!document.hidden) refreshDay() }
    const organizationChanged = (event: Event) => {
      const change = taskOrganizationChangeFromEvent(event)
      if (!change) return
      loadVersion.current++
      setData(current => current && ({
        ...current,
        tasks: current.tasks.map(task =>
          applyTaskOrganizationChange(task, lists, change),
        ),
      }))
      reconcileInFlightLoad('committed')
    }
    const handleTasksChanged = (event: Event) => {
      const change = taskVisualMutationFromEvent(event)
      if (change) {
        reconcileInFlightLoad(change.phase)
        setData(current => {
          if (!current) return current
          const shouldUpsert = change.operation !== 'upsert' || Boolean(change.day || change.task?.due_date)
            || current.tasks.some(task => task.id === change.taskId)
          const tasks = change.occurrenceId || !shouldUpsert
            ? current.tasks
            : applyTaskMutationToTasks(current.tasks, change, lists)
          const selections = change.operation === 'delete'
            ? current.selections.filter(selection => selection.task_id !== change.taskId)
            : change.day !== undefined
              ? change.selected
                ? [...current.selections.filter(selection => !(selection.task_id === change.taskId && selection.selected_date === change.day)), { task_id: change.taskId, selected_date: change.day, focused: change.focused ?? false }]
                : current.selections.filter(selection => !(selection.task_id === change.taskId && selection.selected_date === change.day))
              : current.selections
          return { ...current, tasks, selections }
        })
        if (!change.phase) refreshDay()
        return
      }
      refreshDay()
    }
    const handleListsChanged = (event: Event) => {
      const change = listMutationFromEvent(event)
      if (!change) {
        refreshDay()
        return
      }
      setLists((current) => current.map((list) => applyListMutationToList(list, change)))
      setData((current) => current && ({
        ...current,
        tasks: current.tasks.map((task) => applyListMutationToTask(task, change)),
      }))
      reconcileInFlightLoad(change.phase)
      if (!change.phase) refreshDay()
    }
    window.addEventListener(TASKS_CHANGED, handleTasksChanged)
    window.addEventListener(LISTS_CHANGED, handleListsChanged)
    window.addEventListener(TASK_ORGANIZATION_CHANGED, organizationChanged)
    window.addEventListener('focus', refreshDay)
    document.addEventListener('visibilitychange', onVisibility)
    return () => { window.removeEventListener(TASKS_CHANGED, handleTasksChanged); window.removeEventListener(LISTS_CHANGED, handleListsChanged); window.removeEventListener(TASK_ORGANIZATION_CHANGED, organizationChanged); window.clearInterval(interval); window.removeEventListener('focus', refreshDay); document.removeEventListener('visibilitychange', onVisibility) }
  }, [day, lists, load, reconcileInFlightLoad])

  const todaySelections = useMemo(() => new Map(data?.selections.filter(s => s.selected_date === day).map(s => [s.task_id, s]) ?? []), [data, day])
  const yesterdayIds = useMemo(() => new Set(data?.selections.filter(s => s.selected_date === previousDateKey(day)).map(s => s.task_id) ?? []), [data, day])
  const incomplete = data?.tasks.filter(task => !task.completed) ?? []
  const chosen = incomplete.filter(task => todaySelections.has(task.id)).sort((a, b) => Number(todaySelections.get(b.id)?.focused) - Number(todaySelections.get(a.id)?.focused))
  const fromYesterday = incomplete.filter(task => yesterdayIds.has(task.id) && !todaySelections.has(task.id))
  const yesterdaySet = new Set(fromYesterday.map(task => task.id))
  const suggestions = incomplete.filter(task => task.due_date && task.due_date <= day && !todaySelections.has(task.id) && !yesterdaySet.has(task.id))
  const completed = data?.tasks.filter(task => task.completed && todaySelections.has(task.id)) ?? []

  function optimisticTask(taskId: string, change: Partial<TaskWithList>, operation: () => Promise<unknown>) {
    const task = data?.tasks.find(candidate => candidate.id === taskId)
    if (!task) return
    const previous = Object.fromEntries(Object.keys(change).map(key => [key, task[key as keyof TaskWithList]])) as Partial<TaskWithList>
    const mutation = { taskId, patch: change }
    notifyTasksChanged({ ...mutation, phase: 'optimistic' })
    void clientMutationQueue.enqueue(`task:${taskId}`, {
      rollback: () => notifyTasksChanged({ ...mutation, patch: previous, phase: 'rollback' }),
      persist: async () => {
        await operation()
        notifyTasksChanged({ ...mutation, phase: 'committed' })
      },
      onFailure: cause => toast.error(cause instanceof Error ? cause.message : 'Change was not saved'),
      fields: Object.keys(change),
    })
  }
  function deleteTaskOptimistically(taskId: string) {
    const task = data?.tasks.find(candidate => candidate.id === taskId)
    if (!task) return
    const mutation = { taskId, operation: 'delete' as const }
    notifyTasksChanged({ ...mutation, phase: 'optimistic' })
    void clientMutationQueue.enqueue(`task:${taskId}`, {
      rollback: () => notifyTasksChanged({ taskId, operation: 'upsert', task, phase: 'rollback' }),
      persist: async () => {
        await deleteTaskAction(taskId)
        notifyTasksChanged({ ...mutation, phase: 'committed' })
      },
      onFailure: cause => toast.error(cause instanceof Error ? cause.message : 'Task could not be deleted.'),
      fields: ['*'],
    })
  }
  function completeTask(taskId: string, completed: boolean) {
    const task = data?.tasks.find((candidate) => candidate.id === taskId)
    if (!task) return
    const recurringCompletion = completed && Boolean(task?.recurrence_rule)
    const previousFocused = todaySelections.get(taskId)?.focused ?? false
    const optimisticPatch = { completed: recurringCompletion ? false : completed, ...(completed && !recurringCompletion ? { focused: false } : {}) }
    const mutation = { taskId, patch: optimisticPatch }
    notifyTasksChanged({ ...mutation, phase: 'optimistic' })
    setData(current => current && ({ ...current,
      selections: clearTaskFocusOnCompletion(current.selections, taskId, completed),
    }))
    void clientMutationQueue.enqueue(`task:${taskId}`, {
      rollback: () => {
        const previousPatch = { completed: task.completed, focused: task.focused }
        notifyTasksChanged({ ...mutation, patch: previousPatch, phase: 'rollback' })
        setData(current => current && ({ ...current,
          selections: current.selections.map(selection => selection.task_id === taskId && selection.selected_date === day
            ? { ...selection, focused: previousFocused }
            : selection),
        }))
      },
      persist: async () => {
        const result = await updateTaskCompletedAction(taskId, completed, localDateKey())
        const finalCompleted = result.recurring ? result.taskCompleted : completed
        notifyTasksChanged({ ...mutation, patch: { completed: finalCompleted, ...(finalCompleted ? { focused: false } : {}) }, phase: 'committed' })
        if (result.recurring) notifyTasksChanged()
      },
      onFailure: cause => toast.error(cause instanceof Error ? cause.message : 'Change was not saved'),
      fields: ['completed', 'focused'],
    })
  }
  function add(taskId: string, onAdded?: () => void) {
    const mutation = { taskId, day, selected: true, focused: false }
    notifyTasksChanged({ ...mutation, phase: 'optimistic' })
    let added = false
    void clientMutationQueue.enqueue(`task:${taskId}`, {
      rollback: () => notifyTasksChanged({ ...mutation, selected: false, phase: 'rollback' }),
      persist: async () => { await selectTaskForDay(taskId, day); added = true; notifyTasksChanged({ ...mutation, phase: 'committed' }) },
      onFailure: cause => toast.error(cause instanceof Error ? cause.message : 'Task was not added'),
      fields: [`selected:${day}`],
    }).then(() => { if (added) onAdded?.() })
  }
  function remove(taskId: string) {
    const previousFocused = todaySelections.get(taskId)?.focused ?? false
    const mutation = { taskId, day, selected: false }
    notifyTasksChanged({ ...mutation, phase: 'optimistic' })
    void clientMutationQueue.enqueue(`task:${taskId}`, {
      rollback: () => notifyTasksChanged({ taskId, day, selected: true, focused: previousFocused, phase: 'rollback' }),
      persist: async () => { await removeTaskFromDay(taskId, day); notifyTasksChanged({ ...mutation, phase: 'committed' }) },
      onFailure: cause => toast.error(cause instanceof Error ? cause.message : 'Task was not removed'),
      fields: [`selected:${day}`],
    })
  }
  function retryAdd(taskId: string) {
    add(taskId, () => {
      setRetrySelection(null)
      toast.success('Task added to Today')
    })
  }
  function focus(taskId: string, focused: boolean) {
    if (focused && [...todaySelections.values()].filter(selection => selection.focused).length >= 3) {
      toast.error('You can focus up to three tasks. Unpin one first.')
      return
    }
    const mutation = { taskId, day, selected: true, focused }
    notifyTasksChanged({ ...mutation, phase: 'optimistic' })
    void clientMutationQueue.enqueue(`task:${taskId}`, {
      rollback: () => notifyTasksChanged({ ...mutation, focused: !focused, phase: 'rollback' }),
      persist: async () => { await setTaskFocused(taskId, day, focused); notifyTasksChanged({ ...mutation, phase: 'committed' }) },
      onFailure: cause => toast.error(cause instanceof Error ? cause.message : 'Focus was not changed'),
      fields: [`focused:${day}`],
    })
  }

  const row = (task: TaskWithList, section: 'chosen' | 'yesterday' | 'suggestion' | 'completed') => {
    const focused = todaySelections.get(task.id)?.focused ?? false
    return <TaskItem key={task.id} task={task} lists={lists} currentListId={null} highlighted={false} shouldHideCompleted={false} isInbox={false} canReorder={false}
      handleOnComplete={completeTask}
      handleOnRename={(id, title) => { if (!masterKey) return; optimisticTask(id, { title }, async () => renameTaskAction(id, await encryptString(title, masterKey))) }}
      handleOnDueDateChange={(id, due_date) => optimisticTask(id, { due_date: due_date || null }, () => updateTaskDueDateAction(id, due_date))}
      handleOnNotesChange={(id, notes) => { if (!masterKey) return; optimisticTask(id, { notes }, async () => updateTaskNotesAction(id, notes ? await encryptString(notes, masterKey) : '')) }}
      handleOnDelete={deleteTaskOptimistically}
      leadingBadge={focused ? <span className="mb-1 inline-flex items-center gap-1 text-xs font-medium text-amber-600 dark:text-accent"><Star className="size-3 fill-current" /> Focus</span> : undefined}
      trailingActions={section === 'chosen' ? <div className="flex gap-1">
        <Button variant="ghost" size="icon" className="size-8" aria-label={focused ? 'Unpin from focus' : 'Pin to focus'} onClick={() => focus(task.id, !focused)}>{focused ? <StarOff /> : <Star />}</Button>
        <Button variant="outline" size="sm" onClick={() => remove(task.id)}>Remove</Button>
      </div> : section === 'completed' ? undefined : <Button variant="outline" size="sm" onClick={() => add(task.id)}>{section === 'yesterday' ? 'Bring forward' : 'Add'}</Button>}
    />
  }

  return <>
    <Header headerTitle="Today" taskCount={chosen.length} rightSlot={<CreateTaskDialog creationView={{ type: 'today', day }} lists={lists} listId={null}><Button size="sm"><Plus /> Quick capture</Button></CreateTaskDialog>} />
    <div className="mx-auto flex w-full max-w-4xl flex-1 flex-col gap-8 overflow-y-auto pb-20 md:pb-(--workspace-dock-clearance)">
      <div><h1 className="text-2xl font-semibold">{format(new Date(`${day}T12:00:00`), 'EEEE, MMMM d')}</h1><p className="text-sm text-muted-foreground">Your personal workspace for today</p></div>
      {retrySelection && <div role="alert" className="flex items-center justify-between rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 dark:border-amber-400/25 dark:bg-amber-500/10 dark:text-amber-200"><span>The task was created, but could not be added to Today.</span><Button size="sm" onClick={() => retryAdd(retrySelection)}>Retry</Button></div>}
      {error && <div role="alert" className="rounded-lg border border-red-300 bg-red-50 p-4 dark:border-red-400/25 dark:bg-red-500/10 dark:text-red-200"><p>{error}</p><Button className="mt-2" variant="outline" onClick={() => load(day)}>Try again</Button></div>}
      {!data && !error && <div className="space-y-3" aria-label="Loading Today"><Skeleton className="h-20 w-full" /><Skeleton className="h-20 w-full" /><Skeleton className="h-20 w-3/4" /></div>}
      {data && <>
        <section className="rounded-2xl border bg-card p-3 shadow-sm sm:p-5"><div className="mb-3 flex items-center justify-between gap-2"><div><h2 className="font-semibold">Chosen for today</h2><p className="text-xs text-muted-foreground">Pin up to three tasks to focus.</p></div><Button variant="outline" size="sm" onClick={() => setPickerOpen(true)}><Plus /> Add existing task</Button></div>
          {chosen.length ? <ul className="space-y-1">{chosen.map(task => row(task, 'chosen'))}</ul> : <p className="rounded-xl bg-muted/50 p-6 text-center text-sm text-muted-foreground">Nothing chosen yet. Add a task when you’re ready.</p>}
        </section>
        {fromYesterday.length > 0 && <section><h2 className="mb-2 font-semibold">From yesterday</h2><p className="mb-2 text-sm text-muted-foreground">Unfinished tasks stay on their original day until you bring them forward.</p><ul>{fromYesterday.map(task => row(task, 'yesterday'))}</ul></section>}
        <section><h2 className="mb-2 font-semibold">Suggestions</h2><p className="mb-2 text-sm text-muted-foreground">Due today or overdue — add only what fits.</p>{suggestions.length ? <ul>{suggestions.map(task => row(task, 'suggestion'))}</ul> : <p className="text-sm text-muted-foreground">No due or overdue suggestions.</p>}</section>
        {completed.length > 0 && <Collapsible><CollapsibleTrigger asChild><Button variant="ghost" className="w-full justify-between">Completed today ({completed.length}) <ChevronDown /></Button></CollapsibleTrigger><CollapsibleContent><ul className="opacity-70">{completed.map(task => row(task, 'completed'))}</ul></CollapsibleContent></Collapsible>}
      </>}
    </div>
    <CommandDialog open={pickerOpen} onOpenChange={setPickerOpen} title="Add an existing task" description="Search incomplete tasks across your plans">
      <CommandInput placeholder="Search tasks or plans…" autoFocus />
      <CommandList><CommandEmpty>No incomplete tasks found.</CommandEmpty><CommandGroup heading="Incomplete tasks">
        {incomplete.map(task => <CommandItem key={task.id} value={`${task.title} ${task.list?.title ?? 'Unsorted'}`} disabled={todaySelections.has(task.id)} onSelect={() => { add(task.id); setPickerOpen(false) }}><div className="min-w-0"><p className="truncate">{task.title}</p><p className="text-xs text-muted-foreground">{task.list?.title ?? 'Unsorted'}{task.due_date ? ` · Due ${task.due_date}` : ''}</p></div><span className="ml-auto text-xs">{todaySelections.has(task.id) ? 'Added' : 'Add'}</span></CommandItem>)}
      </CommandGroup></CommandList>
    </CommandDialog>
  </>
}

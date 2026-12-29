'use client'

import {
  DndContext, DragOverlay, KeyboardSensor, MeasuringStrategy, MouseSensor, TouchSensor, closestCenter, pointerWithin,
  useSensor, useSensors, type DragEndEvent,
} from '@dnd-kit/core'
import { CalendarClock, ChevronDown, Inbox, Plus } from 'lucide-react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { removeTimeBlock, restoreTimeBlock, saveTimeBlock, skipTimeBlock } from '@/components/agenda/actions'
import { notifyPlanTimeChanged } from '@/components/agenda/mutations'
import { useE2EE } from '@/components/e2ee/e2ee-provider'
import EventDialog from '@/components/events/event-dialog'
import { createBlankNote } from '@/components/notes/note-creation'
import { useCalendarPreferences } from '@/components/settings/calendar-preferences-provider'
import { createTask, updateTaskCompleted } from '@/components/tasks/actions'
import { changeTaskCategory, deleteTask, notifyTasksChanged, renameTask, updateTaskDueDate, updateTaskNotes } from '@/components/tasks/mutations'
import { updateTaskOccurrenceCompleted } from '@/components/tasks/recurrence-actions'
import { TaskEditDialog } from '@/components/tasks/task-item/task-edit/task-edit-dialog'
import type { TaskOccurrenceContext } from '@/components/tasks/task-form/task-occurrence-context'
import { TaskItem } from '@/components/tasks/task-item/task-item'
import { removeTaskFromDay, selectTaskForDay } from '@/components/today/actions'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { SidebarTrigger } from '@/components/ui/sidebar'
import { Skeleton } from '@/components/ui/skeleton'
import { formatTime } from '@/lib/calendar-preferences'
import { encryptString } from '@/lib/crypto/e2ee'
import { MINUTE, SLOT_MINUTES } from '@/lib/agenda'
import { projectHomeTasks, projectHomeTimeline, type DayTask } from '@/lib/home-timeline'
import { localDateKey } from '@/lib/today'
import type { AgendaBlock, CalendarEventWithList, TaskWithList } from '@/types'
import { AnytimeDropTarget, DailyTimeline, TimelineOverview } from './daily-timeline'
import { QuickCapture, type CaptureContext } from './quick-capture'
import { RecentNotes } from './recent-notes'
import { TimelineDateNavigation } from './timeline-date-navigation'
import { useHomeTimeline } from './use-home-timeline'
import styles from './home-timeline.module.css'

type TaskEdit = { entry: DayTask; block?: AgendaBlock; schedule?: boolean }
type EventEdit = { event: CalendarEventWithList } | { title: string; start: number; end?: number }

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
  const [clock, setClock] = useState(() => Date.now())
  const [selectedDay, setSelectedDay] = useState<string | null>(null)
  const [positionRequest, setPositionRequest] = useState(0)
  const [expandedAnytimeDay, setExpandedAnytimeDay] = useState<string | null>(null)
  const today = localDateKey(new Date(clock))
  const day = selectedDay ?? today
  const viewingToday = day === today
  const { data, error, refresh, dispatch } = useHomeTimeline(day)
  const [capture, setCapture] = useState<CaptureContext | null>(null)
  const [editingTask, setEditingTask] = useState<TaskEdit | null>(null)
  const [editingEvent, setEditingEvent] = useState<EventEdit | null>(null)
  const [dragTitle, setDragTitle] = useState<string | null>(null)
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set())
  const pending = useRef(new Set<string>())
  const overlayOpen = Boolean(capture || editingTask || editingEvent)
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 5 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 220, tolerance: 6 } }),
    useSensor(KeyboardSensor),
  )

  useEffect(() => {
    const tick = () => setClock(Date.now())
    const timer = window.setInterval(tick, 15_000)
    document.addEventListener('visibilitychange', tick)
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', tick) }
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

  async function changeTask(taskId: string, operation: () => Promise<void>) {
    if (pending.current.has(taskId)) return
    pending.current.add(taskId)
    setBusy(new Set(pending.current))
    try {
      await operation()
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : 'The task could not be updated.')
      refresh()
    } finally {
      pending.current.delete(taskId)
      setBusy(new Set(pending.current))
    }
  }

  function complete(entry: DayTask, completed: boolean) {
    const { task, occurrence } = entry
    void changeTask(task.id, async () => {
      const details = { type: 'complete' as const, taskId: task.id, occurrenceId: occurrence?.id }
      dispatch({ ...details, completed })
      try {
        if (occurrence) await updateTaskOccurrenceCompleted(occurrence.id, completed)
        else await updateTaskCompleted(task.id, completed, day)
        notifyTasksChanged()
      } catch (failure) {
        dispatch({ ...details, completed: task.completed })
        throw failure
      }
    })
  }

  function assignDay(task: TaskWithList) {
    void changeTask(task.id, async () => {
      const added = await selectTaskForDay(task.id, day)
      notifyTasksChanged()
      if (added) showUndo('Added to Anytime', async () => {
        await removeTaskFromDay(task.id, day)
        notifyTasksChanged()
      })
    })
  }

  function moveToAnytime(block: AgendaBlock) {
    const blockId = block.id
    if (!blockId) return
    void changeTask(block.task_id, async () => {
      const added = !block.occurrence && await selectTaskForDay(block.task_id, day)
      try {
        if (block.occurrence) await skipTimeBlock(blockId)
        else await removeTimeBlock(blockId)
      } catch (failure) {
        if (added) await removeTaskFromDay(block.task_id, day).catch(() => {})
        throw failure
      }
      notifyPlanTimeChanged('home')
      const stillScheduled = timeline?.activities.some(activity => activity.kind === 'task'
        && activity.block.task_id === block.task_id && activity.block.id !== blockId)
      const occurrenceOnAnotherDay = block.occurrence && block.occurrence.occurrence_date !== day
      showUndo(stillScheduled || occurrenceOnAnotherDay ? 'Time block removed' : 'Moved to Anytime', async () => {
        if (block.occurrence) await restoreTimeBlock(blockId)
        else await saveTimeBlock(block.task_id, block.starts_at, block.ends_at, undefined, undefined, true)
        try {
          if (added) await removeTaskFromDay(block.task_id, day)
        } finally {
          notifyPlanTimeChanged('home')
        }
      })
    })
  }

  function finishDrag({ active, over }: DragEndEvent) {
    setDragTitle(null)
    if (!over) return
    const source = active.data.current
    const target = over.data.current
    if (source?.kind === 'timeline-session' && target?.kind === 'timeline-anytime') {
      moveToAnytime(source.block as AgendaBlock)
    } else if (target?.kind === 'timeline-gap' && target.slot) {
      const { start, end } = target.slot as NonNullable<CaptureContext['slot']>
      const startsAt = new Date(start).toISOString()
      const endsAt = new Date(end).toISOString()
      if (source?.kind === 'timeline-session') {
        const block = source.block as AgendaBlock
        if (!block.id) return
        void changeTask(block.task_id, async () => {
          await saveTimeBlock(block.task_id, startsAt, block.ends_at ? endsAt : null, block.id, block.occurrence_id, true)
          notifyPlanTimeChanged('home')
          showUndo('Task rescheduled', async () => {
            await saveTimeBlock(block.task_id, block.starts_at, block.ends_at, block.id, block.occurrence_id, true)
            notifyPlanTimeChanged('home')
          })
        })
      } else if (source?.kind === 'task') {
        const task = source.task as TaskWithList
        const occurrence = data?.occurrences.find(item => item.task_id === task.id)
        void changeTask(task.id, async () => {
          const block = await saveTimeBlock(task.id, startsAt, endsAt, undefined, occurrence?.id)
          notifyPlanTimeChanged('home')
          if (block.id) showUndo('Task scheduled', async () => {
            await removeTimeBlock(block.id!)
            notifyPlanTimeChanged('home')
          })
        })
      }
    }
  }

  async function captureTask(title: string, context: CaptureContext) {
    if (!masterKey) return false
    let task: TaskWithList
    try {
      task = await createTask({
        title: await encryptString(title, masterKey),
        notes: '', listId: null, categoryId: null, dueDate: null, dueTime: null, focused: false,
      })
    } catch {
      toast.error('The task could not be created. Try again.')
      return false
    }

    try {
      if (context.slot) {
        const { start, end } = context.slot
        await saveTimeBlock(task.id, new Date(start).toISOString(), new Date(end).toISOString())
        notifyPlanTimeChanged('home')
      } else if (context.day) {
        await selectTaskForDay(task.id, context.day)
        notifyTasksChanged()
      } else {
        notifyTasksChanged()
      }
      toast.success(context.slot ? 'Task scheduled' : context.day ? 'Added to Anytime' : 'Task captured')
    } catch {
      notifyTasksChanged()
      toast.error('Task captured in Unscheduled. Its plan could not be saved.')
    }
    return true
  }

  function captureEvent(title: string, context: CaptureContext) {
    const start = context.slot?.start ?? new Date(day + 'T09:00:00').getTime()
    setCapture(null)
    setEditingEvent({ title, start, end: context.slot?.end })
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

  function renderTask(entry: DayTask, section: 'anytime' | 'unscheduled' | 'overdue') {
    const { task } = entry
    return <TaskItem key={task.id} task={task} lists={data!.lists} categories={data!.categories}
      currentListId={null} isInbox={false} highlighted={false} shouldHideCompleted={false}
      canReorder={false} canDrag={!task.completed} dragDisabled={busy.has(task.id)}
      compact homeWidgetStyle dense showCategory
      occurrence={occurrenceContext({ entry })}
      handleOnComplete={(_, completed) => complete(entry, completed)}
      handleOnRename={(id, title) => {
        if (!masterKey) return
        if (entry.occurrence) {
          setEditingTask({ entry })
          return
        }
        void changeTask(id, async () => { await renameTask(id, await encryptString(title, masterKey)) })
      }}
      handleOnDueDateChange={(id, date) => { void changeTask(id, async () => { await updateTaskDueDate(id, date) }) }}
      handleOnNotesChange={(id, notes) => {
        if (masterKey) void changeTask(id, async () => { await updateTaskNotes(id, notes ? await encryptString(notes, masterKey) : '') })
      }}
      handleOnDelete={id => { void changeTask(id, async () => { await deleteTask(id) }) }}
      handleOnChangeCategory={async (id, categoryId) => { await changeTaskCategory(id, categoryId) }}
      extraMenuItems={<>
        {!task.completed && <DropdownMenuItem onSelect={() => setEditingTask({ entry, schedule: true })}><CalendarClock /> Schedule task</DropdownMenuItem>}
        {section !== 'anytime' && <DropdownMenuItem onSelect={() => assignDay(task)}><Plus /> Add to Anytime</DropdownMenuItem>}
      </>}
    />
  }

  const anytime = sections?.anytime.filter(entry => !entry.task.completed) ?? []
  const completed = sections?.anytime.filter(entry => entry.task.completed) ?? []
  const expandedAnytime = expandedAnytimeDay === day
  const visibleAnytime = expandedAnytime ? anytime : anytime.slice(0, 5)
  const lists = data?.lists ?? []
  const categories = data?.categories ?? []
  const anytimeLabel = viewingToday ? 'Anytime today' : 'Anytime'
  const timeFormat = preferences.timeFormat
  const pickDay = (date: string) => {
    setSelectedDay(date === today ? null : date)
    if (date === today) setPositionRequest(current => current + 1)
  }

  return (
    <div className={styles.frame}>
      <header className={`flex shrink-0 items-center justify-between gap-2 border-b px-3 sm:px-5 ${styles.bar}`}>
        <div className="flex items-center gap-2">
          <SidebarTrigger className="md:hidden" />
          <span className="text-sm font-semibold">Timeline</span>
        </div>
        <div className="flex items-center gap-1">
          <Link href="#home-anytime" className={`px-2 text-xs font-medium text-muted-foreground hover:text-foreground ${styles.anytimeJump}`}>Anytime</Link>
          <Button type="button" size="sm" variant="outline" aria-keyshortcuts="Alt+Shift+N" title="Quick capture (Alt + Shift + N)" onClick={() => setCapture({})}>
            <Plus aria-hidden="true" /> Capture
          </Button>
        </div>
      </header>

      <DndContext sensors={sensors} measuring={{ droppable: { strategy: MeasuringStrategy.Always } }}
        accessibility={{
          screenReaderInstructions: { draggable: 'Press Space to pick up the task. Use the arrow keys to move, Space to drop, or Escape to cancel. Only gaps with enough time accept the task.' },
          announcements: {
            onDragStart: () => 'Task picked up.',
            onDragOver: ({ over }) => {
              if (over?.data.current?.kind === 'timeline-anytime') return 'Over Anytime.'
              const slot = over?.data.current?.slot as CaptureContext['slot']
              return slot ? 'Available from ' + formatTime(slot.start, timeFormat) + ' to ' + formatTime(slot.end, timeFormat) : 'No drop target.'
            },
            onDragEnd: ({ over }) => over ? 'Task dropped.' : 'Task returned to its original position.',
            onDragCancel: () => 'Drag cancelled.',
          },
        }} collisionDetection={args => {
        const source = args.active.data.current?.kind
        const droppableContainers = args.droppableContainers.filter(container => {
          const kind = container.data.current?.kind
          return kind === 'timeline-gap' || (source === 'timeline-session' && kind === 'timeline-anytime')
        })
        return args.pointerCoordinates
          ? pointerWithin({ ...args, droppableContainers })
          : closestCenter({ ...args, droppableContainers })
      }} onDragStart={({ active }) => {
        const source = active.data.current
        setDragTitle(source?.task?.title ?? source?.block?.task.title ?? null)
      }} onDragCancel={() => setDragTitle(null)} onDragEnd={finishDrag}>
        <div className={styles.shell}>
          <div className={styles.workspace}>
            <section aria-label="Daily timeline" className={styles.primary}>
              <TimelineDateNavigation day={day} today={today} onDay={pickDay} />
              {error && <div role="alert" className="flex items-center justify-between gap-2 rounded-lg border p-3 text-sm">
                <p>{error}</p><Button type="button" size="sm" variant="outline" onClick={refresh}>Retry</Button>
              </div>}
              {timeline ? (
                <>
                  <TimelineOverview timeline={timeline} now={viewingToday ? clock : null} timeFormat={timeFormat}
                    onEvent={event => setEditingEvent({ event })} />
                  <div key={day + ':' + positionRequest} className={styles.timelineScroll} data-timeline-scroll
                    data-empty={!timeline.activities.length || undefined} tabIndex={timeline.activities.length ? 0 : undefined}
                    role="region" aria-label={timeline.activities.length ? "Scroll the day's schedule" : "Day's schedule"}>
                    <DailyTimeline timeline={timeline} day={day} now={viewingToday ? clock : null} pastDay={day < today} timeFormat={timeFormat}
                      onEvent={event => setEditingEvent({ event })}
                      onCapture={slot => setCapture({ day, slot })}
                      onEdit={block => setEditingTask({ entry: { task: block.task, occurrence: block.occurrence ?? undefined }, block })}
                      onComplete={block => complete({ task: block.task, occurrence: block.occurrence ?? undefined }, !block.task.completed)}
                      onAnytime={moveToAnytime} isBusy={id => busy.has(id)} />
                  </div>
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
                  {!!completed.length && <details className={`mt-3 ${styles.sectionDetails}`}>
                    <summary className="cursor-pointer text-sm text-muted-foreground">Completed ({completed.length})</summary>
                    <ul className={`mt-1 ${styles.taskRows}`}>{completed.map(entry => renderTask(entry, 'anytime'))}</ul>
                  </details>}
                </AnytimeDropTarget>

                {sections && <section aria-label="Tasks to plan" className="space-y-2">
                  <details className={`group border-y py-2.5 ${styles.sectionDetails}`}>
                    <summary className="flex cursor-pointer list-none items-center gap-2 text-sm font-medium [&::-webkit-details-marker]:hidden">
                      <Inbox className="size-4 text-muted-foreground" aria-hidden="true" />
                      Unscheduled tasks <span className="text-xs tabular-nums text-muted-foreground">{sections.unscheduled.length}</span>
                      <ChevronDown className="ml-auto size-4 text-muted-foreground group-open:rotate-180" aria-hidden="true" />
                    </summary>
                    {sections.unscheduled.length ? <ul className={`mt-2 ${styles.taskRows}`}>{sections.unscheduled.map(entry => renderTask(entry, 'unscheduled'))}</ul> :
                      <p className="mt-2 text-sm text-muted-foreground">No unplanned tasks.</p>}
                  </details>
                  {viewingToday && sections.overdue.length > 0 && <details className={styles.sectionDetails}>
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
          ) : <QuickCapture label="Task title" onTask={async title => {
            const saved = await captureTask(title, capture)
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
        initialValues={'title' in editingEvent ? { title: editingEvent.title } : undefined}
        seed={'start' in editingEvent ? {
          startsAt: new Date(editingEvent.start),
          endsAt: editingEvent.end ? new Date(editingEvent.end) : undefined,
        } : undefined}
        open onOpenChange={open => { if (!open) setEditingEvent(null) }} />}
    </div>
  )
}

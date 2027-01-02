import { Category, List, TaskWithList } from '@/types'
import { format, isBefore } from 'date-fns'
import { ListPlus, Repeat, StickyNote } from 'lucide-react'
import Link from 'next/link'
import { ListEmoji } from '@/components/lists/list-emoji'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { TaskEditMoveList } from './task-edit/task-edit-move-list'
import { recurrenceLabel } from '@/lib/recurrence'
import { formatTaskDueTime } from '@/lib/calendar-tasks'
import { formatTime, type TimeFormat } from '@/lib/calendar-preferences'
import { localDateKey } from '@/lib/today'
import { listColorStyle } from '@/lib/list-colors'
import type { WorkspaceTiming } from '@/lib/tasks-workspace'
import styles from './task-row.module.css'

interface TaskDetailProps {
  task: TaskWithList
  currentListId: string | null
  lists: List[]
  isInbox: boolean
  showDueDate?: boolean
  showAddToList?: boolean
  categories?: Category[]
  showCategory?: boolean
  workspaceRow?: {
    timing?: WorkspaceTiming
    showSources: boolean
    timeFormat: TimeFormat
    openDetails: () => void
  }
}

function dateStringToLocalDate(dateString: string) {
  const [year, month, day] = dateString.split('-').map(Number)
  return new Date(year, month - 1, day)
}

function getDateString(offset = 0) {
  const date = new Date()
  date.setDate(date.getDate() + offset)

  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')

  return `${year}-${month}-${day}`
}

function getDueDateLabel(dueDate: string | null, localized = false) {
  if (!dueDate) return null

  const today = getDateString(0)
  const tomorrow = getDateString(1)
  const yesterday = getDateString(-1)

  if (dueDate === today) {
    return {
      label: 'Today',
      isOverdue: false,
    }
  }

  if (dueDate === tomorrow) {
    return {
      label: 'Tomorrow',
      isOverdue: false,
    }
  }

  if (dueDate === yesterday) {
    return {
      label: 'Yesterday',
      isOverdue: true,
    }
  }

  const dueDateObject = dateStringToLocalDate(dueDate)
  const todayObject = dateStringToLocalDate(today)

  return {
    label: localized ? new Intl.DateTimeFormat(undefined, {
      month: 'short', day: 'numeric',
      ...(dueDateObject.getFullYear() === todayObject.getFullYear() ? {} : { year: 'numeric' }),
    }).format(dueDateObject) : format(dueDateObject, 'M/dd/yyyy'),
    isOverdue: isBefore(dueDateObject, todayObject),
  }
}

export default function TaskDetail({
  task,
  lists,
  currentListId,
  isInbox,
  showDueDate = true,
  showAddToList = false,
  categories = [],
  showCategory = false,
  workspaceRow,
}: TaskDetailProps) {
  const dueDateInfo = workspaceRow ? null : getDueDateLabel(task.due_date)
  const repeatLabel = recurrenceLabel(task.recurrence_rule)

  const taskList = task.list_id
    ? lists.find((list) => list.id === task.list_id) ?? task.list
    : null
  const taskCategory = showCategory && task.category_id
    ? categories.find((category) => category.id === task.category_id)
    : null

  if (workspaceRow) {
    const timing = workspaceRow.timing
    const date = timing?.dueDate === undefined ? task.due_date : timing.dueDate
    const time = timing?.dueTime === undefined ? task.due_time : timing.dueTime
    const due = showDueDate && date && getDueDateLabel(date, true)
    const dueTime = due && formatTaskDueTime(time, undefined, workspaceRow.timeFormat)
    const start = timing?.scheduledStart
    const scheduledDay = timing?.scheduledDay
    const plannedDate = start ? new Date(start) : null
    const plannedDay = plannedDate ? getDueDateLabel(localDateKey(plannedDate), true) : null
    const showSource = workspaceRow.showSources && !isInbox && !currentListId && Boolean(taskList || task.list_id === null)
    const notes = task.notes?.trim()

    if (!due && !plannedDate && !scheduledDay && !repeatLabel && !showSource && !notes) return null
    return (
      <div className={styles.metadata}>
        {due && (
          <time dateTime={date ?? undefined} className={(due.isOverdue || timing?.group === 'overdue') && !task.completed ? 'text-destructive' : undefined}>
            Due {due.label}{dueTime ? ` at ${dueTime}` : ''}
          </time>
        )}
        {start && plannedDate && plannedDay && (
          <time dateTime={start}>Planned {plannedDay.label} at {formatTime(plannedDate, workspaceRow.timeFormat)}</time>
        )}
        {!start && scheduledDay && <time dateTime={scheduledDay}>Scheduled {getDueDateLabel(scheduledDay, true)?.label}</time>}
        {repeatLabel && <span className="inline-flex items-center gap-1" title={repeatLabel}><Repeat className="size-3" aria-hidden="true" />{repeatLabel}</span>}
        {showSource && (taskList ? (
          <Link href={`/lists/${taskList.id}?view=${taskList.default_view}`} style={listColorStyle(taskList.color)} className={styles.source}>
            <span className="truncate">{taskList.title}</span>
          </Link>
        ) : <Link href="/lists" className={styles.source}>Inbox</Link>)}
        {notes && (
          <button type="button" aria-label={`Open notes for ${task.title}`} title="Open task notes"
            className={styles.notes} onClick={workspaceRow.openDetails}>
            <StickyNote className="size-3 shrink-0" aria-hidden="true" />
            <span>{notes}</span>
          </button>
        )}
      </div>
    )
  }

  const shouldShowTaskList =
    !isInbox &&
    (task.list_id !== null
      ? currentListId !== task.list_id
      : showAddToList && lists.length > 0)

  const taskListLabel = task.list_id && taskList ? (
    <span className="flex min-w-0 items-center gap-1">
      <ListEmoji emoji={taskList.emoji} className="text-sm" />
      <span className="truncate">{taskList.title}</span>
    </span>
  ) : task.list_id === null && showAddToList && lists.length > 0 ? (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label="Add to list"
          className="inline-flex max-w-0 cursor-pointer items-center justify-center gap-1 overflow-hidden rounded-sm text-center text-primary opacity-0 outline-none transition-[max-width,opacity] duration-200 ease-out group-hover:max-w-28 group-hover:opacity-100 group-focus-within:max-w-28 group-focus-within:opacity-100 hover:text-primary/80 hover:underline focus-visible:max-w-28 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-primary/40 motion-reduce:transition-none"
        >
          <ListPlus aria-hidden="true" className="size-3.5 shrink-0" />
          <span className="whitespace-nowrap">Add to list</span>
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-48">
        <DropdownMenuLabel>Add to list</DropdownMenuLabel>
        <TaskEditMoveList
          taskId={task.id}
          lists={lists}
          currentListId={currentListId}
          taskListId={task.list_id}
          taskCategoryId={task.category_id}
          categories={categories}
        />
      </DropdownMenuContent>
    </DropdownMenu>
  ) : null

  const taskListHref = task.list_id
    ? `/lists/${task.list_id}?view=${taskList?.default_view ?? 'list'}`
    : '/today'

  return (
    <div className="flex min-w-0 flex-col gap-0.5 text-xs text-muted-foreground">
      {/* Notes */}
      {task.notes && <p>{task.notes}</p>}
      {/* Metadata */}
      {((showDueDate && dueDateInfo) || repeatLabel || (shouldShowTaskList && taskListLabel) || taskCategory) && (
        <div className="flex min-w-0 items-center gap-1.5">
          {showDueDate && dueDateInfo && (
            <span className={dueDateInfo.isOverdue ? 'text-destructive' : ''}>
              Finish by {dueDateInfo.label}
            </span>
          )}

          {repeatLabel && (
            <span className="inline-flex min-w-0 items-center gap-1 truncate text-muted-foreground/80">
              <Repeat className="size-3 shrink-0" aria-hidden="true" />
              {repeatLabel}
            </span>
          )}

          {((showDueDate && dueDateInfo) || repeatLabel) && (shouldShowTaskList && taskListLabel || taskCategory) && (
            <span className="text-muted-foreground/60">·</span>
          )}

          {shouldShowTaskList && taskListLabel && (
            <Link
              href={taskListHref}
              className="min-w-0 truncate hover:text-primary hover:cursor-pointer"
            >
              {taskListLabel}
            </Link>
          )}

          {shouldShowTaskList && taskListLabel && taskCategory && (
            <span className="text-muted-foreground/60">/</span>
          )}

          {taskCategory && (
            <span className="min-w-0 truncate">{taskCategory.title}</span>
          )}
        </div>
      )}
    </div>
  )
}

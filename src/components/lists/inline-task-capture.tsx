'use client'

import { useRef, useState, type FormEvent } from 'react'
import { SlidersHorizontal } from 'lucide-react'
import { useE2EE } from '@/components/e2ee/e2ee-provider'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { showTaskCreatedToast } from '@/components/tasks/create-task/task-created-toast'
import { TaskDialog } from '@/components/tasks/task-form/task-dialog'
import type { TaskCreationView } from '@/lib/task-creation'
import type { TaskView } from '@/lib/tasks-workspace'
import type { Category, List, TaskWithList } from '@/types'
import { queueQuickCapture } from './quick-capture-mutations'
import styles from './tasks-workspace.module.css'

export function InlineTaskCapture({ view, listId, lists, categories, day, creationView, matchesFilter, offline }: {
  view: TaskView
  offline: boolean
  listId: string | null
  lists: List[]
  categories: Category[]
  day: string
  creationView: TaskCreationView
  matchesFilter: (task: TaskWithList) => boolean
}) {
  const { masterKey, userId } = useE2EE()
  const [title, setTitle] = useState('')
  const [announcement, setAnnouncement] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)
  const draft = useRef('')
  const dueDate = !listId && view === 'upcoming' ? day : null

  function changeTitle(value: string) {
    draft.current = value
    setTitle(value)
  }

  const placeholder = dueDate ? 'Add a task due today…' : 'Add a task…'

  function clear() {
    changeTitle('')
  }

  function capture(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const name = draft.current.trim()
    if (!name || !masterKey || !navigator.onLine) return

    const task: TaskWithList = {
      id: crypto.randomUUID(),
      user_id: userId,
      list_id: listId,
      list: lists.find(list => list.id === listId) ?? null,
      category_id: null,
      title: name,
      notes: '',
      completed: false,
      focused: false,
      stashed: false,
      due_date: dueDate,
      due_time: null,
      position: 0,
      created_at: new Date().toISOString(),
    }
    queueQuickCapture(task, masterKey, saved => {
      if (!matchesFilter(saved)) showTaskCreatedToast(saved, lists, categories)
    })
    setAnnouncement(`Added ${name}`)
    clear()
    inputRef.current?.focus()
  }

  return (
    <div className={styles.capture}>
      <form onSubmit={capture} onKeyDown={event => {
        if (event.nativeEvent.isComposing) return
        if (event.key === 'Enter' && event.target instanceof HTMLInputElement) {
          event.preventDefault()
          event.currentTarget.requestSubmit()
        } else if (event.key === 'Escape') {
          event.preventDefault()
          clear()
          inputRef.current?.focus()
        }
      }}>
        <Input ref={inputRef} data-task-capture name="title" value={title} onChange={event => changeTitle(event.target.value)}
          aria-label="Task title" placeholder={placeholder} autoComplete="off" disabled={!masterKey} className={styles.captureInput} />
        <Button type="submit" variant="ghost" size="sm" disabled={!masterKey || offline || !title.trim()}>Add</Button>
      </form>
      <TaskDialog mode="create" lists={lists} categories={categories} listId={listId} creationView={creationView}
        onSaved={clear} initialValues={{ title, dueDate }}>
        <Button type="button" variant="ghost" size="icon-sm" aria-label="Add task with details" title="Add task with details" disabled={!masterKey || offline}>
          <SlidersHorizontal />
        </Button>
      </TaskDialog>
      <span className="sr-only" role="status">{announcement}</span>
    </div>
  )
}

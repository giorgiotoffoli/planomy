'use client'

import type { TaskWithList } from '@/types'
import { useRef, useState } from 'react'
import { cn } from '@/lib/utils'
import styles from './task-row.module.css'

interface TaskTitleProps {
  task: TaskWithList
  handleOnRename: (taskId: string, newName: string) => void
  workspaceRow?: boolean
  disabled?: boolean
}

export function TaskTitle({ task, handleOnRename, workspaceRow, disabled }: TaskTitleProps) {
  const [editing, setEditing] = useState(false)
  const finished = useRef(false)
  const restoreFocus = useRef(false)
  const completedStyle = task.completed ? 'opacity-75 line-through' : ''

  function finish(value: string | null, focusTitle = false) {
    if (finished.current) return
    finished.current = true
    restoreFocus.current = focusTitle
    const title = value?.trim()
    if (title && title !== task.title.trim()) handleOnRename(task.id, title)
    setEditing(false)
  }

  function startEditing() {
    finished.current = false
    setEditing(true)
  }

  if (editing) {
    return (
      <input
        className={cn(workspaceRow ? styles.titleInput :
          'inline-block min-w-0 flex-1 bg-transparent outline-none underline decoration-blue-500', completedStyle)}
        type="text"
        aria-label="Edit task title"
        defaultValue={task.title}
        autoFocus
        onFocus={event => { if (workspaceRow) event.currentTarget.select() }}
        onClick={event => event.stopPropagation()}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing) return
          if (event.key === 'Enter') {
            event.preventDefault()
            finish(event.currentTarget.value, workspaceRow)
          } else if (event.key === 'Escape') {
            event.preventDefault()
            event.stopPropagation()
            finish(null, workspaceRow)
          }
        }}
        onBlur={event => finish(event.currentTarget.value)}
      />
    )
  }

  if (!workspaceRow) {
    return <span className={completedStyle} onClick={startEditing}>{task.title}</span>
  }

  return (
    <button type="button" disabled={disabled} className={cn(styles.title, completedStyle)}
      aria-label={`Rename ${task.title}`} onClick={startEditing}
      ref={node => {
        if (node && restoreFocus.current) {
          restoreFocus.current = false
          node.focus({ preventScroll: true })
        }
      }}>
      {task.title}
    </button>
  )
}

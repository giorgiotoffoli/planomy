'use client'

import { toast } from 'sonner'
import { createTask } from '@/components/tasks/actions'
import { notifyTasksChanged } from '@/components/tasks/mutations'
import { clientMutationQueue } from '@/lib/client-mutation-queue'
import { decryptString, encryptString } from '@/lib/crypto/e2ee'
import type { TaskWithList } from '@/types'

const pendingCaptures = new Map<string, TaskWithList>()

export function getPendingCaptures(userId: string) {
  return [...pendingCaptures.values()].filter(task => task.user_id === userId)
}

export function queueQuickCapture(task: TaskWithList, masterKey: Uint8Array, onSaved?: (task: TaskWithList) => void) {
  if (pendingCaptures.has(task.id)) return

  const change = { taskId: task.id, operation: 'upsert' as const, task }
  const toastId = `task-capture:${task.id}`
  pendingCaptures.set(task.id, task)
  toast.dismiss(toastId)
  notifyTasksChanged({ ...change, phase: 'optimistic' })

  void clientMutationQueue.enqueue(`task:${task.id}`, {
    fields: ['*'],
    rollback: () => {
      pendingCaptures.delete(task.id)
      notifyTasksChanged({ taskId: task.id, operation: 'delete', phase: 'rollback' })
    },
    persist: async () => {
      const saved = await createTask({
        id: task.id,
        title: await encryptString(task.title, masterKey),
        notes: '',
        listId: task.list_id,
        categoryId: null,
        dueDate: task.due_date,
        dueTime: task.due_time,
        focused: false,
      }, task.user_id)
      const decrypted = {
        ...saved,
        title: await decryptString(saved.title, masterKey),
        notes: saved.notes ? await decryptString(saved.notes, masterKey) : saved.notes,
        list: saved.list ? {
          ...saved.list,
          title: await decryptString(saved.list.title, masterKey),
          emoji: saved.list.emoji ? await decryptString(saved.list.emoji, masterKey) : null,
        } : null,
      }
      pendingCaptures.delete(task.id)
      notifyTasksChanged({ ...change, task: decrypted, phase: 'committed' })
      onSaved?.(decrypted)
    },
    onFailure: () => toast.error('Task could not be added.', {
      id: toastId,
      action: { label: 'Retry', onClick: () => queueQuickCapture(task, masterKey, onSaved) },
    }),
  })
}

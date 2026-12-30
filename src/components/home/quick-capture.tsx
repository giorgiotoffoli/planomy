'use client'

import { useRef, useState, type FormEvent } from 'react'
import { ArrowUp, CalendarPlus, StickyNote } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

type QuickCaptureIds = { taskId: string; blockId: string }

export type CaptureContext = { day?: string; slot?: { start: number; end: number } }

export function QuickCapture({
  label,
  onTask,
  onEvent,
  onNote,
}: {
  label: string
  onTask: (title: string, ids: QuickCaptureIds) => Promise<boolean>
  onEvent?: (title: string) => void
  onNote?: (title: string) => Promise<boolean>
}) {
  const [title, setTitle] = useState('')
  const [saving, setSaving] = useState(false)
  const pending = useRef(false)
  const taskIds = useRef<QuickCaptureIds | null>(null)

  async function save(action: (value: string) => Promise<boolean>) {
    if (pending.current) return
    pending.current = true
    setSaving(true)
    try {
      if (await action(title.trim())) setTitle('')
    } finally {
      pending.current = false
      setSaving(false)
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    if (!title.trim() || pending.current) return
    pending.current = true
    setSaving(true)
    const ids = taskIds.current ??= { taskId: crypto.randomUUID(), blockId: crypto.randomUUID() }
    void onTask(title.trim(), ids).then(created => {
      if (created) {
        setTitle('')
        taskIds.current = null
      }
    }).finally(() => {
      pending.current = false
      setSaving(false)
    })
  }

  return (
    <form onSubmit={submit} className="space-y-2.5">
      <div className="relative">
        <Input
          value={title}
          onChange={event => setTitle(event.target.value)}
          disabled={saving}
          aria-label={label}
          placeholder={label}
          className="h-11 rounded-xl bg-background pr-12"
        />
        <Button type="submit" variant="ghost" size="icon-sm" className="absolute top-1.5 right-1.5"
          aria-label="Create task" disabled={saving || !title.trim()}>
          <ArrowUp aria-hidden="true" />
        </Button>
      </div>
      {(onEvent || onNote) && (
        <div className="flex flex-wrap items-center gap-1">
          {onEvent && <Button type="button" variant="ghost" size="sm" disabled={saving}
            onClick={() => { onEvent(title.trim()); setTitle('') }}>
            <CalendarPlus aria-hidden="true" /> Event
          </Button>}
          {onNote && <Button type="button" variant="ghost" size="sm" disabled={saving}
            onClick={() => void save(onNote)}>
            <StickyNote aria-hidden="true" /> Note
          </Button>}
        </div>
      )}
    </form>
  )
}

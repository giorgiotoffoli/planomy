'use client'

import { useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { localTimeCandidates } from '@/lib/agenda'
import { formatReminderTime, type Reminder } from '@/lib/reminders'
import { localDateKey } from '@/lib/today'
import { useCalendarPreferences } from '@/components/settings/calendar-preferences-provider'

type LinkedTask = { id: string; title: string }
export type ReminderEditorOptions = {
  reminder?: Reminder
  linkedTask?: LinkedTask
  tasks?: readonly LinkedTask[]
}
export type ReminderDraft = {
  id: string
  title: string
  notifyAt: string
  taskId: string | null
  version?: string
}

export function ReminderEditor({ options, onClose, onSave, offline }: {
  options: ReminderEditorOptions
  onClose: () => void
  onSave: (draft: ReminderDraft) => Promise<void>
  offline: boolean
}) {
  const { reminder, linkedTask, tasks = [] } = options
  const [id] = useState(() => reminder?.id ?? crypto.randomUUID())
  const [initialTime] = useState(() => reminder ? new Date(reminder.notify_at) : new Date(Math.ceil((Date.now() + 60_000) / 900_000) * 900_000))
  const [title, setTitle] = useState(reminder?.title ?? linkedTask?.title ?? '')
  const [taskId, setTaskId] = useState(reminder?.task_id ?? linkedTask?.id ?? '')
  const [day, setDay] = useState(() => localDateKey(initialTime))
  const [time, setTime] = useState(() => `${String(initialTime.getHours()).padStart(2, '0')}:${String(initialTime.getMinutes()).padStart(2, '0')}`)
  const [occurrence, setOccurrence] = useState(() => String(Math.floor(initialTime.getTime() / 60_000) * 60_000))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const { preferences } = useCalendarPreferences()
  const candidates = localTimeCandidates(day, time)
  const selected = candidates.length === 1 ? candidates[0] : candidates.find(value => String(value) === occurrence)
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone.replaceAll('_', ' ')

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!title.trim() || selected === undefined || saving || offline) return
    setSaving(true)
    setError('')
    try {
      const notifyAt = reminder && Math.floor(initialTime.getTime() / 60_000) * 60_000 === selected
        ? reminder.notify_at : new Date(selected).toISOString()
      await onSave({ id, title: title.trim(), notifyAt, taskId: taskId || null, version: reminder?.updated_at })
      onClose()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Reminder could not be saved.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open onOpenChange={open => { if (!open && !saving) onClose() }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{reminder ? 'Edit reminder' : 'New reminder'}</DialogTitle>
          <DialogDescription>Set a notification time independently of your schedule.</DialogDescription>
        </DialogHeader>
        <form onSubmit={save} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="reminder-title">Reminder</Label>
            <Input id="reminder-title" name="title" autoComplete="off" autoFocus required value={title} maxLength={250} placeholder="What would you like to remember?"
              onChange={event => setTitle(event.target.value)} readOnly={saving} />
          </div>
          <fieldset disabled={saving} className="space-y-2">
            <legend className="mb-1 text-sm font-medium">Notify at</legend>
            <div className="grid grid-cols-2 gap-2">
              <Input type="date" name="notification-date" aria-label="Notification date" value={day} required onChange={event => { setDay(event.target.value); setOccurrence('') }} />
              <Input type="time" name="notification-time" aria-label="Notification time" value={time} required onChange={event => { setTime(event.target.value); setOccurrence('') }} />
            </div>
            <p className="text-xs text-muted-foreground">{zone}</p>
            {day && time && !candidates.length && <p role="status" className="text-xs text-destructive">This local time does not exist. Choose a different time.</p>}
            {candidates.length > 1 && <div className="space-y-1">
              <Label htmlFor="notification-occurrence">This time occurs twice</Label>
              <select id="notification-occurrence" className="w-full rounded-md border bg-background p-2 text-sm" value={occurrence}
                onChange={event => setOccurrence(event.target.value)}>
                <option value="">Choose an occurrence</option>
                {candidates.map((value, index) => <option key={value} value={value}>
                  {index === 0 ? 'First' : 'Second'} · {formatReminderTime(new Date(value).toISOString(), preferences.timeFormat, true)}
                </option>)}
              </select>
            </div>}
          </fieldset>
          {(tasks.length > 0 || taskId) && <div className="space-y-2">
            <Label htmlFor="reminder-linked-task">Linked task</Label>
            <select id="reminder-linked-task" name="task-id" className="w-full rounded-md border bg-background p-2 text-sm" value={taskId}
              disabled={saving} onChange={event => setTaskId(event.target.value)}>
              <option value="">None</option>
              {taskId && !tasks.some(task => task.id === taskId) && <option value={taskId}>{linkedTask?.title ?? 'Linked task'}</option>}
              {tasks.map(task => <option key={task.id} value={task.id}>{task.title}</option>)}
            </select>
          </div>}
          {offline && <p role="status" className="text-sm text-muted-foreground">Reconnect to save this reminder.</p>}
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose} disabled={saving}>Cancel</Button>
            <Button type="submit" disabled={!title.trim() || selected === undefined || saving || offline}>
              {saving ? 'Saving…' : reminder ? 'Save changes' : 'Create reminder'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

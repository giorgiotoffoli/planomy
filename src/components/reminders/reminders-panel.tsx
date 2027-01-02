'use client'

import { useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { Bell, BellOff, Ellipsis, Pencil, Plus, Undo2, X } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { useCalendarPreferences } from '@/components/settings/calendar-preferences-provider'
import { formatReminderTime, type Reminder } from '@/lib/reminders'
import { useReminders } from './reminders-provider'
import styles from './reminders.module.css'

export function RemindersPanel({ tasks }: { tasks: readonly { id: string; title: string }[] }) {
  const { reminders, status, offline, permission, refresh, openEditor, dismiss, enableNotifications } = useReminders()
  const { preferences } = useCalendarPreferences()
  const deepLink = useSearchParams().get('reminder')
  const openedLink = useRef<string | null>(null)
  const selected = reminders.find(row => row.id === deepLink)
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set())
  const active = reminders.filter(reminder => !reminder.dismissed_at)
  const dismissed = reminders.filter(reminder => reminder.dismissed_at).reverse()
  const taskNames = new Map(tasks.map(task => [task.id, task.title]))

  useEffect(() => {
    if (!deepLink) {
      openedLink.current = null
      return
    }
    if (!selected || selected.title === null || openedLink.current === deepLink) return
    const timer = window.setTimeout(() => {
      openedLink.current = deepLink
      openEditor({ reminder: selected, tasks })
    }, 0)
    return () => window.clearTimeout(timer)
  }, [deepLink, openEditor, selected, tasks])

  async function changeDismissed(reminder: Reminder, value: boolean) {
    setBusy(current => new Set(current).add(reminder.id))
    try {
      await dismiss(reminder, value)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Reminder could not be updated.')
    } finally {
      setBusy(current => {
        const next = new Set(current)
        next.delete(reminder.id)
        return next
      })
    }
  }

  function renderRow(reminder: Reminder) {
    const title = reminder.title ?? 'Unreadable reminder'
    const linkedTask = reminder.task_id ? taskNames.get(reminder.task_id) : null
    const disabled = offline || busy.has(reminder.id)
    return (
      <li key={reminder.id} className={styles.row} data-reminder-id={reminder.id}>
        <div className={styles.rowText}>
          <span>{title}</span>
          <div className={styles.rowDetails}>
            <time dateTime={reminder.notify_at}>Notify {formatReminderTime(reminder.notify_at, preferences.timeFormat, true)}</time>
            {linkedTask && <span title={linkedTask}>Linked task · {linkedTask}</span>}
            {reminder.notified_at && !reminder.dismissed_at && <span>Alert sent</span>}
          </div>
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button type="button" size="icon-sm" variant="ghost" aria-label={`Actions for ${title}`} disabled={disabled}>
              <Ellipsis aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem disabled={reminder.title === null} onSelect={() => openEditor({ reminder, tasks })}>
              <Pencil aria-hidden="true" /> Edit
            </DropdownMenuItem>
            {reminder.dismissed_at
              ? <DropdownMenuItem onSelect={() => void changeDismissed(reminder, false)}><Undo2 aria-hidden="true" /> Restore</DropdownMenuItem>
              : <DropdownMenuItem onSelect={() => void changeDismissed(reminder, true)}><X aria-hidden="true" /> Dismiss</DropdownMenuItem>}
          </DropdownMenuContent>
        </DropdownMenu>
      </li>
    )
  }

  return (
    <div className={styles.panel}>
      <div className={styles.toolbar}>
        <Button type="button" size="sm" onClick={() => openEditor({ tasks })} disabled={offline || status === 'loading'}>
          <Plus aria-hidden="true" /> New reminder
        </Button>
        {permission === 'default' && <Button type="button" variant="ghost" size="sm" onClick={() => void enableNotifications()}>
          <Bell aria-hidden="true" /> Enable browser alerts
        </Button>}
      </div>
      <p className={styles.status}>
        {offline ? 'Offline. Saved reminders stay visible. Reconnect to make changes or receive alerts.'
          : permission === 'granted' ? 'Browser alerts are on. Keep Planomy open and unlocked to receive them.'
            : permission === 'denied' ? <><BellOff aria-hidden="true" /> Browser alerts are blocked. You can change this in site settings. In-app alerts are available.</>
              : 'Planomy shows in-app alerts while this workspace is open and unlocked.'}
      </p>
      {status === 'error' && <p role="status" className={styles.status}>
        Reminders could not be refreshed. <Button type="button" size="sm" variant="ghost" onClick={() => void refresh()}>Retry</Button>
      </p>}
      {status === 'loading' ? <p role="status" className={styles.status}>Loading reminders…</p>
        : active.length ? <ul>{active.map(renderRow)}</ul>
          : status !== 'error' && <p className={styles.empty}>No active reminders.</p>}
      {dismissed.length > 0 && (
        <details className={styles.archive}>
          <summary>Dismissed ({dismissed.length})</summary>
          <ul>{dismissed.map(renderRow)}</ul>
        </details>
      )}
    </div>
  )
}

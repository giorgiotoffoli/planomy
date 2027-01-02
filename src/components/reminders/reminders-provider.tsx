'use client'

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { useE2EE } from '@/components/e2ee/e2ee-provider'
import { decryptString, encryptString, isEncryptedString } from '@/lib/crypto/e2ee'
import { compareReminders, reminderHref, type Reminder, type ReminderRow } from '@/lib/reminders'
import { claimDueReminders, getReminders, saveEncryptedReminder, setReminderDismissed } from './actions'
import { ReminderEditor, type ReminderDraft, type ReminderEditorOptions } from './reminder-editor'

type Permission = NotificationPermission | 'unavailable'
type RemindersContext = {
  reminders: readonly Reminder[]
  status: 'loading' | 'ready' | 'error'
  offline: boolean
  permission: Permission
  refresh: () => Promise<void>
  openEditor: (options?: ReminderEditorOptions) => void
  dismiss: (reminder: Reminder, dismissed: boolean) => Promise<void>
  enableNotifications: () => Promise<void>
}

const Context = createContext<RemindersContext | null>(null)
const REFRESH_INTERVAL = 30_000

function browserPermission(): Permission {
  return typeof Notification === 'undefined' || !window.isSecureContext ? 'unavailable' : Notification.permission
}

async function decryptReminder(row: ReminderRow, key: Uint8Array): Promise<Reminder> {
  const { encrypted_title, ...metadata } = row
  try {
    if (isEncryptedString(encrypted_title)) return { ...metadata, title: await decryptString(encrypted_title, key) }
  } catch {
    // Preserve the record without revealing invalid ciphertext in the UI.
  }
  return { ...metadata, title: null }
}

export function RemindersProvider({ children }: { children: ReactNode }) {
  const { userId, masterKey } = useE2EE()
  const router = useRouter()
  const [reminders, setReminders] = useState<Reminder[]>([])
  const [status, setStatus] = useState<RemindersContext['status']>('loading')
  const [offline, setOffline] = useState(false)
  const [permission, setPermission] = useState<Permission>('unavailable')
  const [editor, setEditor] = useState<ReminderEditorOptions | null>(null)
  const version = useRef(0)
  const alive = useRef(false)
  const claiming = useRef(false)
  const lastClaim = useRef(0)
  const written = useRef(0)

  const refresh = useCallback(async () => {
    if (!masterKey || !navigator.onLine || written.current) return
    const request = ++version.current
    try {
      const encrypted = await getReminders(userId)
      const next = await Promise.all(encrypted.map(row => decryptReminder(row, masterKey)))
      if (alive.current && request === version.current) {
        setReminders(next.sort(compareReminders))
        setStatus('ready')
      }
    } catch {
      if (alive.current && request === version.current) setStatus('error')
    }
  }, [masterKey, userId])

  useEffect(() => {
    alive.current = true
    function sync() {
      setPermission(browserPermission())
      setOffline(!navigator.onLine)
      if (navigator.onLine) void refresh()
    }
    const initial = window.setTimeout(sync, 0)
    const interval = window.setInterval(sync, REFRESH_INTERVAL)
    window.addEventListener('online', sync)
    window.addEventListener('offline', sync)
    window.addEventListener('focus', sync)
    document.addEventListener('visibilitychange', sync)
    return () => {
      alive.current = false
      window.clearTimeout(initial)
      window.clearInterval(interval)
      window.removeEventListener('online', sync)
      window.removeEventListener('offline', sync)
      window.removeEventListener('focus', sync)
      document.removeEventListener('visibilitychange', sync)
    }
  }, [refresh])

  async function mutate(persist: () => Promise<ReminderRow>) {
    if (!masterKey) throw new Error('Unlock your vault to manage reminders.')
    if (!navigator.onLine) throw new Error('Reconnect to save this reminder.')
    written.current++
    version.current++
    try {
      const saved = await decryptReminder(await persist(), masterKey)
      if (alive.current) setReminders(current => [...current.filter(row => row.id !== saved.id), saved].sort(compareReminders))
    } finally {
      written.current--
      if (alive.current && !written.current) void refresh()
    }
  }

  async function save(draft: ReminderDraft) {
    if (!masterKey) throw new Error('Unlock your vault to save reminders.')
    const { title, ...details } = draft
    const encryptedTitle = await encryptString(title, masterKey)
    await mutate(() => saveEncryptedReminder(userId, { ...details, encryptedTitle }))
  }

  async function dismiss(reminder: Reminder, dismissed: boolean) {
    await mutate(() => setReminderDismissed(userId, reminder.id, reminder.updated_at, dismissed))
  }

  async function enableNotifications() {
    if (browserPermission() !== 'default') return
    try {
      setPermission(await Notification.requestPermission())
    } catch {
      setPermission(browserPermission())
    }
  }

  useEffect(() => {
    if (offline || !masterKey || (document.hidden && permission !== 'granted')) return
    const active = reminders.filter(row => !row.dismissed_at && !row.notified_at)
    if (!active.length) return

    let timer: number
    let cancelled = false
    async function deliver() {
      if (cancelled || !alive.current) return
      if (!navigator.onLine || (document.hidden && browserPermission() !== 'granted') || claiming.current || written.current) {
        timer = window.setTimeout(deliver, REFRESH_INTERVAL)
        return
      }

      const now = Date.now()
      const ids = active.filter(row => Date.parse(row.notify_at) <= now).slice(0, 20).map(row => row.id)
      if (!ids.length) {
        timer = window.setTimeout(deliver, Math.max(0, Math.min(REFRESH_INTERVAL, Date.parse(active[0].notify_at) - now)))
        return
      }

      claiming.current = true
      lastClaim.current = now
      let refreshAfterClaim = true
      try {
        const claimed = await claimDueReminders(userId, ids)
        if (!alive.current) return
        if (claimed.length) {
          const receipts = new Map(claimed.map(row => [row.id, row.notified_at]))
          version.current++
          setReminders(current => current.map(row => receipts.has(row.id)
            ? { ...row, notified_at: receipts.get(row.id) ?? null } : row))
          const href = reminderHref(claimed.length === 1 ? claimed[0].id : undefined)
          const message = claimed.length === 1 ? 'A reminder is due' : `${claimed.length} reminders are due`
          const view = () => router.push(href)
          if (browserPermission() === 'granted') {
            try {
              const alert = new Notification('Planomy', { body: message })
              alert.onclick = () => { window.focus(); alert.close(); view() }
              return
            } catch {
              // Browsers without window notifications can still show the alert in Planomy.
            }
          }
          toast.info(message, { action: { label: 'View', onClick: view }, duration: 10_000 })
        }
      } catch {
        // Keep the reminder pending so a connected, unlocked client can retry.
        refreshAfterClaim = false
      } finally {
        claiming.current = false
        if (alive.current && refreshAfterClaim) void refresh()
        if (!cancelled) timer = window.setTimeout(deliver, REFRESH_INTERVAL)
      }
    }
    const wait = Math.max(0, Date.parse(active[0].notify_at) - Date.now(), lastClaim.current + 5000 - Date.now())
    timer = window.setTimeout(deliver, Math.min(wait, REFRESH_INTERVAL))
    return () => { cancelled = true; window.clearTimeout(timer) }
  }, [masterKey, offline, permission, refresh, reminders, router, userId])

  return (
    <Context.Provider value={{ reminders, status, offline, permission, refresh, openEditor: (options = {}) => setEditor(options), dismiss, enableNotifications }}>
      {children}
      {editor && <ReminderEditor key={editor.reminder?.id ?? editor.linkedTask?.id ?? 'new'} options={editor} onClose={() => setEditor(null)} onSave={save} offline={offline} />}
    </Context.Provider>
  )
}

export function useReminders() {
  const context = useContext(Context)
  if (!context) throw new Error('useReminders must be used within RemindersProvider.')
  return context
}

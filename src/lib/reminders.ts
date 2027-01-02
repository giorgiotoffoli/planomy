import type { Tables } from './supabase/database-types'
import { localDateKey } from './today.ts'

export type ReminderRow = Tables<'reminders'>
export type Reminder = Omit<ReminderRow, 'encrypted_title'> & { title: string | null }

export function reminderHref(id?: string) {
  return id ? `/lists?view=reminders&reminder=${encodeURIComponent(id)}` : '/lists?view=reminders'
}

export function compareReminders(a: Reminder, b: Reminder) {
  return Date.parse(a.notify_at) - Date.parse(b.notify_at) || a.id.localeCompare(b.id)
}

export function formatReminderTime(instant: string, timeFormat: '12h' | '24h', includeDate = false) {
  return new Intl.DateTimeFormat(undefined, {
    ...(includeDate ? { month: 'short', day: 'numeric', year: 'numeric' } : {}),
    hour: 'numeric', minute: '2-digit', hour12: timeFormat === '12h',
    timeZoneName: includeDate ? 'short' : undefined,
  }).format(new Date(instant))
}

type ReminderCard = { id: string; taskId: string; startsAt?: number }

/** Presentation only. Reminders never enter the commitment or free-time model. */
export function placeDayReminders(reminders: readonly Reminder[], day: string, cards: readonly ReminderCard[]) {
  const cardsByTask = new Map<string, ReminderCard[]>()
  for (const card of cards) {
    const existing = cardsByTask.get(card.taskId)
    if (existing) existing.push(card)
    else cardsByTask.set(card.taskId, [card])
  }
  const badges = new Map<string, Reminder[]>()
  const standalone: Reminder[][] = []
  for (const reminder of [...reminders].sort(compareReminders)) {
    const time = Date.parse(reminder.notify_at)
    if (reminder.dismissed_at || !Number.isFinite(time) || localDateKey(new Date(time)) !== day) continue
    const matching = reminder.task_id ? cardsByTask.get(reminder.task_id) : undefined
    const card = matching?.reduce((best, candidate) => {
      const distance = (item: ReminderCard) => item.startsAt === undefined ? Infinity : Math.abs(item.startsAt - time)
      return distance(candidate) < distance(best) ? candidate : best
    })
    if (card) {
      const existing = badges.get(card.id)
      if (existing) existing.push(reminder)
      else badges.set(card.id, [reminder])
      continue
    }
    const cluster = standalone.at(-1)
    if (cluster && time - Date.parse(cluster[0].notify_at) < 30 * 60_000) cluster.push(reminder)
    else standalone.push([reminder])
  }
  return { badges, standalone }
}

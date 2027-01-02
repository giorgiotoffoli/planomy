'use server'

import { createClient } from '@/lib/supabase/server'
import type { ReminderRow } from '@/lib/reminders'

async function ownerClient(expectedOwner?: string) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user || (expectedOwner && user.id !== expectedOwner)) throw new Error('Sign in to manage reminders.')
  return { supabase, owner: user.id }
}

export async function getReminders(expectedOwner: string): Promise<ReminderRow[]> {
  const { supabase, owner } = await ownerClient(expectedOwner)
  const query = supabase.from('reminders').select('*').eq('user_id', owner).order('notify_at').order('id')
  const reminders: ReminderRow[] = []
  const pageSize = 500
  for (let start = 0; ; start += pageSize) {
    const { data, error } = await query.range(start, start + pageSize - 1)
    if (error) throw new Error('Reminders could not be loaded.')
    reminders.push(...data)
    if (data.length < pageSize) return reminders
  }
}

export async function saveEncryptedReminder(expectedOwner: string, input: {
  id: string
  encryptedTitle: string
  notifyAt: string
  taskId: string | null
  version?: string
}) {
  if (input.encryptedTitle.length > 8192 || !/^e2ee:v1:[A-Za-z0-9+/=]+:[A-Za-z0-9+/=]+$/.test(input.encryptedTitle) ||
      !Number.isFinite(Date.parse(input.notifyAt))) throw new Error('Check the reminder details.')
  const { supabase, owner } = await ownerClient(expectedOwner)
  const fields = { encrypted_title: input.encryptedTitle, notify_at: input.notifyAt, task_id: input.taskId }
  if (input.version) {
    const { data, error } = await supabase.from('reminders').update(fields)
      .eq('user_id', owner).eq('id', input.id).eq('updated_at', input.version).select().maybeSingle()
    if (error) throw new Error('Reminder could not be saved.')
    if (!data) throw new Error('This reminder changed on another device. Reopen it and try again.')
    return data
  }

  const { error } = await supabase.from('reminders')
    .upsert({ ...fields, id: input.id, user_id: owner }, { onConflict: 'id', ignoreDuplicates: true })
  if (error) throw new Error('Reminder could not be created.')
  const { data, error: readError } = await supabase.from('reminders').select().eq('user_id', owner).eq('id', input.id).single()
  if (readError) throw new Error('Reminder could not be confirmed. Try saving again.')
  return data
}

export async function setReminderDismissed(expectedOwner: string, id: string, version: string, dismissed: boolean) {
  const { supabase, owner } = await ownerClient(expectedOwner)
  const { data, error } = await supabase.from('reminders')
    .update({ dismissed_at: dismissed ? new Date().toISOString() : null })
    .eq('user_id', owner).eq('id', id).eq('updated_at', version).select().maybeSingle()
  if (error) throw new Error('Reminder could not be updated.')
  if (!data) throw new Error('This reminder changed on another device. Refresh and try again.')
  return data
}

export async function claimDueReminders(expectedOwner: string, ids: string[]) {
  if (!ids.length || ids.length > 20) return []
  const { supabase, owner } = await ownerClient(expectedOwner)
  const now = new Date().toISOString()
  // The guarded update claims a due reminder once across tabs and devices.
  const { data, error } = await supabase.from('reminders').update({ notified_at: now })
    .eq('user_id', owner).in('id', ids).is('dismissed_at', null).is('notified_at', null)
    .lte('notify_at', now).select('id, notified_at')
  if (error) throw new Error('Reminders could not be checked.')
  return data
}

'use server'

import { createClient } from '@/lib/supabase/server'
import { isDateKey } from '@/lib/today'
import type { WorkspaceSchedule } from '@/lib/tasks-workspace'
import { redirect } from 'next/navigation'

export async function getWorkspaceSchedule(firstOccurrenceDay: string, startsAt: string): Promise<WorkspaceSchedule> {
  const start = Date.parse(startsAt)
  if (!isDateKey(firstOccurrenceDay) || !Number.isFinite(start) || new Date(start).toISOString() !== startsAt) {
    throw new Error('Choose a valid schedule date.')
  }
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/auth')

  const occurrences = supabase.from('task_occurrences')
    .select('task_id, occurrence_date, completed, skipped, cancelled, override_data, sessions:task_time_blocks!task_time_blocks_owned_occurrence(session_index)')
    .eq('user_id', user.id)
    .or(`occurrence_date.gte.${firstOccurrenceDay},and(completed.eq.false,skipped.eq.false,cancelled.eq.false)`)
    .order('occurrence_date').order('id')
  const blocks = supabase.from('task_time_blocks')
    .select('task_id, starts_at, ends_at, occurrence:task_occurrences!task_time_blocks_owned_occurrence(occurrence_date, completed, skipped, cancelled)')
    .eq('user_id', user.id).eq('status', 'scheduled')
    .or(`starts_at.gte.${startsAt},ends_at.gt.${startsAt}`)
    .order('starts_at').order('id')
  const result: WorkspaceSchedule = { blocks: [], occurrences: [] }
  const pageSize = 500
  for (let offset = 0; ; offset += pageSize) {
    const [occurrencePage, blockPage] = await Promise.all([
      occurrences.range(offset, offset + pageSize - 1),
      blocks.range(offset, offset + pageSize - 1),
    ])
    if (occurrencePage.error) throw new Error(occurrencePage.error.message)
    if (blockPage.error) throw new Error(blockPage.error.message)
    for (const row of occurrencePage.data) {
      const timing = row.override_data && typeof row.override_data === 'object' && !Array.isArray(row.override_data)
        ? row.override_data : null
      result.occurrences.push({
        taskId: row.task_id,
        day: row.occurrence_date,
        inactive: row.completed || row.skipped || row.cancelled,
        ...(typeof timing?.dueDate === 'string' || timing?.dueDate === null ? { dueDate: timing.dueDate } : {}),
        ...(typeof timing?.dueTime === 'string' || timing?.dueTime === null ? { dueTime: timing.dueTime } : {}),
        storedSlots: row.sessions.flatMap(session => session.session_index === null ? [] : [session.session_index]),
      })
    }
    for (const row of blockPage.data) {
      if (row.occurrence?.completed || row.occurrence?.skipped || row.occurrence?.cancelled) continue
      result.blocks.push({ taskId: row.task_id, startsAt: row.starts_at, endsAt: row.ends_at, occurrenceDay: row.occurrence?.occurrence_date })
    }
    if (occurrencePage.data.length < pageSize && blockPage.data.length < pageSize) return result
  }
}

'use server'

import { getCalendarScheduleData } from '@/components/calendar/actions'
import { createClient } from '@/lib/supabase/server'
import { toTaskWithList } from '@/lib/supabase/domain-mappers'
import { validateCalendarRange, type CalendarRangeInput } from '@/lib/events'
import { addCalendarDays } from '@/lib/today'
import type { TaskOccurrence } from '@/types'

const planningSelection =
  '*, list:lists(id, title, emoji, default_view, color), category:categories(id, list_id, color), selections:daily_task_selections(selected_date), sessions:task_time_blocks!task_time_blocks_owned_task(occurrence_id)' as const

async function getPlanningTasks(supabase: Awaited<ReturnType<typeof createClient>>, userId: string) {
  const pageSize = 250
  const planning = []
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await supabase.from('tasks')
      .select(planningSelection)
      .eq('user_id', userId)
      .eq('sessions.status', 'scheduled')
      .order('position')
      .order('created_at', { ascending: false })
      .order('id')
      .range(offset, offset + pageSize - 1)
    if (error) throw new Error(error.message)
    planning.push(...data.map(({ selections, sessions, ...task }) => ({
      task: toTaskWithList(task),
      days: selections.map(({ selected_date }) => selected_date),
      sessionOccurrences: sessions.map(({ occurrence_id }) => occurrence_id),
    })))
    if (data.length < pageSize) return planning
  }
}

export async function getHomeTimeline(input: CalendarRangeInput) {
  const range = validateCalendarRange(input)
  if (range.endsOn !== addCalendarDays(range.startsOn, 1)) {
    throw new Error('Choose one day for the timeline.')
  }
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('Sign in to load your day.')

  const [calendar, planning] = await Promise.all([
    getCalendarScheduleData(range),
    getPlanningTasks(supabase, user.id),
  ])

  const { data: occurrences, error } = await supabase.from('task_occurrences')
    .select('*')
    .eq('user_id', user.id)
    .eq('occurrence_date', range.startsOn)
    .eq('cancelled', false)
    .eq('skipped', false)
  if (error) throw new Error(error.message)

  return {
    lists: calendar.lists,
    categories: calendar.categories,
    events: calendar.events,
    blocks: calendar.scheduledTasks,
    occurrences: occurrences as TaskOccurrence[],
    planning,
  }
}

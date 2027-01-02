'use server'

import { createClient } from '@/lib/supabase/server'
import { toTaskWithList } from '@/lib/supabase/domain-mappers'
import { redirect } from 'next/navigation'

export async function getTasks(
  view: 'inbox' | 'deadlines' | 'all' | 'completed' | 'workspace',
) {
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    redirect('/auth')
  }

  let query = supabase
    .from('tasks')
    .select('*, list:lists (title, id, emoji, default_view, color), category:categories(id, list_id, color)')
    .eq('user_id', user!.id)

  switch (view) {
    case 'inbox':
      query = query.is('list_id', null).is('completed', false)
      break

    case 'deadlines':
      query = query.not('due_date', 'is', null).is('completed', false)
      break

    case 'completed':
      query = query.is('completed', true)
      break
    case 'all':
      query = query.is('completed', false)
      break

    default:
      break
  }

  if (view === 'workspace') {
    const tasks = []
    const pageSize = 500
    const ordered = query
      .order('position', { ascending: true })
      .order('created_at', { ascending: false })
      .order('id', { ascending: true })
    for (let start = 0; ; start += pageSize) {
      const { data, error } = await ordered.range(start, start + pageSize - 1)
      if (error) throw new Error(error.message)
      tasks.push(...data.map(toTaskWithList))
      if (data.length < pageSize) return tasks
    }
  }

  const { data: tasks, error } = await query
    .order('position', {
      ascending: true,
    })
    .order('created_at', {
      ascending: false,
    })

  if (error) {
    throw new Error(error.message)
  }

  return tasks.map(toTaskWithList)
}

export async function getDeadlineTasks() {
  return getTasks('deadlines')
}

'use server'

import { createClient } from '@/lib/supabase/server'
import type { List } from '@/types'
import { isListColor, type ListColor } from '@/lib/list-colors'
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'

export async function createList(title: string, emoji: string | null) {
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) throw new Error('Unauthorized')

  const { data, error } = await supabase.from('lists').insert([
    {
      title,
      emoji,
      user_id: user!.id,
    },
  ]).select('id').single()

  if (error) {
    throw new Error(error.message)
  }

  revalidatePath('/')
  return data.id
}

export async function deleteList(list_id: string, stayInWorkspace = false) {
  const supabase = await createClient()

  const { error: listError } = stayInWorkspace
    ? await supabase.rpc('delete_tasks_workspace_list', { p_list_id: list_id })
    : await supabase.from('lists').delete().eq('id', list_id)

  if (listError) {
    throw new Error(listError.message)
  }

  revalidatePath('/')
  if (!stayInWorkspace) redirect('/today')
}

export async function renameList(
  list_id: string,
  title: string,
  emoji: string | null,
) {
  const supabase = await createClient()

  const { error } = await supabase
    .from('lists')
    .update({ title, emoji })
    .eq('id', list_id)

  if (error) {
    throw new Error(error.message)
  }

  revalidatePath('/')
}

export async function updateListDefaultView(
  listId: string,
  defaultView: List['default_view'],
) {
  const supabase = await createClient()
  const { error } = await supabase
    .from('lists')
    .update({ default_view: defaultView })
    .eq('id', listId)

  if (error) {
    throw new Error(error.message)
  }

  revalidatePath('/')
}

export async function updateListColor(listId: string, color: ListColor) {
  if (!isListColor(color)) throw new Error('Choose an approved List color.')

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) throw new Error('Unauthorized')

  const { error } = await supabase
    .from('lists')
    .update({ color })
    .eq('id', listId)
    .eq('user_id', user.id)

  if (error) throw new Error(error.message)

  revalidatePath('/')
  revalidatePath('/calendar')
}

export async function getTasksListOrder() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('Unauthorized')
  const { data, error } = await supabase.from('user_preferences').select('*')
    .eq('user_id', user.id).maybeSingle()
  if (error) throw new Error(error.message)
  return data?.tasks_list_order ?? []
}

export async function saveTasksListOrder(ids: string[]) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('Unauthorized')
  const { data: lists, error: listsError } = await supabase.from('lists').select('id').eq('user_id', user.id)
  if (listsError) throw new Error(listsError.message)
  const owned = new Set(lists.map(list => list.id))
  const order = [...new Set(ids)].filter(id => owned.has(id))
  const { error } = await supabase.from('user_preferences')
    .upsert({ user_id: user.id, tasks_list_order: order }, { onConflict: 'user_id' })
  if (error) throw new Error(error.message)
  return order
}

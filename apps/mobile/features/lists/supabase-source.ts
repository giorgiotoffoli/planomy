import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@planomy/lib/supabase/database-types'
import { isListColor, type ListColor } from '@planomy/lib/list-colors'
import { normalizeListEmoji } from '@planomy/lib/list-emojis'
import { nativeE2EE } from '@/lib/vault/native-crypto'

type NativeClient = SupabaseClient<Database>

export type NativeListsDataSource = {
  createList: (title: string, emoji: string | null) => Promise<void>
  updateList: (listId: string, patch: { title?: string; emoji?: string | null; color?: ListColor; defaultView?: 'list' | 'board' }) => Promise<void>
  deleteList: (listId: string) => Promise<void>
  createCategory: (listId: string, title: string, color: ListColor | null) => Promise<void>
  updateCategory: (listId: string, categoryId: string, title: string, color: ListColor | null) => Promise<void>
  deleteCategory: (listId: string, categoryId: string) => Promise<void>
  reorderCategories: (listId: string, categoryIds: string[]) => Promise<void>
  reorderTasks: (listId: string | null, taskIds: string[]) => Promise<void>
  dispose: () => void
}

function fail(error: { message: string } | null) {
  if (error) throw new Error(error.message)
}

export function createSupabaseListsSource(
  client: NativeClient,
  userId: string,
  masterKey: Uint8Array,
  assertVaultActive = () => {},
): NativeListsDataSource {
  let disposed = false
  const operationKey = masterKey.slice()

  function assertActive() {
    assertVaultActive()
    if (disposed) throw new Error('Your vault is locked. Unlock it to continue.')
  }

  async function encrypt(value: string) {
    assertActive()
    const ciphertext = await nativeE2EE.encryptString(value, operationKey)
    assertActive()
    return ciphertext
  }

  async function requireOwnedList(listId: string) {
    assertActive()
    const { data, error } = await client.from('lists')
      .select('id')
      .eq('id', listId)
      .eq('user_id', userId)
      .maybeSingle()
    fail(error)
    if (!data) throw new Error('This list is no longer available.')
  }

  async function createList(title: string, emoji: string | null) {
    const cleanTitle = title.trim()
    if (!cleanTitle) throw new Error('Enter a list name.')
    if (cleanTitle.length > 120) throw new Error('List names can be up to 120 characters.')
    const cleanEmoji = normalizeListEmoji(emoji)
    const [encryptedTitle, encryptedEmoji] = await Promise.all([
      encrypt(cleanTitle),
      cleanEmoji ? encrypt(cleanEmoji) : Promise.resolve(null),
    ])
    assertActive()
    const { data, error } = await client.from('lists').insert({
      user_id: userId,
      title: encryptedTitle,
      emoji: encryptedEmoji,
      color: 'blue',
      default_view: 'list',
    }).select('id').maybeSingle()
    fail(error)
    if (!data) throw new Error('The list could not be created.')
  }

  async function updateList(
    listId: string,
    patch: { title?: string; emoji?: string | null; color?: ListColor; defaultView?: 'list' | 'board' },
  ) {
    await requireOwnedList(listId)
    const update: {
      title?: string
      emoji?: string | null
      color?: ListColor
      default_view?: 'list' | 'board'
    } = {}
    if (patch.title !== undefined) {
      const title = patch.title.trim()
      if (!title) throw new Error('Enter a list name.')
      if (title.length > 120) throw new Error('List names can be up to 120 characters.')
      update.title = await encrypt(title)
    }
    if (patch.emoji !== undefined) {
      const emoji = normalizeListEmoji(patch.emoji)
      update.emoji = emoji ? await encrypt(emoji) : null
    }
    if (patch.color !== undefined) {
      if (!isListColor(patch.color)) throw new Error('Choose a color from the approved palette.')
      update.color = patch.color
    }
    if (patch.defaultView !== undefined) update.default_view = patch.defaultView
    if (Object.keys(update).length === 0) return
    assertActive()
    const { data, error } = await client.from('lists').update(update)
      .eq('id', listId)
      .eq('user_id', userId)
      .select('id')
      .maybeSingle()
    fail(error)
    if (!data) throw new Error('This list is no longer available.')
  }

  async function deleteList(listId: string) {
    assertActive()
    const { data, error } = await client.from('lists').delete()
      .eq('id', listId)
      .eq('user_id', userId)
      .select('id')
      .maybeSingle()
    fail(error)
    if (!data) throw new Error('This list is no longer available.')
  }

  async function createCategory(listId: string, title: string, color: ListColor | null) {
    await requireOwnedList(listId)
    const cleanTitle = title.trim()
    if (!cleanTitle) throw new Error('Category name cannot be empty.')
    if (cleanTitle.length > 120) throw new Error('Category names can be up to 120 characters.')
    if (color !== null && !isListColor(color)) throw new Error('Choose a color from the approved palette.')
    const encryptedTitle = await encrypt(cleanTitle)
    const { data: lastCategory, error: positionError } = await client.from('categories')
      .select('position')
      .eq('list_id', listId)
      .order('position', { ascending: false })
      .limit(1)
      .maybeSingle()
    fail(positionError)
    assertActive()
    const { data, error } = await client.from('categories').insert({
      list_id: listId,
      title: encryptedTitle,
      color,
      position: (lastCategory?.position ?? -1) + 1,
    }).select('id').maybeSingle()
    fail(error)
    if (!data) throw new Error('The category could not be created.')
  }

  async function updateCategory(listId: string, categoryId: string, title: string, color: ListColor | null) {
    await requireOwnedList(listId)
    const cleanTitle = title.trim()
    if (!cleanTitle) throw new Error('Category name cannot be empty.')
    if (cleanTitle.length > 120) throw new Error('Category names can be up to 120 characters.')
    if (color !== null && !isListColor(color)) throw new Error('Choose a color from the approved palette.')
    assertActive()
    const { data, error } = await client.from('categories').update({
      title: await encrypt(cleanTitle),
      color,
    }).eq('id', categoryId).eq('list_id', listId).select('id').maybeSingle()
    fail(error)
    if (!data) throw new Error('This category is no longer available.')
  }

  async function deleteCategory(listId: string, categoryId: string) {
    await requireOwnedList(listId)
    assertActive()
    const { data, error: categoryError } = await client.from('categories')
      .select('id')
      .eq('id', categoryId)
      .eq('list_id', listId)
      .maybeSingle()
    fail(categoryError)
    if (!data) throw new Error('This category is no longer available.')
    const { error } = await client.rpc('delete_category', {
      p_category_id: categoryId,
      p_list_id: listId,
    })
    fail(error)
  }

  async function reorderCategories(listId: string, categoryIds: string[]) {
    await requireOwnedList(listId)
    if (new Set(categoryIds).size !== categoryIds.length) throw new Error('Category order contains duplicates.')
    if (!categoryIds.length) return
    const { data, error } = await client.from('categories')
      .select('id')
      .eq('list_id', listId)
      .in('id', categoryIds)
    fail(error)
    if (!data || data.length !== categoryIds.length) throw new Error('A category is no longer available.')
    const results = await Promise.all(categoryIds.map((id, position) => {
      assertActive()
      return client.from('categories').update({ position }).eq('id', id).eq('list_id', listId)
    }))
    const failed = results.find((result) => result.error)
    fail(failed?.error ?? null)
  }

  async function reorderTasks(listId: string | null, taskIds: string[]) {
    assertActive()
    if (new Set(taskIds).size !== taskIds.length) throw new Error('Task order contains duplicates.')
    if (!taskIds.length) return
    let query = client.from('tasks').select('id').eq('user_id', userId)
    query = listId ? query.eq('list_id', listId) : query.is('list_id', null)
    const { data, error } = await query.in('id', taskIds)
    fail(error)
    if (!data || data.length !== taskIds.length) throw new Error('A task is no longer available.')
    const results = await Promise.all(taskIds.map((id, position) => {
      assertActive()
      return client.from('tasks').update({ position }).eq('id', id).eq('user_id', userId)
    }))
    const failed = results.find((result) => result.error)
    fail(failed?.error ?? null)
  }

  return {
    createList,
    updateList,
    deleteList,
    createCategory,
    updateCategory,
    deleteCategory,
    reorderCategories,
    reorderTasks,
    dispose() {
      if (disposed) return
      disposed = true
      nativeE2EE.disposeMasterKey(operationKey)
    },
  }
}

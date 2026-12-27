'use server'

import { createClient } from '@/lib/supabase/server'
import type { Tables } from '@/lib/supabase/database-types'

export type EncryptedNote = Tables<'notes'>
export type EncryptedNoteFolder = Tables<'note_folders'>
export type EncryptedNoteTag = Tables<'note_tags'>
export type NoteTagLink = Tables<'note_tag_links'>

export type NotesWorkspaceData = {
  notes: EncryptedNote[]
  folders: EncryptedNoteFolder[]
  tags: EncryptedNoteTag[]
  tagLinks: NoteTagLink[]
}

type EncryptedNoteInput = {
  titleCiphertext: string
  contentCiphertext: string
  folderId: string | null
  accent?: string | null
}

type EncryptedNoteUpdate = {
  titleCiphertext?: string
  contentCiphertext?: string
  folderId?: string | null
  pinned?: boolean
  accent?: string | null
  position?: number | null
}

function isCiphertext(value: unknown): value is string {
  return typeof value === 'string' && /^e2ee:v1:[A-Za-z0-9+/]+={0,2}:[A-Za-z0-9+/]+={0,2}$/.test(value)
}

function assertCiphertext(value: unknown) {
  if (!isCiphertext(value)) {
    throw new Error('Encrypted note data is invalid. Save the note again.')
  }
}

async function getAuthenticatedUser() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) throw new Error('Sign in to access Notes.')

  return { supabase, user }
}

export async function getNotesWorkspace(): Promise<NotesWorkspaceData> {
  const { supabase, user } = await getAuthenticatedUser()
  const [notesResult, foldersResult, tagsResult, linksResult] = await Promise.all([
    supabase.from('notes').select('*').eq('user_id', user.id),
    supabase.from('note_folders').select('*').eq('user_id', user.id),
    supabase.from('note_tags').select('*').eq('user_id', user.id),
    supabase.from('note_tag_links').select('*').eq('user_id', user.id),
  ])

  if (
    notesResult.error ||
    foldersResult.error ||
    tagsResult.error ||
    linksResult.error
  ) {
    throw new Error('Notes could not be loaded. Check your connection and try again.')
  }

  return {
    notes: notesResult.data,
    folders: foldersResult.data,
    tags: tagsResult.data,
    tagLinks: linksResult.data,
  }
}

export async function createNote(input: EncryptedNoteInput): Promise<EncryptedNote> {
  assertCiphertext(input.titleCiphertext)
  assertCiphertext(input.contentCiphertext)

  const { supabase, user } = await getAuthenticatedUser()
  const { data, error } = await supabase
    .from('notes')
    .insert({
      user_id: user.id,
      folder_id: input.folderId,
      accent: input.accent,
      title: input.titleCiphertext,
      content: input.contentCiphertext,
    })
    .select('*')
    .single()

  if (error || !data) throw new Error('The note could not be created. Try again.')
  return data
}

export async function updateNote(
  noteId: string,
  update: EncryptedNoteUpdate,
) {
  if (update.titleCiphertext !== undefined) assertCiphertext(update.titleCiphertext)
  if (update.contentCiphertext !== undefined) assertCiphertext(update.contentCiphertext)

  const { supabase, user } = await getAuthenticatedUser()
  const patch: {
    title?: string
    content?: string
    folder_id?: string | null
    pinned?: boolean
    accent?: string | null
    sort_position?: number | null
    updated_at?: string
  } = {}
  if (update.titleCiphertext !== undefined || update.contentCiphertext !== undefined) {
    patch.updated_at = new Date().toISOString()
  }

  if (update.titleCiphertext !== undefined) patch.title = update.titleCiphertext
  if (update.contentCiphertext !== undefined) patch.content = update.contentCiphertext
  if (update.folderId !== undefined) patch.folder_id = update.folderId
  if (update.pinned !== undefined) patch.pinned = update.pinned
  if (update.accent !== undefined) patch.accent = update.accent
  if (update.position !== undefined) patch.sort_position = update.position

  const { data, error } = await supabase
    .from('notes')
    .update(patch)
    .eq('id', noteId)
    .eq('user_id', user.id)
    .select('updated_at')
    .maybeSingle()

  if (error || !data) throw new Error('The note could not be saved. Try again.')
  return data.updated_at
}

export async function moveNote(noteId: string, folderId: string | null) {
  return updateNote(noteId, { folderId })
}

export async function setNotePinned(noteId: string, pinned: boolean) {
  return updateNote(noteId, { pinned })
}

export async function softDeleteNote(noteId: string) {
  const { supabase, user } = await getAuthenticatedUser()
  const { data, error } = await supabase
    .from('notes')
    .update({ deleted_at: new Date().toISOString(), updated_at: new Date().toISOString() })
    .eq('id', noteId)
    .eq('user_id', user.id)
    .is('deleted_at', null)
    .select('id')
    .maybeSingle()

  if (error || !data) throw new Error('The note could not be moved to Recently Deleted.')
}

export async function restoreNote(noteId: string) {
  const { supabase, user } = await getAuthenticatedUser()
  const { data, error } = await supabase
    .from('notes')
    .update({ deleted_at: null, updated_at: new Date().toISOString() })
    .eq('id', noteId)
    .eq('user_id', user.id)
    .not('deleted_at', 'is', null)
    .select('id')
    .maybeSingle()

  if (error || !data) throw new Error('The note could not be restored.')
}

export async function permanentlyDeleteNote(noteId: string) {
  const { supabase, user } = await getAuthenticatedUser()
  const { data, error } = await supabase
    .from('notes')
    .delete()
    .eq('id', noteId)
    .eq('user_id', user.id)
    .not('deleted_at', 'is', null)
    .select('id')
    .maybeSingle()

  if (error || !data) throw new Error('The note could not be permanently deleted.')
}

export async function createNoteFolder(
  nameCiphertext: string,
  parentId: string | null,
): Promise<EncryptedNoteFolder> {
  assertCiphertext(nameCiphertext)
  const { supabase, user } = await getAuthenticatedUser()

  if (parentId) {
    const { data, error } = await supabase
      .from('note_folders')
      .select('id')
      .eq('id', parentId)
      .eq('user_id', user.id)
      .maybeSingle()
    if (error || !data) throw new Error('Choose a folder that still exists.')
  }

  const { data, error } = await supabase
    .from('note_folders')
    .insert({ user_id: user.id, parent_id: parentId, name: nameCiphertext })
    .select('*')
    .single()

  if (error || !data) throw new Error('The folder could not be created.')
  return data
}

export async function renameNoteFolder(folderId: string, nameCiphertext: string) {
  assertCiphertext(nameCiphertext)
  const { supabase, user } = await getAuthenticatedUser()
  const { data, error } = await supabase
    .from('note_folders')
    .update({ name: nameCiphertext, updated_at: new Date().toISOString() })
    .eq('id', folderId)
    .eq('user_id', user.id)
    .select('id')
    .maybeSingle()

  if (error || !data) throw new Error('The folder could not be renamed.')
}

export async function updateFolderAppearance(folderId: string, patch: { accent?: string | null; sort_position?: number }) {
  const { supabase, user } = await getAuthenticatedUser()
  const { data, error } = await supabase
    .from('note_folders')
    .update({ accent: patch.accent, sort_position: patch.sort_position })
    .eq('id', folderId)
    .eq('user_id', user.id)
    .select('id')
    .maybeSingle()
  if (error || !data) throw new Error('The folder change could not be saved.')
}

export async function deleteNoteFolder(folderId: string) {
  const { supabase, user } = await getAuthenticatedUser()
  const { data, error } = await supabase
    .from('note_folders')
    .delete()
    .eq('id', folderId)
    .eq('user_id', user.id)
    .select('id')
    .maybeSingle()

  if (error || !data) throw new Error('The folder could not be deleted.')
}

export async function createNoteTag(nameCiphertext: string): Promise<EncryptedNoteTag> {
  assertCiphertext(nameCiphertext)
  const { supabase, user } = await getAuthenticatedUser()
  const { data, error } = await supabase
    .from('note_tags')
    .insert({ user_id: user.id, name: nameCiphertext })
    .select('*')
    .single()

  if (error || !data) throw new Error('The tag could not be created.')
  return data
}

export async function renameNoteTag(tagId: string, nameCiphertext: string) {
  assertCiphertext(nameCiphertext)
  const { supabase, user } = await getAuthenticatedUser()
  const { data, error } = await supabase
    .from('note_tags')
    .update({ name: nameCiphertext, updated_at: new Date().toISOString() })
    .eq('id', tagId)
    .eq('user_id', user.id)
    .select('id')
    .maybeSingle()

  if (error || !data) throw new Error('The tag could not be renamed.')
}

export async function deleteNoteTag(tagId: string) {
  const { supabase, user } = await getAuthenticatedUser()
  const { data, error } = await supabase
    .from('note_tags')
    .delete()
    .eq('id', tagId)
    .eq('user_id', user.id)
    .select('id')
    .maybeSingle()

  if (error || !data) throw new Error('The tag could not be deleted.')
}

export async function addNoteTag(noteId: string, tagId: string) {
  const { supabase, user } = await getAuthenticatedUser()
  const { error } = await supabase.from('note_tag_links').upsert(
    { user_id: user.id, note_id: noteId, tag_id: tagId },
    { onConflict: 'note_id,tag_id', ignoreDuplicates: true },
  )
  if (error) throw new Error('The tag could not be added to this note.')
}

export async function removeNoteTag(noteId: string, tagId: string) {
  const { supabase, user } = await getAuthenticatedUser()
  const { error } = await supabase
    .from('note_tag_links')
    .delete()
    .eq('user_id', user.id)
    .eq('note_id', noteId)
    .eq('tag_id', tagId)
  if (error) throw new Error('The tag could not be removed from this note.')
}

export async function getRecentNotes() {
  const { supabase, user } = await getAuthenticatedUser()
  const { data, error } = await supabase.from('notes')
    .select('*')
    .eq('user_id', user.id)
    .is('deleted_at', null)
    .order('pinned', { ascending: false })
    .order('updated_at', { ascending: false })
    .order('id')
    .limit(3)
  if (error) throw new Error('Recent notes could not be loaded.')
  return data
}

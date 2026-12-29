import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from './database-types'
import type {
  EncryptedNote,
  EncryptedNoteFolder,
  EncryptedNoteInput,
  EncryptedNoteTag,
  EncryptedNoteUpdate,
  FolderAppearanceUpdate,
  NotesWorkspaceData,
} from '../notes'

function isCiphertext(value: unknown): value is string {
  return typeof value === 'string' && /^e2ee:v1:[A-Za-z0-9+/]+={0,2}:[A-Za-z0-9+/]+={0,2}$/.test(value)
}

export function assertCiphertext(value: unknown) {
  if (!isCiphertext(value)) {
    throw new Error('Encrypted note data is invalid. Save the note again.')
  }
}

export function createNotesRepository(
  supabase: SupabaseClient<Database>,
  userId: string,
  assertActive = () => {},
) {
  async function getNotesWorkspace(): Promise<NotesWorkspaceData> {
    assertActive()
    const [notesResult, foldersResult, tagsResult, linksResult] = await Promise.all([
      supabase.from('notes').select('*').eq('user_id', userId),
      supabase.from('note_folders').select('*').eq('user_id', userId),
      supabase.from('note_tags').select('*').eq('user_id', userId),
      supabase.from('note_tag_links').select('*').eq('user_id', userId),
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

  async function createNote(input: EncryptedNoteInput): Promise<EncryptedNote> {
    assertCiphertext(input.titleCiphertext)
    assertCiphertext(input.contentCiphertext)
    assertActive()

    const { data, error } = await supabase
      .from('notes')
      .insert({
        user_id: userId,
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

  async function updateNote(
    noteId: string,
    update: EncryptedNoteUpdate,
  ) {
    if (update.titleCiphertext !== undefined) assertCiphertext(update.titleCiphertext)
    if (update.contentCiphertext !== undefined) assertCiphertext(update.contentCiphertext)
    assertActive()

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
      .eq('user_id', userId)
      .select('updated_at')
      .maybeSingle()

    if (error || !data) throw new Error('The note could not be saved. Try again.')
    return data.updated_at
  }

  async function moveNote(noteId: string, folderId: string | null) {
    return updateNote(noteId, { folderId })
  }

  async function setNotePinned(noteId: string, pinned: boolean) {
    return updateNote(noteId, { pinned })
  }

  async function softDeleteNote(noteId: string) {
    assertActive()
    const { data, error } = await supabase
      .from('notes')
      .update({ deleted_at: new Date().toISOString(), updated_at: new Date().toISOString() })
      .eq('id', noteId)
      .eq('user_id', userId)
      .is('deleted_at', null)
      .select('id')
      .maybeSingle()

    if (error || !data) throw new Error('The note could not be moved to Recently Deleted.')
  }

  async function restoreNote(noteId: string) {
    assertActive()
    const { data, error } = await supabase
      .from('notes')
      .update({ deleted_at: null, updated_at: new Date().toISOString() })
      .eq('id', noteId)
      .eq('user_id', userId)
      .not('deleted_at', 'is', null)
      .select('id')
      .maybeSingle()

    if (error || !data) throw new Error('The note could not be restored.')
  }

  async function permanentlyDeleteNote(noteId: string) {
    assertActive()
    const { data, error } = await supabase
      .from('notes')
      .delete()
      .eq('id', noteId)
      .eq('user_id', userId)
      .not('deleted_at', 'is', null)
      .select('id')
      .maybeSingle()

    if (error || !data) throw new Error('The note could not be permanently deleted.')
  }

  async function createNoteFolder(
    nameCiphertext: string,
    parentId: string | null,
  ): Promise<EncryptedNoteFolder> {
    assertCiphertext(nameCiphertext)
    assertActive()

    if (parentId) {
      const { data, error } = await supabase
        .from('note_folders')
        .select('id')
        .eq('id', parentId)
        .eq('user_id', userId)
        .maybeSingle()
      if (error || !data) throw new Error('Choose a folder that still exists.')
    }

    assertActive()
    const { data, error } = await supabase
      .from('note_folders')
      .insert({ user_id: userId, parent_id: parentId, name: nameCiphertext })
      .select('*')
      .single()

    if (error || !data) throw new Error('The folder could not be created.')
    return data
  }

  async function renameNoteFolder(folderId: string, nameCiphertext: string) {
    assertCiphertext(nameCiphertext)
    assertActive()
    const { data, error } = await supabase
      .from('note_folders')
      .update({ name: nameCiphertext, updated_at: new Date().toISOString() })
      .eq('id', folderId)
      .eq('user_id', userId)
      .select('id')
      .maybeSingle()

    if (error || !data) throw new Error('The folder could not be renamed.')
  }

  async function updateFolderAppearance(folderId: string, patch: FolderAppearanceUpdate) {
    assertActive()
    const { data, error } = await supabase
      .from('note_folders')
      .update({ accent: patch.accent, sort_position: patch.sort_position })
      .eq('id', folderId)
      .eq('user_id', userId)
      .select('id')
      .maybeSingle()
    if (error || !data) throw new Error('The folder change could not be saved.')
  }

  async function deleteNoteFolder(folderId: string) {
    assertActive()
    const { data, error } = await supabase
      .from('note_folders')
      .delete()
      .eq('id', folderId)
      .eq('user_id', userId)
      .select('id')
      .maybeSingle()

    if (error || !data) throw new Error('The folder could not be deleted.')
  }

  async function createNoteTag(nameCiphertext: string): Promise<EncryptedNoteTag> {
    assertCiphertext(nameCiphertext)
    assertActive()
    const { data, error } = await supabase
      .from('note_tags')
      .insert({ user_id: userId, name: nameCiphertext })
      .select('*')
      .single()

    if (error || !data) throw new Error('The tag could not be created.')
    return data
  }

  async function renameNoteTag(tagId: string, nameCiphertext: string) {
    assertCiphertext(nameCiphertext)
    assertActive()
    const { data, error } = await supabase
      .from('note_tags')
      .update({ name: nameCiphertext, updated_at: new Date().toISOString() })
      .eq('id', tagId)
      .eq('user_id', userId)
      .select('id')
      .maybeSingle()

    if (error || !data) throw new Error('The tag could not be renamed.')
  }

  async function deleteNoteTag(tagId: string) {
    assertActive()
    const { data, error } = await supabase
      .from('note_tags')
      .delete()
      .eq('id', tagId)
      .eq('user_id', userId)
      .select('id')
      .maybeSingle()

    if (error || !data) throw new Error('The tag could not be deleted.')
  }

  async function addNoteTag(noteId: string, tagId: string) {
    assertActive()
    const { error } = await supabase.from('note_tag_links').upsert(
      { user_id: userId, note_id: noteId, tag_id: tagId },
      { onConflict: 'note_id,tag_id', ignoreDuplicates: true },
    )
    if (error) throw new Error('The tag could not be added to this note.')
  }

  async function removeNoteTag(noteId: string, tagId: string) {
    assertActive()
    const { error } = await supabase
      .from('note_tag_links')
      .delete()
      .eq('user_id', userId)
      .eq('note_id', noteId)
      .eq('tag_id', tagId)
    if (error) throw new Error('The tag could not be removed from this note.')
  }

  async function getRecentNotes({ pinnedFirst = true } = {}) {
    assertActive()
    const query = supabase.from('notes')
      .select('*')
      .eq('user_id', userId)
      .is('deleted_at', null)
    if (pinnedFirst) query.order('pinned', { ascending: false })
    const { data, error } = await query
      .order('updated_at', { ascending: false })
      .order('id')
      .limit(4)
    if (error) throw new Error('Recent notes could not be loaded.')
    return data
  }

  return {
    getNotesWorkspace,
    createNote,
    updateNote,
    moveNote,
    setNotePinned,
    softDeleteNote,
    restoreNote,
    permanentlyDeleteNote,
    createNoteFolder,
    renameNoteFolder,
    updateFolderAppearance,
    deleteNoteFolder,
    createNoteTag,
    renameNoteTag,
    deleteNoteTag,
    addNoteTag,
    removeNoteTag,
    getRecentNotes,
  }
}

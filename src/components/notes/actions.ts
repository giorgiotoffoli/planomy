'use server'

import { createClient } from '@/lib/supabase/server'
import { createNotesRepository } from '@/lib/supabase/notes-repository'
import type { EncryptedNoteInput, EncryptedNoteUpdate, FolderAppearanceUpdate } from '@/lib/notes'

export type { EncryptedNote, EncryptedNoteFolder, EncryptedNoteTag, NoteTagLink, NotesWorkspaceData } from '@/lib/notes'

async function getNotesRepository() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('Sign in to access Notes.')
  return createNotesRepository(supabase, user.id)
}

export async function getNotesWorkspace() {
  return (await getNotesRepository()).getNotesWorkspace()
}

export async function createNote(input: EncryptedNoteInput) {
  return (await getNotesRepository()).createNote(input)
}

export async function updateNote(noteId: string, update: EncryptedNoteUpdate) {
  return (await getNotesRepository()).updateNote(noteId, update)
}

export async function moveNote(noteId: string, folderId: string | null) {
  return (await getNotesRepository()).moveNote(noteId, folderId)
}

export async function setNotePinned(noteId: string, pinned: boolean) {
  return (await getNotesRepository()).setNotePinned(noteId, pinned)
}

export async function softDeleteNote(noteId: string) {
  return (await getNotesRepository()).softDeleteNote(noteId)
}

export async function restoreNote(noteId: string) {
  return (await getNotesRepository()).restoreNote(noteId)
}

export async function permanentlyDeleteNote(noteId: string) {
  return (await getNotesRepository()).permanentlyDeleteNote(noteId)
}

export async function createNoteFolder(nameCiphertext: string, parentId: string | null) {
  return (await getNotesRepository()).createNoteFolder(nameCiphertext, parentId)
}

export async function renameNoteFolder(folderId: string, nameCiphertext: string) {
  return (await getNotesRepository()).renameNoteFolder(folderId, nameCiphertext)
}

export async function updateFolderAppearance(folderId: string, patch: FolderAppearanceUpdate) {
  return (await getNotesRepository()).updateFolderAppearance(folderId, patch)
}

export async function deleteNoteFolder(folderId: string) {
  return (await getNotesRepository()).deleteNoteFolder(folderId)
}

export async function createNoteTag(nameCiphertext: string) {
  return (await getNotesRepository()).createNoteTag(nameCiphertext)
}

export async function renameNoteTag(tagId: string, nameCiphertext: string) {
  return (await getNotesRepository()).renameNoteTag(tagId, nameCiphertext)
}

export async function deleteNoteTag(tagId: string) {
  return (await getNotesRepository()).deleteNoteTag(tagId)
}

export async function addNoteTag(noteId: string, tagId: string) {
  return (await getNotesRepository()).addNoteTag(noteId, tagId)
}

export async function removeNoteTag(noteId: string, tagId: string) {
  return (await getNotesRepository()).removeNoteTag(noteId, tagId)
}

export async function getRecentNotes() {
  return (await getNotesRepository()).getRecentNotes({ pinnedFirst: false })
}

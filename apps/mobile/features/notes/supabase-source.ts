import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@planomy/lib/supabase/database-types'
import {
  decodeNoteValue,
  encodeNoteValue,
  parseNoteDocument,
  type EncryptedNoteInput,
  type EncryptedNoteUpdate,
  type FolderAppearanceUpdate,
  type NotesWorkspaceData,
  type PlainFolder,
  type PlainNote,
  type PlainTag,
} from '@planomy/lib/notes'
import { createNotesRepository } from '@planomy/lib/supabase/notes-repository'
import { nativeE2EE } from '@/lib/vault/native-crypto'

type NativeClient = SupabaseClient<Database>
type NoteContent = PlainNote['content']
export type NativeNoteInput = Omit<EncryptedNoteInput, 'titleCiphertext' | 'contentCiphertext'> & {
  title: string
  content: NoteContent
}
export type NativeNoteUpdate = Omit<EncryptedNoteUpdate, 'titleCiphertext' | 'contentCiphertext'> & {
  title?: string
  content?: NoteContent
}

export type NativeNotesWorkspace = {
  notes: PlainNote[]
  folders: PlainFolder[]
  tags: PlainTag[]
  tagLinks: NotesWorkspaceData['tagLinks']
}

export type NativeNotesDataSource = {
  getNotesWorkspace: () => Promise<NativeNotesWorkspace>
  createNote: (input: NativeNoteInput) => Promise<PlainNote>
  updateNote: (noteId: string, update: NativeNoteUpdate) => Promise<string>
  moveNote: (noteId: string, folderId: string | null) => Promise<string>
  setNotePinned: (noteId: string, pinned: boolean) => Promise<string>
  softDeleteNote: (noteId: string) => Promise<void>
  restoreNote: (noteId: string) => Promise<void>
  permanentlyDeleteNote: (noteId: string) => Promise<void>
  createNoteFolder: (name: string, parentId: string | null) => Promise<PlainFolder>
  renameNoteFolder: (folderId: string, name: string) => Promise<void>
  updateFolderAppearance: (folderId: string, patch: FolderAppearanceUpdate) => Promise<void>
  deleteNoteFolder: (folderId: string) => Promise<void>
  createNoteTag: (name: string) => Promise<PlainTag>
  renameNoteTag: (tagId: string, name: string) => Promise<void>
  deleteNoteTag: (tagId: string) => Promise<void>
  addNoteTag: (noteId: string, tagId: string) => Promise<void>
  removeNoteTag: (noteId: string, tagId: string) => Promise<void>
  getRecentNotes: () => Promise<PlainNote[]>
  dispose: () => void
}

async function decryptNote(row: NotesWorkspaceData['notes'][number], key: Uint8Array): Promise<PlainNote> {
  const [titleValue, contentValue] = await Promise.all([
    nativeE2EE.decryptString(row.title, key),
    nativeE2EE.decryptString(row.content, key),
  ])
  return {
    ...row,
    title: decodeNoteValue(titleValue),
    content: parseNoteDocument(decodeNoteValue(contentValue)),
  }
}

async function decryptFolder(
  row: NotesWorkspaceData['folders'][number],
  key: Uint8Array,
): Promise<PlainFolder> {
  return { ...row, name: decodeNoteValue(await nativeE2EE.decryptString(row.name, key)) }
}

async function decryptTag(
  row: NotesWorkspaceData['tags'][number],
  key: Uint8Array,
): Promise<PlainTag> {
  return { ...row, name: decodeNoteValue(await nativeE2EE.decryptString(row.name, key)) }
}

export function createSupabaseNotesSource(
  client: NativeClient,
  userId: string,
  masterKey: Uint8Array,
  assertVaultActive = () => {},
): NativeNotesDataSource {
  let disposed = false
  const operationKey = masterKey.slice()
  const repository = createNotesRepository(client, userId, assertActive)

  function assertActive() {
    assertVaultActive()
    if (disposed) throw new Error('Your vault is locked. Unlock it to continue.')
  }

  async function encryptNoteValue(value: string) {
    assertActive()
    const ciphertext = await nativeE2EE.encryptString(encodeNoteValue(value), operationKey)
    assertActive()
    return ciphertext
  }

  async function getNotesWorkspace(): Promise<NativeNotesWorkspace> {
    assertActive()
    const encrypted = await repository.getNotesWorkspace()
    const [notes, folders, tags] = await Promise.all([
      Promise.all(encrypted.notes.map((note) => decryptNote(note, operationKey))),
      Promise.all(encrypted.folders.map((folder) => decryptFolder(folder, operationKey))),
      Promise.all(encrypted.tags.map((tag) => decryptTag(tag, operationKey))),
    ])
    assertActive()
    return { notes, folders, tags, tagLinks: encrypted.tagLinks }
  }

  async function createNote(input: NativeNoteInput) {
    const [titleCiphertext, contentCiphertext] = await Promise.all([
      encryptNoteValue(input.title),
      encryptNoteValue(JSON.stringify(input.content)),
    ])
    const row = await repository.createNote({
      titleCiphertext,
      contentCiphertext,
      folderId: input.folderId,
      accent: input.accent,
    })
    assertActive()
    return { ...row, title: input.title, content: input.content }
  }

  async function updateNote(noteId: string, update: NativeNoteUpdate) {
    assertActive()
    const { title, content, ...metadata } = update
    const encrypted: EncryptedNoteUpdate = { ...metadata }
    if (title !== undefined) encrypted.titleCiphertext = await encryptNoteValue(title)
    if (content !== undefined) encrypted.contentCiphertext = await encryptNoteValue(JSON.stringify(content))
    return repository.updateNote(noteId, encrypted)
  }

  async function createNoteFolder(name: string, parentId: string | null) {
    const row = await repository.createNoteFolder(await encryptNoteValue(name), parentId)
    assertActive()
    return { ...row, name }
  }

  async function renameNoteFolder(folderId: string, name: string) {
    await repository.renameNoteFolder(folderId, await encryptNoteValue(name))
  }

  async function createNoteTag(name: string) {
    const row = await repository.createNoteTag(await encryptNoteValue(name))
    assertActive()
    return { ...row, name }
  }

  async function renameNoteTag(tagId: string, name: string) {
    await repository.renameNoteTag(tagId, await encryptNoteValue(name))
  }

  async function getRecentNotes() {
    assertActive()
    const rows = await repository.getRecentNotes()
    const notes = await Promise.all(rows.map((note) => decryptNote(note, operationKey)))
    assertActive()
    return notes
  }

  return {
    getNotesWorkspace,
    createNote,
    updateNote,
    moveNote: (noteId, folderId) => repository.moveNote(noteId, folderId),
    setNotePinned: (noteId, pinned) => repository.setNotePinned(noteId, pinned),
    softDeleteNote: (noteId) => repository.softDeleteNote(noteId),
    restoreNote: (noteId) => repository.restoreNote(noteId),
    permanentlyDeleteNote: (noteId) => repository.permanentlyDeleteNote(noteId),
    createNoteFolder,
    renameNoteFolder,
    updateFolderAppearance: (folderId, patch) => repository.updateFolderAppearance(folderId, patch),
    deleteNoteFolder: (folderId) => repository.deleteNoteFolder(folderId),
    createNoteTag,
    renameNoteTag,
    deleteNoteTag: (tagId) => repository.deleteNoteTag(tagId),
    addNoteTag: (noteId, tagId) => repository.addNoteTag(noteId, tagId),
    removeNoteTag: (noteId, tagId) => repository.removeNoteTag(noteId, tagId),
    getRecentNotes,
    dispose() {
      if (disposed) return
      disposed = true
      nativeE2EE.disposeMasterKey(operationKey)
    },
  }
}

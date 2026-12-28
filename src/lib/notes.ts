import type { JSONContent } from '@tiptap/react'
import type { Tables } from './supabase/database-types'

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

export type EncryptedNoteInput = {
  titleCiphertext: string
  contentCiphertext: string
  folderId: string | null
  accent?: string | null
}

export type EncryptedNoteUpdate = {
  titleCiphertext?: string
  contentCiphertext?: string
  folderId?: string | null
  pinned?: boolean
  accent?: string | null
  position?: number | null
}

export type FolderAppearanceUpdate = { accent?: string | null; sort_position?: number }
export type NoteDocument = JSONContent

const NOTE_VALUE_PREFIX = '\u0000planomy:notes:'
const EMPTY_NOTE_VALUE = `${NOTE_VALUE_PREFIX}empty:v1`
const ESCAPED_NOTE_VALUE_PREFIX = `${NOTE_VALUE_PREFIX}literal:v1:`

export function encodeNoteValue(value: string) {
  if (value === '') return EMPTY_NOTE_VALUE
  return value.startsWith(NOTE_VALUE_PREFIX) ? `${ESCAPED_NOTE_VALUE_PREFIX}${value}` : value
}

export function decodeNoteValue(value: string) {
  if (value === EMPTY_NOTE_VALUE) return ''
  return value.startsWith(ESCAPED_NOTE_VALUE_PREFIX)
    ? value.slice(ESCAPED_NOTE_VALUE_PREFIX.length)
    : value
}

export type PlainNote = Omit<EncryptedNote, 'title' | 'content' | 'accent' | 'sort_position'> & {
  accent?: string | null
  sort_position?: number | null
  title: string
  content: JSONContent
}

export type PlainFolder = Omit<EncryptedNoteFolder, 'name' | 'accent' | 'sort_position'> & {
  name: string
  accent?: string | null
  sort_position?: number | null
}
export type PlainTag = Omit<EncryptedNoteTag, 'name'> & { name: string }
export type NoteSort = 'modified' | 'created' | 'title' | 'oldest' | 'manual'

export const EMPTY_NOTE_DOCUMENT: JSONContent = {
  type: 'doc',
  content: [{ type: 'paragraph' }],
}

export function notePlainText(document: JSONContent | null | undefined): string {
  if (!document) return ''
  const chunks: string[] = []

  function visit(node: JSONContent) {
    if (node.text) chunks.push(node.text)
    if (node.content) {
      for (const child of node.content) visit(child)
      if (node.type !== 'text') chunks.push(' ')
    }
  }

  visit(document)
  return chunks.join('').replace(/\s+/g, ' ').trim()
}

export function notePreview(note: Pick<PlainNote, 'title' | 'content'>) {
  const content = notePlainText(note.content)
  return content || 'No additional text'
}

export function matchesNoteSearch(
  note: PlainNote,
  search: string,
  folderName = '',
  tagNames: string[] = [],
) {
  const query = search.trim().toLocaleLowerCase()
  if (!query) return true
  const searchable = [
    note.title,
    notePlainText(note.content),
    folderName,
    ...tagNames,
  ]
    .join(' ')
    .toLocaleLowerCase()
  return searchable.includes(query)
}

export function sortNotes(notes: PlainNote[], sort: NoteSort) {
  return [...notes].sort((left, right) => {
    if (sort === 'manual') return manualPosition(left) - manualPosition(right) || left.id.localeCompare(right.id)
    if (sort === 'oldest') return Date.parse(left.created_at) - Date.parse(right.created_at)
    if (sort === 'title') return left.title.localeCompare(right.title)

    const leftTime = Date.parse(sort === 'created' ? left.created_at : left.updated_at)
    const rightTime = Date.parse(sort === 'created' ? right.created_at : right.updated_at)
    return rightTime - leftTime
  })
}

export function flattenFolders(folders: PlainFolder[]) {
  const byParent = new Map<string | null, PlainFolder[]>()
  for (const folder of folders) {
    const siblings = byParent.get(folder.parent_id) ?? []
    siblings.push(folder)
    byParent.set(folder.parent_id, siblings)
  }
  for (const siblings of byParent.values()) {
    siblings.sort((left, right) => left.name.localeCompare(right.name))
  }

  const flattened: Array<{ folder: PlainFolder; depth: number }> = []
  const visited = new Set<string>()
  function visit(parentId: string | null, depth: number) {
    for (const folder of byParent.get(parentId) ?? []) {
      if (visited.has(folder.id)) continue
      visited.add(folder.id)
      flattened.push({ folder, depth })
      visit(folder.id, depth + 1)
    }
  }

  visit(null, 0)
  return flattened
}

export function modifiedLabel(value: string) {
  const date = new Date(value)
  const now = new Date()
  const sameDay = date.toDateString() === now.toDateString()
  if (sameDay) {
    return new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(date)
  }
  return new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }).format(date)
}

export function fullDateLabel(value: string) {
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(value))
}


export const NOTE_ACCENTS = ['sage', 'clay', 'slate', 'lilac', 'sand'] as const

export function manualPosition(item: { sort_position?: number | null; created_at: string }) {
  return item.sort_position ?? (-(Date.parse(item.created_at) || 0) / 1000)
}

export function insertionPosition<T extends { id: string; sort_position?: number | null; created_at: string }>(
  items: T[], draggedId: string, targetId?: string, after = false,
) {
  const remaining = items.filter((item) => item.id !== draggedId)
  const target = remaining.findIndex((item) => item.id === targetId)
  const index = target < 0 ? remaining.length : target + Number(after)
  const before = remaining[index - 1]
  const next = remaining[index]
  if (!before) return next ? manualPosition(next) - 1 : 0
  if (!next) return manualPosition(before) + 1
  return (manualPosition(before) + manualPosition(next)) / 2
}

export function parseNoteDocument(value: string): PlainNote['content'] {
  try {
    const parsed = JSON.parse(value) as PlainNote['content']
    if (parsed && typeof parsed === 'object' && parsed.type === 'doc') return parsed
  } catch {
    // A malformed local document is replaced with an empty document below.
  }
  return EMPTY_NOTE_DOCUMENT
}

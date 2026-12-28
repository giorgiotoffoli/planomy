'use client'

import { encryptString } from '@/lib/crypto/e2ee'
import { createNote } from './actions'
import { EMPTY_NOTE_DOCUMENT, encodeNoteValue, type PlainNote } from './notes-utils'

export async function createBlankNote(
  masterKey: Uint8Array,
  folderId: string | null,
  title = 'Untitled',
): Promise<PlainNote> {
  const content = EMPTY_NOTE_DOCUMENT
  const [titleCiphertext, contentCiphertext] = await Promise.all([
    encryptString(encodeNoteValue(title), masterKey),
    encryptString(encodeNoteValue(JSON.stringify(content)), masterKey),
  ])
  const note = await createNote({ titleCiphertext, contentCiphertext, folderId })
  return { ...note, title, content }
}

import assert from 'node:assert/strict'
import test from 'node:test'
import {
  decodeNoteValue,
  encodeNoteValue,
  flattenFolders,
  insertionPosition,
  matchesNoteSearch,
  notePlainText,
  notePreview,
  sortNotes,
  type PlainFolder,
  type PlainNote,
} from '../components/notes/notes-utils.ts'

function note({
  id,
  title,
  text,
  created_at,
  updated_at,
}: {
  id: string
  title: string
  text: string
  created_at: string
  updated_at: string
}): PlainNote {
  return {
    id,
    user_id: 'user-1',
    folder_id: null,
    title,
    content: {
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
    },
    pinned: false,
    deleted_at: null,
    created_at,
    updated_at,
  }
}

test('note previews and client-side search use decrypted title and body text', () => {
  const value = note({
    id: 'n1',
    title: 'Field journal',
    text: 'Sketch the river crossing before the rain.',
    created_at: '2026-12-01T08:00:00.000Z',
    updated_at: '2026-12-02T08:00:00.000Z',
  })

  assert.equal(notePlainText(value.content), 'Sketch the river crossing before the rain.')
  assert.equal(notePreview(value), 'Sketch the river crossing before the rain.')
  assert.equal(matchesNoteSearch(value, 'RIVER', 'Travel', ['outdoors']), true)
  assert.equal(matchesNoteSearch(value, 'outdoors', 'Travel', ['outdoors']), true)
  assert.equal(matchesNoteSearch(value, 'meeting', 'Travel', ['outdoors']), false)
})

test('notes sort by title, creation date, or last edit', () => {
  const older = note({
    id: 'n1',
    title: 'Zeta',
    text: '',
    created_at: '2026-12-04T08:00:00.000Z',
    updated_at: '2026-12-03T08:00:00.000Z',
  })
  const newer = note({
    id: 'n2',
    title: 'Alpha',
    text: '',
    created_at: '2026-12-01T08:00:00.000Z',
    updated_at: '2026-12-05T08:00:00.000Z',
  })

  assert.deepEqual(sortNotes([older, newer], 'title').map(({ id }) => id), ['n2', 'n1'])
  assert.deepEqual(sortNotes([older, newer], 'created').map(({ id }) => id), ['n1', 'n2'])
  assert.deepEqual(sortNotes([older, newer], 'modified').map(({ id }) => id), ['n2', 'n1'])
})

test('nested folders flatten into a stable parent-first list', () => {
  const folders: PlainFolder[] = [
    { id: 'child', user_id: 'user-1', parent_id: 'root', name: 'Planning', created_at: '', updated_at: '' },
    { id: 'root', user_id: 'user-1', parent_id: null, name: 'Projects', created_at: '', updated_at: '' },
    { id: 'sibling', user_id: 'user-1', parent_id: null, name: 'Reference', created_at: '', updated_at: '' },
  ]

  assert.deepEqual(
    flattenFolders(folders).map(({ folder, depth }) => [folder.id, depth]),
    [['root', 0], ['child', 1], ['sibling', 0]],
  )
})

test('manual insertion keeps remaining notes in order and preserves other sort modes', () => {
  const items = [
    { ...note({ id: 'a', title: 'Alpha', text: '', created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z' }), sort_position: 0 },
    { ...note({ id: 'b', title: 'Beta', text: '', created_at: '2026-12-02T00:00:00Z', updated_at: '2026-12-02T00:00:00Z' }), sort_position: 2 },
    { ...note({ id: 'c', title: 'Gamma', text: '', created_at: '2026-12-03T00:00:00Z', updated_at: '2026-12-03T00:00:00Z' }), sort_position: 4 },
  ]
  items[2].sort_position = insertionPosition(items, 'c', 'a', true)
  assert.deepEqual(sortNotes(items, 'manual').map(({ id }) => id), ['a', 'c', 'b'])
  assert.deepEqual(sortNotes(items, 'oldest').map(({ id }) => id), ['a', 'b', 'c'])
  assert.deepEqual(sortNotes(items, 'modified').map(({ id }) => id), ['c', 'b', 'a'])
  assert.equal(insertionPosition(items, 'c', 'a'), -1)
  assert.equal(insertionPosition(items, 'c'), 3)
})

test('empty note text gets an encrypted payload value and restores as empty text', () => {
  const encoded = encodeNoteValue('')
  assert.notEqual(encoded, '')
  assert.equal(encodeNoteValue('Field notes'), 'Field notes')
  assert.equal(decodeNoteValue(encoded), '')
  assert.equal(decodeNoteValue('Field notes'), 'Field notes')
  const reservedPrefix = '\u0000planomy:notes:literal:v1:author text'
  assert.equal(decodeNoteValue(encodeNoteValue(reservedPrefix)), reservedPrefix)
})

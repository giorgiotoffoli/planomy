import assert from 'node:assert/strict'
import test from 'node:test'
import { notePlainText, parseNoteDocument } from '../../../../src/lib/notes.ts'
import {
  applyTextMark,
  changeTable,
  replaceNodeText,
  splitTextBlock,
  toggleTaskItem,
} from './editor-model.ts'
import type { JSONContent } from '@tiptap/react'

const webDocument: JSONContent = {
  type: 'doc',
  content: [
    { type: 'paragraph', content: [{ type: 'text', text: 'Across platforms' }] },
    {
      type: 'taskList',
      content: [{ type: 'taskItem', attrs: { checked: false }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Shared checklist' }] }] }],
    },
    {
      type: 'table',
      content: [{ type: 'tableRow', content: [{ type: 'tableHeader', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Web table' }] }] }] }],
    },
  ],
}

test('mobile rich-text edits round-trip through the shared web note document parser', () => {
  const marked = applyTextMark(webDocument, [0], { start: 0, end: 6 }, 'bold')
  const edited = replaceNodeText(marked, [0], 'Across platforms 🪴')
  const split = splitTextBlock(edited, [0], { start: 7, end: 7 })
  const restoredBySharedParser = parseNoteDocument(JSON.stringify(split))

  assert.deepEqual(restoredBySharedParser, split)
  assert.equal(notePlainText(restoredBySharedParser), 'Across platforms 🪴 Shared checklist Web table')
  assert.deepEqual(restoredBySharedParser.content?.[0].content?.[0].marks, [{ type: 'bold' }])
  assert.equal(restoredBySharedParser.content?.[1].type, 'paragraph')
})

test('table and checklist edits preserve Tiptap JSON and do not mutate the web source document', () => {
  const original = JSON.parse(JSON.stringify(webDocument)) as JSONContent
  const updatedTable = changeTable(original, [2, 0, 0, 0], 'add-column')
  const checked = toggleTaskItem(updatedTable, [1, 0])
  const restoredBySharedParser = parseNoteDocument(JSON.stringify(checked))

  assert.equal(original.content?.[2].content?.[0].content?.length, 1)
  assert.equal(restoredBySharedParser.content?.[2].content?.[0].content?.length, 2)
  assert.equal(restoredBySharedParser.content?.[1].content?.[0].attrs?.checked, true)
  assert.equal(notePlainText(restoredBySharedParser), 'Across platforms Shared checklist Web table')
})

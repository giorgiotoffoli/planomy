import type { JSONContent } from '@tiptap/react'

export type NodePath = number[]
export type TextMarkName = 'bold' | 'italic' | 'underline' | 'strike' | 'code' | 'link'
export type BlockFormat = 'paragraph' | 'heading-1' | 'heading-2' | 'heading-3' | 'blockquote' | 'codeBlock'
export type ListFormat = 'bulletList' | 'orderedList' | 'taskList'

export function pathKey(path: NodePath) {
  return path.join('.')
}

export function getNodeAtPath(document: JSONContent, path: NodePath): JSONContent | null {
  let current: JSONContent | undefined = document
  for (const index of path) current = current?.content?.[index]
  return current ?? null
}

export function getTextAtNode(node: JSONContent): string {
  if (node.type === 'text') return node.text ?? ''
  if (node.type === 'hardBreak') return '\n'
  return (node.content ?? []).map(getTextAtNode).join('')
}

function copyAtPath(document: JSONContent, path: NodePath, update: (node: JSONContent) => JSONContent): JSONContent {
  if (!path.length) return update(document)
  const [index, ...rest] = path
  const children = [...(document.content ?? [])]
  if (!children[index]) return document
  children[index] = copyAtPath(children[index], rest, update)
  return { ...document, content: children }
}

type CharacterStyle = JSONContent['marks']

function characters(content: JSONContent[] = []) {
  const output: Array<{ value: string; marks: CharacterStyle }> = []
  for (const child of content) {
    const value = child.type === 'hardBreak' ? '\n' : child.type === 'text' ? child.text ?? '' : ''
    if (!value) continue
    // Native TextInput selections are UTF-16 offsets. Keep the document index
    // in the same unit so formatting a selected range cannot drift around emoji.
    for (let index = 0; index < value.length; index += 1) output.push({ value: value[index], marks: child.marks ?? [] })
  }
  return output
}

function sameMarks(left: CharacterStyle, right: CharacterStyle) {
  return JSON.stringify(left ?? []) === JSON.stringify(right ?? [])
}

function buildInlineNodes(chars: Array<{ value: string; marks: CharacterStyle }>): JSONContent[] {
  const output: JSONContent[] = []
  for (const character of chars) {
    if (character.value === '\n' && !character.marks?.length) {
      output.push({ type: 'hardBreak' })
      continue
    }
    const previous = output[output.length - 1]
    if (previous?.type === 'text' && sameMarks(previous.marks, character.marks)) {
      previous.text = `${previous.text ?? ''}${character.value}`
    } else {
      output.push({ type: 'text', text: character.value, ...(character.marks?.length ? { marks: character.marks } : {}) })
    }
  }
  return output
}

export function replaceNodeText(document: JSONContent, path: NodePath, value: string): JSONContent {
  return copyAtPath(document, path, (node) => {
    const old = characters(node.content)
    const oldText = old.map((item) => item.value).join('')
    let prefix = 0
    while (prefix < oldText.length && prefix < value.length && oldText[prefix] === value[prefix]) prefix += 1
    let suffix = 0
    while (
      suffix < oldText.length - prefix &&
      suffix < value.length - prefix &&
      oldText[oldText.length - 1 - suffix] === value[value.length - 1 - suffix]
    ) suffix += 1

    const replacementMarks = old[prefix]?.marks ?? old[Math.max(0, prefix - 1)]?.marks ?? []
    const next = [
      ...old.slice(0, prefix),
      ...value.slice(prefix, value.length - suffix).split('').map((character) => ({ value: character, marks: replacementMarks })),
      ...(suffix ? old.slice(old.length - suffix) : []),
    ]
    return { ...node, content: buildInlineNodes(next) }
  })
}

export function splitTextBlock(document: JSONContent, path: NodePath, selection: { start: number; end: number }): JSONContent {
  if (!path.length) return document
  const node = getNodeAtPath(document, path)
  if (!node || !['paragraph', 'heading', 'codeBlock'].includes(node.type ?? '')) return document
  const chars = characters(node.content)
  const start = Math.max(0, Math.min(chars.length, Math.min(selection.start, selection.end)))
  const end = Math.max(0, Math.min(chars.length, Math.max(selection.start, selection.end)))
  const left = { ...node, content: buildInlineNodes(chars.slice(0, start)) }
  const right = { ...node, content: buildInlineNodes(chars.slice(end)) }
  const index = path[path.length - 1]
  return copyAtPath(document, path.slice(0, -1), (parent) => {
    const children = [...(parent.content ?? [])]
    children.splice(index, 1, left, right)
    return { ...parent, content: children }
  })
}

export function applyTextMark(
  document: JSONContent,
  path: NodePath,
  selection: { start: number; end: number },
  type: TextMarkName,
  attrs?: Record<string, unknown>,
): JSONContent {
  return copyAtPath(document, path, (node) => {
    const chars = characters(node.content)
    if (!chars.length) return node
    const start = Math.max(0, Math.min(chars.length, Math.min(selection.start, selection.end)))
    const end = Math.max(0, Math.min(chars.length, Math.max(selection.start, selection.end)))
    const from = start === end ? 0 : start
    const to = start === end ? chars.length : end
    const allActive = chars.slice(from, to).every((item) => item.marks?.some((mark) => mark.type === type))
    const next = chars.map((item, index) => {
      if (index < from || index >= to) return item
      const marks = (item.marks ?? []).filter((mark) => mark.type !== type)
      return {
        value: item.value,
        marks: allActive ? marks : [...marks, { type, ...(attrs ? { attrs } : {}) }],
      }
    })
    return { ...node, content: buildInlineNodes(next) }
  })
}

function replaceTopLevel(document: JSONContent, index: number, replacement: JSONContent[]) {
  const content = [...(document.content ?? [])]
  content.splice(index, 1, ...replacement)
  return { ...document, content }
}

function replaceAtPath(document: JSONContent, path: NodePath, replacement: JSONContent[]) {
  if (!path.length) return document
  return copyAtPath(document, path.slice(0, -1), (parent) => {
    const children = [...(parent.content ?? [])]
    children.splice(path[path.length - 1], 1, ...replacement)
    return { ...parent, content: children }
  })
}

export function applyBlockFormat(document: JSONContent, path: NodePath, format: BlockFormat): JSONContent {
  if (!path.length) return document
  const topIndex = path[0]
  const topNode = document.content?.[topIndex]
  if (!topNode) return document

  if (format === 'blockquote') {
    const quoteIndex = path.findIndex((_, index) => getNodeAtPath(document, path.slice(0, index + 1))?.type === 'blockquote')
    if (quoteIndex >= 0) {
      const quotePath = path.slice(0, quoteIndex + 1)
      const quote = getNodeAtPath(document, quotePath)
      return quote ? replaceAtPath(document, quotePath, quote.content ?? []) : document
    }
    const target = getNodeAtPath(document, path)
    if (!target) return document
    return replaceAtPath(document, path, [{ type: 'blockquote', content: [target] }])
  }
  if (format === 'codeBlock') {
    const target = getNodeAtPath(document, path)
    if (!target) return document
    const next = target.type === 'codeBlock'
      ? { type: 'paragraph', content: target.content ?? [] }
      : { type: 'codeBlock', content: target.content ?? [] }
    return replaceAtPath(document, path, [next])
  }

  const level = format === 'heading-1' ? 1 : format === 'heading-2' ? 2 : format === 'heading-3' ? 3 : 0
  const nextType = level ? 'heading' : 'paragraph'
  return copyAtPath(document, path, (node) => {
    const alreadySelected = node.type === nextType && (!level || node.attrs?.level === level)
    return alreadySelected
      ? { ...node, type: 'paragraph', attrs: undefined }
      : { ...node, type: nextType, attrs: level ? { ...(node.attrs ?? {}), level } : undefined }
  })
}

export function applyListFormat(document: JSONContent, path: NodePath, format: ListFormat): JSONContent {
  if (!path.length) return document
  const listTypes = ['bulletList', 'orderedList', 'taskList']
  const listIndex = path.findIndex((_, index) => listTypes.includes(getNodeAtPath(document, path.slice(0, index + 1))?.type ?? ''))
  if (listIndex >= 0) {
    const listPath = path.slice(0, listIndex + 1)
    const listNode = getNodeAtPath(document, listPath)
    if (!listNode) return document
    if (listNode.type !== format) {
      const itemType = format === 'taskList' ? 'taskItem' : 'listItem'
      return replaceAtPath(document, listPath, [{
        type: format,
        content: (listNode.content ?? []).map((item) => ({
          type: itemType,
          ...(format === 'taskList' ? { attrs: { checked: item.attrs?.checked ?? false } } : {}),
          content: item.content ?? [{ type: 'paragraph' }],
        })),
      }])
    }
    const items = (listNode.content ?? []).map((item) => {
      const childBlocks = item.content ?? []
      return childBlocks.length ? childBlocks : [{ type: 'paragraph' }]
    })
    return replaceAtPath(document, listPath, items.flat())
  }

  const paragraph = getNodeAtPath(document, path)
  if (!paragraph) return document
  const itemType = format === 'taskList' ? 'taskItem' : 'listItem'
  const item: JSONContent = {
    type: itemType,
    ...(format === 'taskList' ? { attrs: { checked: false } } : {}),
    content: [paragraph.type === 'paragraph' ? paragraph : { type: 'paragraph', content: paragraph.content ?? [] }],
  }
  return replaceAtPath(document, path, [{ type: format, content: [item] }])
}

export function insertHorizontalRule(document: JSONContent) {
  return { ...document, content: [...(document.content ?? []), { type: 'horizontalRule' }] }
}

export function insertTable(document: JSONContent) {
  const cell = (header = false): JSONContent => ({
    type: header ? 'tableHeader' : 'tableCell',
    attrs: { colspan: 1, rowspan: 1, colwidth: null },
    content: [{ type: 'paragraph' }],
  })
  const rows = Array.from({ length: 3 }, (_, rowIndex) => ({
    type: 'tableRow',
    content: Array.from({ length: 3 }, () => cell(rowIndex === 0)),
  }))
  return { ...document, content: [...(document.content ?? []), { type: 'table', content: rows }] }
}

export type TableAction = 'add-row' | 'add-column' | 'delete-row' | 'delete-column' | 'delete-table'

export function changeTable(document: JSONContent, path: NodePath, action: TableAction): JSONContent {
  const tableIndex = path.findIndex((_, index) => getNodeAtPath(document, path.slice(0, index + 1))?.type === 'table')
  if (tableIndex < 0) return document
  const tablePath = path.slice(0, tableIndex + 1)
  const tableNode = getNodeAtPath(document, tablePath)
  if (!tableNode) return document
  const rowIndex = path[tableIndex + 1] ?? 0
  const columnIndex = path[tableIndex + 2] ?? 0
  const rows = (tableNode.content ?? []).map((row) => ({ ...row, content: [...(row.content ?? [])] }))
  const columns = rows[0]?.content?.length ?? 0
  const newCell = (header = false): JSONContent => ({
    type: header ? 'tableHeader' : 'tableCell',
    attrs: { colspan: 1, rowspan: 1, colwidth: null },
    content: [{ type: 'paragraph' }],
  })
  if (action === 'delete-table') return replaceAtPath(document, tablePath, [])
  if (action === 'add-row') {
    const newRow = { type: 'tableRow', content: Array.from({ length: columns }, () => newCell()) }
    rows.splice(Math.min(rows.length, rowIndex + 1), 0, newRow)
  } else if (action === 'delete-row') {
    if (rows.length <= 1) return replaceAtPath(document, tablePath, [])
    rows.splice(rowIndex, 1)
  } else if (action === 'add-column') {
    for (const row of rows) {
      const cells = [...(row.content ?? [])]
      cells.splice(Math.min(cells.length, columnIndex + 1), 0, newCell(cells[0]?.type === 'tableHeader'))
      row.content = cells
    }
  } else if (action === 'delete-column') {
    if (columns <= 1) return replaceAtPath(document, tablePath, [])
    for (const row of rows) row.content = (row.content ?? []).filter((_, index) => index !== columnIndex)
  }
  return copyAtPath(document, tablePath, (node) => ({ ...node, content: rows }))
}

export function toggleTaskItem(document: JSONContent, path: NodePath) {
  return copyAtPath(document, path, (node) => ({ ...node, attrs: { ...(node.attrs ?? {}), checked: !node.attrs?.checked } }))
}

export function getActiveMarks(document: JSONContent, path: NodePath, selection: { start: number; end: number }) {
  const node = getNodeAtPath(document, path)
  if (!node) return new Set<TextMarkName>()
  const chars = characters(node.content)
  if (!chars.length) return new Set<TextMarkName>()
  const start = Math.max(0, Math.min(chars.length, Math.min(selection.start, selection.end)))
  const end = Math.max(0, Math.min(chars.length, Math.max(selection.start, selection.end)))
  const from = start === end ? 0 : start
  const to = start === end ? chars.length : end
  const first = chars[from]
  return new Set((first?.marks ?? []).map((mark) => mark.type as TextMarkName))
}


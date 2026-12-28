import { useEffect, useRef, useState, type ComponentRef } from 'react'
import { Image, Linking, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native'
import type { JSONContent } from '@tiptap/react'
import { AppIcon } from '@/components/ui/primitives'
import { useHomeTheme, spacing } from '@/features/home/theme'
import { getTextAtNode, pathKey, type NodePath } from './editor-model'

function inlineText(node: JSONContent, key: string): React.ReactNode {
  if (node.type === 'hardBreak') return '\n'
  if (node.type !== 'text') {
    return (node.content ?? []).map((child, index) => inlineText(child, `${key}.${index}`))
  }
  const marks = node.marks ?? []
  const link = marks.find((mark) => mark.type === 'link')
  const href = typeof link?.attrs?.href === 'string' ? link.attrs.href : null
  const color = link ? '#007AFF' : undefined
  const onPress = href ? () => {
    const value = /^(https?:|mailto:)/i.test(href) ? href : `https://${href}`
    try {
      const url = new URL(value)
      if (['http:', 'https:', 'mailto:'].includes(url.protocol)) void Linking.openURL(url.toString()).catch(() => {})
    } catch {}
  } : undefined
  return (
    <Text
      key={key}
      accessibilityRole={href ? 'link' : undefined}
      onPress={onPress}
      style={[
        marks.some((mark) => mark.type === 'bold') && styles.bold,
        marks.some((mark) => mark.type === 'italic') && styles.italic,
        marks.some((mark) => mark.type === 'underline') && styles.underline,
        marks.some((mark) => mark.type === 'strike') && styles.strike,
        marks.some((mark) => mark.type === 'code') && styles.inlineCode,
        color ? { color, textDecorationLine: 'underline' as const } : undefined,
      ]}
    >
      {node.text ?? ''}
    </Text>
  )
}

function InlineContent({ node }: { node: JSONContent }) {
  return <>{(node.content ?? []).map((child, index) => inlineText(child, `${node.type ?? 'node'}.${index}`))}</>
}

function PreviewImage({ source, alt, compact }: { source: string; alt: string; compact: boolean }) {
  const colors = useHomeTheme()
  const [failed, setFailed] = useState(false)
  // Embedded raster images are already available after the note is decrypted.
  const embedded = /^data:image\/(?:png|jpeg|gif|webp);base64,/i.test(source)
  if (!embedded || failed) {
    return <Text style={[styles.previewCompact, { color: colors.secondary }]}>{alt || 'Image attachment'}</Text>
  }
  return (
    <Image
      source={{ uri: source }}
      accessibilityLabel={alt || 'Image attachment'}
      accessible
      resizeMode="contain"
      onError={() => setFailed(true)}
      style={{ width: '100%', height: compact ? 74 : 160 }}
    />
  )
}

function PreviewNode({ node, index = 0, compact = false, depth = 0 }: {
  node: JSONContent
  index?: number
  compact?: boolean
  depth?: number
}) {
  const colors = useHomeTheme()
  if (depth > 8) return null
  const children = (node.content ?? []).map((child, childIndex) => (
    <PreviewNode key={`${index}.${childIndex}`} node={child} index={childIndex} compact={compact} depth={depth + 1} />
  ))

  switch (node.type) {
    case 'text':
      return inlineText(node, `text.${index}`)
    case 'hardBreak':
      return '\n'
    case 'image': {
      const source = typeof node.attrs?.src === 'string' ? node.attrs.src : ''
      const alt = typeof node.attrs?.alt === 'string' ? node.attrs.alt : ''
      return <PreviewImage key={source} source={source} alt={alt} compact={compact} />
    }
    case 'paragraph':
      if (!children.length) return null
      return <Text style={[styles.previewText, { color: colors.secondary }, compact && styles.previewCompact]}>{children}</Text>
    case 'heading':
      return <Text style={[styles.previewText, styles.previewHeading, { color: colors.text }, node.attrs?.level === 1 && styles.previewH1, node.attrs?.level === 3 && styles.previewH3]}>{children}</Text>
    case 'bulletList':
    case 'orderedList':
      return <View style={styles.previewList}>{(node.content ?? []).map((item, itemIndex) => (
        <View key={itemIndex} style={styles.previewListRow}>
          <Text style={[styles.previewBullet, { color: colors.secondary }]}>{node.type === 'bulletList' ? '•' : `${(Number(node.attrs?.start) || 1) + itemIndex}.`}</Text>
          <View style={styles.previewListContent}><PreviewNode node={item} index={itemIndex} compact={compact} depth={depth + 1} /></View>
        </View>
      ))}</View>
    case 'taskList':
      return <View style={styles.previewList}>{(node.content ?? []).map((item, itemIndex) => (
        <View key={itemIndex} style={styles.previewListRow}>
          <AppIcon name={item.attrs?.checked ? { ios: 'checkmark.square.fill', android: 'check_box', web: 'check_box' } : { ios: 'square', android: 'check_box_outline_blank', web: 'check_box_outline_blank' }} size={compact ? 12 : 16} color={colors.secondary} />
          <View style={styles.previewListContent}><PreviewNode node={item} index={itemIndex} compact={compact} depth={depth + 1} /></View>
        </View>
      ))}</View>
    case 'blockquote':
      return <View style={[styles.previewQuote, { borderColor: colors.accent }]}>{children}</View>
    case 'codeBlock':
      return <View style={[styles.previewCode, { backgroundColor: colors.subtle }]}><Text style={[styles.previewCodeText, { color: colors.text }]}>{children}</Text></View>
    case 'horizontalRule':
      return <View style={[styles.rule, { backgroundColor: colors.separator }]} />
    case 'table':
      return (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.tablePreview}>
          <View>
            {(node.content ?? []).map((row, rowIndex) => (
              <View key={rowIndex} style={styles.tableRow}>
                {(row.content ?? []).map((cell, cellIndex) => (
                  <View key={cellIndex} style={[styles.tableCell, { borderColor: colors.separator, backgroundColor: rowIndex === 0 ? colors.subtle : colors.surfaceElevated }]}>
                    <PreviewNode node={cell} index={cellIndex} compact={compact} depth={depth + 1} />
                  </View>
                ))}
              </View>
            ))}
          </View>
        </ScrollView>
      )
    case 'listItem':
    case 'taskItem':
    case 'tableCell':
    case 'tableHeader':
      return <>{children}</>
    default:
      return <>{children}</>
  }
}

const compactPreviewHeight = 90

export function RichNotePreview({ content, compact = false, paperFill }: {
  content: JSONContent
  compact?: boolean
  paperFill?: string
}) {
  const [height, setHeight] = useState(0)
  const children = (content.content ?? []).filter((node) => node.type !== 'paragraph' || node.content?.length)
  if (!children.length) return null
  const visible = compact ? children.slice(0, 12) : children
  const overflowing = compact && (height > compactPreviewHeight || visible.length < children.length)
  return (
    <View style={compact && styles.previewDocumentCompact}>
      <View style={styles.previewDocument} onLayout={compact ? ({ nativeEvent }) => setHeight(nativeEvent.layout.height) : undefined}>
        {visible.map((node, index) => <PreviewNode key={index} node={node} index={index} compact={compact} />)}
      </View>
      {overflowing && paperFill ? (
        <View pointerEvents="none" style={[styles.previewFade, {
          experimental_backgroundImage: `linear-gradient(to bottom, ${paperFill}00, ${paperFill})`,
        }]} />
      ) : null}
    </View>
  )
}

function TextBlock({
  node,
  path,
  focused,
  placeholder,
  onFocus,
  onBlur,
  onChangeText,
  onSelectionChange,
  onSubmitEditing,
  readOnly,
}: {
  node: JSONContent
  path: NodePath
  focused: boolean
  placeholder?: string
  onFocus: (path: NodePath) => void
  onBlur: (path: NodePath) => void
  onChangeText: (path: NodePath, value: string) => void
  onSelectionChange: (path: NodePath, selection: { start: number; end: number }) => void
  onSubmitEditing: (path: NodePath) => void
  readOnly: boolean
}) {
  const colors = useHomeTheme()
  const inputRef = useRef<ComponentRef<typeof TextInput>>(null)
  const value = getTextAtNode(node)
  useEffect(() => {
    if (focused) inputRef.current?.focus()
  }, [focused])

  const blockStyle = [
    styles.editableText,
    { color: colors.text },
    node.type === 'heading' && (node.attrs?.level === 1 ? styles.editorH1 : node.attrs?.level === 2 ? styles.editorH2 : styles.editorH3),
    node.type === 'codeBlock' && [styles.editorCode, { backgroundColor: colors.subtle }],
  ]

  if (focused && !readOnly) {
    return (
      <TextInput
        ref={inputRef}
        accessibilityLabel={node.type === 'heading' ? `Heading level ${node.attrs?.level ?? 1}` : node.type === 'codeBlock' ? 'Code block' : 'Note paragraph'}
        multiline
        textAlignVertical="top"
        value={value}
        placeholder={placeholder ?? 'Write something…'}
        placeholderTextColor={colors.muted}
        onFocus={() => onFocus(path)}
        onBlur={() => onBlur(path)}
        onChangeText={(text) => onChangeText(path, text)}
        onSelectionChange={({ nativeEvent }) => onSelectionChange(path, nativeEvent.selection)}
        onSubmitEditing={() => onSubmitEditing(path)}
        submitBehavior="submit"
        style={blockStyle}
        spellCheck
      />
    )
  }

  return (
    <Pressable
      accessibilityRole="text"
      accessibilityLabel={value || 'Empty paragraph'}
      disabled={readOnly}
      onPress={() => onFocus(path)}
      style={styles.readableTextBlock}
    >
      <Text style={blockStyle} selectable>{value ? <InlineContent node={node} /> : <Text style={{ color: colors.muted }}>{placeholder ?? 'Write something…'}</Text>}</Text>
    </Pressable>
  )
}

function EditorNode({
  node,
  path,
  focusedKey,
  onFocus,
  onBlur,
  onChangeText,
  onSelectionChange,
  onToggleTask,
  onSubmitEditing,
  readOnly,
}: {
  node: JSONContent
  path: NodePath
  focusedKey: string | null
  onFocus: (path: NodePath) => void
  onBlur: (path: NodePath) => void
  onChangeText: (path: NodePath, value: string) => void
  onSelectionChange: (path: NodePath, selection: { start: number; end: number }) => void
  onToggleTask: (path: NodePath) => void
  onSubmitEditing: (path: NodePath) => void
  readOnly: boolean
}) {
  const colors = useHomeTheme()
  const children = (node.content ?? []).map((child, index) => (
    <EditorNode
      key={`${pathKey(path)}.${index}`}
      node={child}
      path={[...path, index]}
      focusedKey={focusedKey}
      onFocus={onFocus}
      onBlur={onBlur}
      onChangeText={onChangeText}
      onSelectionChange={onSelectionChange}
      onToggleTask={onToggleTask}
      onSubmitEditing={onSubmitEditing}
      readOnly={readOnly}
    />
  ))

  if (node.type === 'paragraph' || node.type === 'heading' || node.type === 'codeBlock') {
    return (
      <TextBlock
        node={node}
        path={path}
        focused={focusedKey === pathKey(path)}
        onFocus={onFocus}
        onBlur={onBlur}
        onChangeText={onChangeText}
        onSelectionChange={onSelectionChange}
        onSubmitEditing={onSubmitEditing}
        readOnly={readOnly}
      />
    )
  }
  if (node.type === 'blockquote') return <View style={[styles.editorQuote, { borderColor: colors.accent }]}>{children}</View>
  if (node.type === 'bulletList' || node.type === 'orderedList' || node.type === 'taskList') {
    return <View style={styles.editorList}>{(node.content ?? []).map((item, index) => {
      const itemPath = [...path, index]
      return (
        <View key={index} style={styles.editorListRow}>
          {item.type === 'taskItem' ? (
            <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: Boolean(item.attrs?.checked), disabled: readOnly }} accessibilityLabel={`${item.attrs?.checked ? 'Complete' : 'Incomplete'} checklist item`} disabled={readOnly} onPress={() => onToggleTask(itemPath)} style={styles.taskControl}>
              <AppIcon name={item.attrs?.checked ? { ios: 'checkmark.square.fill', android: 'check_box', web: 'check_box' } : { ios: 'square', android: 'check_box_outline_blank', web: 'check_box_outline_blank' }} size={20} color={colors.accent} />
            </Pressable>
          ) : <Text style={[styles.editorListMarker, { color: colors.secondary }]}>{node.type === 'bulletList' ? '•' : `${index + 1}.`}</Text>}
          <View style={styles.editorListContent}>
            {(item.content ?? []).map((child, childIndex) => (
              <EditorNode key={childIndex} node={child} path={[...itemPath, childIndex]} focusedKey={focusedKey} onFocus={onFocus} onBlur={onBlur} onChangeText={onChangeText} onSelectionChange={onSelectionChange} onToggleTask={onToggleTask} onSubmitEditing={onSubmitEditing} readOnly={readOnly} />
            ))}
          </View>
        </View>
      )
    })}</View>
  }
  if (node.type === 'table') {
    return (
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.editorTableScroll}>
        <View style={styles.editorTable}>
          {(node.content ?? []).map((row, rowIndex) => (
            <View key={rowIndex} style={styles.tableRow}>
              {(row.content ?? []).map((cell, cellIndex) => (
                <View key={cellIndex} style={[styles.editorTableCell, { borderColor: colors.separator, backgroundColor: cell.type === 'tableHeader' ? colors.subtle : colors.surfaceElevated }]}>
                  {(cell.content ?? []).map((child, childIndex) => (
                    <EditorNode key={childIndex} node={child} path={[...path, rowIndex, cellIndex, childIndex]} focusedKey={focusedKey} onFocus={onFocus} onBlur={onBlur} onChangeText={onChangeText} onSelectionChange={onSelectionChange} onToggleTask={onToggleTask} onSubmitEditing={onSubmitEditing} readOnly={readOnly} />
                  ))}
                </View>
              ))}
            </View>
          ))}
        </View>
      </ScrollView>
    )
  }
  if (node.type === 'horizontalRule') return <View style={[styles.rule, styles.editorRule, { backgroundColor: colors.separator }]} />
  if (node.type === 'taskItem') return <View style={styles.editorListContent}>{children}</View>
  if (node.type === 'listItem' || node.type === 'tableCell' || node.type === 'tableHeader') return <View style={styles.editorListContent}>{children}</View>
  return <View style={styles.editorUnknown}>{children}</View>
}

export function RichNoteEditorContent({
  content,
  focusedKey,
  onFocus,
  onBlur,
  onChangeText,
  onSelectionChange,
  onToggleTask,
  onSubmitEditing,
  readOnly = false,
}: {
  content: JSONContent
  focusedKey: string | null
  onFocus: (path: NodePath) => void
  onBlur: (path: NodePath) => void
  onChangeText: (path: NodePath, value: string) => void
  onSelectionChange: (path: NodePath, selection: { start: number; end: number }) => void
  onToggleTask: (path: NodePath) => void
  onSubmitEditing: (path: NodePath) => void
  readOnly?: boolean
}) {
  return (
    <View style={styles.editorDocument}>
      {(content.content ?? []).map((node, index) => (
        <EditorNode key={index} node={node} path={[index]} focusedKey={focusedKey} onFocus={onFocus} onBlur={onBlur} onChangeText={onChangeText} onSelectionChange={onSelectionChange} onToggleTask={onToggleTask} onSubmitEditing={onSubmitEditing} readOnly={readOnly} />
      ))}
    </View>
  )
}

const styles = StyleSheet.create({
  previewDocument: { gap: 4 },
  previewDocumentCompact: { maxHeight: compactPreviewHeight, overflow: 'hidden' },
  previewFade: { position: 'absolute', bottom: 0, left: 0, right: 0, height: 22 },
  previewText: { fontSize: 14, lineHeight: 21 },
  previewCompact: { fontSize: 12, lineHeight: 17 },
  previewHeading: { fontWeight: '700', fontSize: 16, lineHeight: 21 },
  previewH1: { fontSize: 20, lineHeight: 25 },
  previewH3: { fontSize: 14, lineHeight: 19 },
  previewList: { gap: 3, paddingVertical: 1 },
  previewListRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 6 },
  previewBullet: { minWidth: 16, fontSize: 14, lineHeight: 20 },
  previewListContent: { flex: 1 },
  previewQuote: { borderLeftWidth: 2, paddingLeft: 8, marginVertical: 2 },
  previewCode: { paddingHorizontal: 7, paddingVertical: 5, borderRadius: 6, borderCurve: 'continuous' },
  previewCodeText: { fontFamily: 'monospace', fontSize: 12 },
  rule: { height: StyleSheet.hairlineWidth, marginVertical: 7 },
  tablePreview: { paddingVertical: 2 },
  tableRow: { flexDirection: 'row' },
  tableCell: { width: 112, minHeight: 31, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 5, paddingVertical: 3 },
  bold: { fontWeight: '700' },
  italic: { fontStyle: 'italic' },
  underline: { textDecorationLine: 'underline' },
  strike: { textDecorationLine: 'line-through' },
  inlineCode: { fontFamily: 'monospace' },
  editorDocument: { gap: spacing.md },
  readableTextBlock: { minHeight: 25, justifyContent: 'center' },
  editableText: { minHeight: 28, padding: 0, margin: 0, fontSize: 16, lineHeight: 25, fontWeight: '400' },
  editorH1: { fontSize: 27, lineHeight: 33, fontWeight: '700', letterSpacing: -0.5 },
  editorH2: { fontSize: 23, lineHeight: 29, fontWeight: '700', letterSpacing: -0.3 },
  editorH3: { fontSize: 19, lineHeight: 25, fontWeight: '600' },
  editorCode: { borderRadius: 9, borderCurve: 'continuous', padding: spacing.md, fontFamily: 'monospace', fontSize: 14 },
  editorQuote: { borderLeftWidth: 3, paddingLeft: spacing.md, gap: spacing.sm },
  editorList: { gap: spacing.sm },
  editorListRow: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm },
  taskControl: { minWidth: 28, minHeight: 35, alignItems: 'center', justifyContent: 'center' },
  editorListMarker: { minWidth: 24, paddingTop: 2, fontSize: 16, lineHeight: 24 },
  editorListContent: { flex: 1, minWidth: 0, gap: spacing.sm },
  editorTableScroll: { paddingVertical: spacing.xs },
  editorTable: { overflow: 'hidden', borderRadius: 8, borderCurve: 'continuous' },
  editorTableCell: { width: 136, minHeight: 44, borderWidth: StyleSheet.hairlineWidth, padding: spacing.xs },
  editorRule: { marginVertical: spacing.md },
  editorUnknown: { gap: spacing.sm },
})

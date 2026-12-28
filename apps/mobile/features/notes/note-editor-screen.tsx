import { useCallback, useEffect, useMemo, useRef, useState, type ComponentRef } from 'react'
import {
  ActivityIndicator,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from 'react-native'
import { router, Stack, useFocusEffect, useLocalSearchParams, useNavigation, usePreventRemove } from 'expo-router'
import * as Haptics from 'expo-haptics'
import { AppButton, AppIcon, AppText, EmptyState } from '@/components/ui/primitives'
import { useHomeTheme, spacing, radii } from '@/features/home/theme'
import { useAuth } from '@/lib/auth/AuthProvider'
import {
  flattenFolders,
  fullDateLabel,
  NOTE_ACCENTS,
  type PlainNote,
  type PlainTag,
} from '@planomy/lib/notes'
import type { JSONContent } from '@tiptap/react'
import type { NativeNotesWorkspace } from './supabase-source'
import { NativeSheet } from './native-sheet'
import { RichNoteEditorContent } from './rich-content'
import {
  applyBlockFormat,
  applyListFormat,
  applyTextMark,
  changeTable,
  getActiveMarks,
  getNodeAtPath,
  insertHorizontalRule,
  insertTable,
  pathKey,
  replaceNodeText,
  splitTextBlock,
  toggleTaskItem,
  type BlockFormat,
  type ListFormat,
  type NodePath,
  type TableAction,
  type TextMarkName,
} from './editor-model'

type SheetState = 'actions' | 'move' | 'color' | 'tags' | 'create-tag' | 'link' | 'table' | 'confirm'
type SaveState = 'loading' | 'saved' | 'saving' | 'error'

function normalizeLink(value: string) {
  const trimmed = value.trim()
  if (!trimmed) return null
  const withProtocol = /^(https?:|mailto:)/i.test(trimmed) ? trimmed : `https://${trimmed}`
  try {
    const url = new URL(withProtocol)
    return ['https:', 'http:', 'mailto:'].includes(url.protocol) ? url.toString() : null
  } catch {
    return null
  }
}

function EditorAction({
  title,
  icon,
  selected = false,
  destructive = false,
  onPress,
}: {
  title: string
  icon?: React.ComponentProps<typeof AppIcon>['name']
  selected?: boolean
  destructive?: boolean
  onPress: () => void
}) {
  const colors = useHomeTheme()
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ selected }} onPress={onPress} style={({ pressed }) => [styles.sheetAction, pressed && styles.sheetActionPressed]}>
      {icon ? <AppIcon name={icon} size={19} color={destructive ? colors.danger : selected ? colors.accent : colors.secondary} /> : null}
      <AppText style={styles.sheetActionLabel} tone={destructive ? 'danger' : 'primary'} weight={selected ? '600' : '500'}>{title}</AppText>
      {selected ? <AppIcon name={{ ios: 'checkmark', android: 'check', web: 'check' }} color={colors.accent} size={18} /> : null}
    </Pressable>
  )
}

function ToolbarButton({
  label,
  icon,
  active = false,
  disabled = false,
  onPress,
}: {
  label: string
  icon: React.ComponentProps<typeof AppIcon>['name']
  active?: boolean
  disabled?: boolean
  onPress: () => void
}) {
  const colors = useHomeTheme()
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: active, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.toolButton, { backgroundColor: active ? colors.accentSubtle : colors.surface }, pressed && styles.toolPressed, disabled && styles.toolDisabled]}
    >
      <AppIcon name={icon} size={18} color={active ? colors.accent : colors.secondary} />
    </Pressable>
  )
}

const emptyDocument: JSONContent = { type: 'doc', content: [{ type: 'paragraph' }] }

export default function NoteEditorScreen() {
  const { id = '', focus } = useLocalSearchParams<{ id?: string; focus?: string }>()
  const { notesSource } = useAuth()
  const colors = useHomeTheme()
  const navigation = useNavigation()
  const titleRef = useRef<ComponentRef<typeof TextInput>>(null)
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const savePromise = useRef<Promise<boolean> | null>(null)
  const version = useRef(0)
  const savedVersion = useRef(0)
  const draftRef = useRef<{ title: string; content: JSONContent }>({ title: '', content: emptyDocument })
  const documentRef = useRef<JSONContent>(emptyDocument)
  const undoStack = useRef<JSONContent[]>([])
  const redoStack = useRef<JSONContent[]>([])
  const [note, setNote] = useState<PlainNote | null>(null)
  const [workspace, setWorkspace] = useState<NativeNotesWorkspace>({ notes: [], folders: [], tags: [], tagLinks: [] })
  const [title, setTitle] = useState('')
  const [content, setContent] = useState<JSONContent>(emptyDocument)
  const [focusedPath, setFocusedPath] = useState<string | null>(null)
  const [activePath, setActivePath] = useState<NodePath | null>([0])
  const activePathRef = useRef<NodePath | null>([0])
  const [selection, setSelection] = useState({ start: 0, end: 0 })
  const selectionRef = useRef({ start: 0, end: 0 })
  const [loadState, setLoadState] = useState<'loading' | 'ready' | 'error'>('loading')
  const [saveState, setSaveState] = useState<SaveState>('loading')
  const [dirty, setDirty] = useState(false)
  const [sheet, setSheet] = useState<SheetState | null>(null)
  const [notice, setNotice] = useState('')
  const [linkValue, setLinkValue] = useState('')
  const [tagValue, setTagValue] = useState('')
  const [history, setHistory] = useState({ canUndo: false, canRedo: false })

  const loadNote = useCallback(async () => {
    if (!notesSource || !id) {
      setLoadState('error')
      return
    }
    setLoadState('loading')
    try {
      const nextWorkspace = await notesSource.getNotesWorkspace()
      const current = nextWorkspace.notes.find((item) => item.id === id)
      if (!current) throw new Error('This note could not be found.')
      setWorkspace(nextWorkspace)
      setNote(current)
      setTitle(current.title)
      setContent(current.content)
      draftRef.current = { title: current.title, content: current.content }
      documentRef.current = current.content
      version.current = 0
      savedVersion.current = 0
      setDirty(false)
      setSaveState('saved')
      setLoadState('ready')
      setActivePath(current.content.content?.length ? [0] : [0])
      activePathRef.current = current.content.content?.length ? [0] : [0]
      if (focus === '1') requestAnimationFrame(() => titleRef.current?.focus())
    } catch {
      setLoadState('error')
    }
  }, [focus, id, notesSource])

  useFocusEffect(useCallback(() => {
    void loadNote()
  }, [loadNote]))

  const saveDraft = useCallback(async (): Promise<boolean> => {
    if (!notesSource || !id) return false
    if (saveTimer.current) {
      clearTimeout(saveTimer.current)
      saveTimer.current = null
    }
    if (savePromise.current) return savePromise.current
    if (savedVersion.current >= version.current) return true
    setSaveState('saving')
    const operation = (async () => {
      try {
        while (savedVersion.current < version.current) {
          const savingVersion = version.current
          const snapshot = { title: draftRef.current.title, content: draftRef.current.content }
          const updatedAt = await notesSource.updateNote(id, snapshot)
          savedVersion.current = savingVersion
          setNote((current) => current ? { ...current, ...snapshot, updated_at: updatedAt } : current)
          if (savedVersion.current < version.current) continue
        }
        setDirty(false)
        setSaveState('saved')
        return true
      } catch {
        setDirty(true)
        setSaveState('error')
        return false
      }
    })()
    savePromise.current = operation
    const result = await operation
    savePromise.current = null
    return result
  }, [id, notesSource])

  const scheduleSave = useCallback(() => {
    version.current += 1
    setDirty(true)
    setSaveState('saving')
    if (saveTimer.current) clearTimeout(saveTimer.current)
    saveTimer.current = setTimeout(() => { void saveDraft() }, 620)
  }, [saveDraft])

  useEffect(() => () => {
    if (saveTimer.current) clearTimeout(saveTimer.current)
  }, [])

  usePreventRemove(dirty, ({ data }) => {
    void saveDraft().then((saved) => {
      if (saved) navigation.dispatch(data.action)
      else setNotice('Changes are still unsaved. Check your connection, then tap Retry save.')
    })
  })

  const folderMap = useMemo(() => new Map(workspace.folders.map((folder) => [folder.id, folder])), [workspace.folders])
  const attachedTagIds = useMemo(() => workspace.tagLinks.filter((link) => link.note_id === id).map((link) => link.tag_id), [id, workspace.tagLinks])
  const attachedTags = useMemo(() => workspace.tags.filter((tag) => attachedTagIds.includes(tag.id)), [attachedTagIds, workspace.tags])
  const activeMarks = useMemo(() => activePath ? getActiveMarks(content, activePath, selection) : new Set<TextMarkName>(), [activePath, content, selection])
  const activeNode = activePath ? getNodeAtPath(content, activePath) : null
  const activeAncestorTypes = activePath
    ? activePath.map((_, index) => getNodeAtPath(content, activePath.slice(0, index + 1))?.type).filter((type): type is string => Boolean(type))
    : []
  const tablePath = activePath?.findIndex((_, index) => getNodeAtPath(content, activePath.slice(0, index + 1))?.type === 'table') ?? -1
  const isReadOnly = Boolean(note?.deleted_at)

  function announce(message: string) {
    setNotice(message)
    setTimeout(() => setNotice((current) => current === message ? '' : current), 2800)
  }

  function updateTitle(value: string) {
    setTitle(value)
    draftRef.current = { ...draftRef.current, title: value }
    scheduleSave()
  }

  function commitContent(next: JSONContent, remember = true) {
    if (JSON.stringify(next) === JSON.stringify(documentRef.current)) return
    if (remember) {
      undoStack.current.push(documentRef.current)
      if (undoStack.current.length > 60) undoStack.current.shift()
      redoStack.current = []
    }
    documentRef.current = next
    setContent(next)
    draftRef.current = { ...draftRef.current, content: next }
    setHistory({ canUndo: undoStack.current.length > 0, canRedo: redoStack.current.length > 0 })
    scheduleSave()
  }

  function updateBlockText(path: NodePath, value: string) {
    commitContent(replaceNodeText(documentRef.current, path, value))
  }

  function submitTextBlock(path: NodePath) {
    if (isReadOnly) return
    const next = splitTextBlock(documentRef.current, path, selectionRef.current)
    commitContent(next)
    const currentIndex = path[path.length - 1]
    const nextPath = [...path.slice(0, -1), currentIndex + 1]
    selectionRef.current = { start: 0, end: 0 }
    setSelection(selectionRef.current)
    activePathRef.current = nextPath
    setActivePath(nextPath)
    setFocusedPath(pathKey(nextPath))
  }

  function undo() {
    const previous = undoStack.current.pop()
    if (!previous) return
    redoStack.current.push(documentRef.current)
    commitContent(previous, false)
    void Haptics.selectionAsync()
  }

  function redo() {
    const next = redoStack.current.pop()
    if (!next) return
    undoStack.current.push(documentRef.current)
    commitContent(next, false)
    void Haptics.selectionAsync()
  }

  function formatMark(mark: TextMarkName, attrs?: Record<string, unknown>) {
    const path = activePathRef.current
    if (!path || isReadOnly) return
    commitContent(applyTextMark(documentRef.current, path, selectionRef.current, mark, attrs))
    void Haptics.selectionAsync()
  }

  function formatBlock(format: BlockFormat) {
    const path = activePathRef.current
    if (!path || isReadOnly) return
    const quoteAncestorIndex = path.findIndex((_, index) => getNodeAtPath(documentRef.current, path.slice(0, index + 1))?.type === 'blockquote')
    const quotePath = quoteAncestorIndex >= 0 ? path.slice(0, quoteAncestorIndex + 1) : null
    commitContent(applyBlockFormat(documentRef.current, path, format))
    const nextPath = format === 'blockquote'
      ? quotePath
        ? [...quotePath.slice(0, -1), quotePath[quotePath.length - 1] + (path[quotePath.length] ?? 0), ...path.slice(quotePath.length + 1)]
        : [...path, 0]
      : path
    activePathRef.current = nextPath
    setActivePath(nextPath)
    setFocusedPath(pathKey(nextPath))
    void Haptics.selectionAsync()
  }

  function formatList(format: ListFormat) {
    const path = activePathRef.current
    if (!path || isReadOnly) return
    const listTypes = ['bulletList', 'orderedList', 'taskList']
    const listAncestorIndex = path.findIndex((_, index) => listTypes.includes(getNodeAtPath(documentRef.current, path.slice(0, index + 1))?.type ?? ''))
    const listPath = listAncestorIndex >= 0 ? path.slice(0, listAncestorIndex + 1) : null
    const currentList = listPath ? getNodeAtPath(documentRef.current, listPath) : null
    const wasSameList = currentList?.type === format
    const next = applyListFormat(documentRef.current, path, format)
    commitContent(next)
    const nextPath = wasSameList ? listPath ?? path : listPath ? path : [...path, 0, 0]
    activePathRef.current = nextPath
    setActivePath(nextPath)
    setFocusedPath(pathKey(nextPath))
    void Haptics.selectionAsync()
  }

  function addHorizontalRule() {
    if (isReadOnly) return
    const withRule = insertHorizontalRule(documentRef.current)
    const next = { ...withRule, content: [...(withRule.content ?? []), { type: 'paragraph' }] }
    commitContent(next)
    const nextPath = [(next.content?.length ?? 1) - 1]
    activePathRef.current = nextPath
    setActivePath(nextPath)
    Keyboard.dismiss()
  }

  function addTable() {
    if (isReadOnly) return
    if (tablePath >= 0) {
      setSheet('table')
      return
    }
    const next = insertTable(documentRef.current)
    commitContent(next)
    const nextPath = [(next.content?.length ?? 1) - 1, 0, 0, 0]
    activePathRef.current = nextPath
    setActivePath(nextPath)
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)
  }

  function editTable(action: TableAction) {
    if (!activePath || isReadOnly) return
    commitContent(changeTable(documentRef.current, activePath, action))
    setSheet(null)
    void Haptics.selectionAsync()
  }

  function openLinkSheet() {
    const path = activePathRef.current
    const node = path ? getNodeAtPath(documentRef.current, path) : null
    const currentLink = node?.content?.flatMap((child) => child.marks ?? []).find((mark) => mark.type === 'link')
    setLinkValue(typeof currentLink?.attrs?.href === 'string' ? currentLink.attrs.href : '')
    setSheet('link')
  }

  function applyLink() {
    const path = activePathRef.current
    const value = normalizeLink(linkValue)
    if (!path || !value || isReadOnly) {
      announce('Enter a valid web or email address.')
      return
    }
    commitContent(applyTextMark(documentRef.current, path, selectionRef.current, 'link', { href: value, target: '_blank', rel: 'noopener noreferrer' }))
    setSheet(null)
    void Haptics.selectionAsync()
  }

  function removeLink() {
    const path = activePathRef.current
    if (!path) return
    commitContent(applyTextMark(documentRef.current, path, selectionRef.current, 'link'))
    setSheet(null)
  }

  function activeSelection(path: NodePath, next: { start: number; end: number }) {
    activePathRef.current = path
    setActivePath(path)
    selectionRef.current = next
    setSelection(next)
  }

  function focusBlock(path: NodePath) {
    activePathRef.current = path
    setActivePath(path)
    setFocusedPath(pathKey(path))
  }

  async function changeNoteMetadata(patch: { folderId?: string | null; pinned?: boolean; accent?: string | null }) {
    if (!notesSource || !note) return false
    try {
      const updatedAt = await notesSource.updateNote(note.id, patch)
      const next: PlainNote = {
        ...note,
        ...(patch.folderId !== undefined ? { folder_id: patch.folderId } : {}),
        ...(patch.pinned !== undefined ? { pinned: patch.pinned } : {}),
        ...(patch.accent !== undefined ? { accent: patch.accent } : {}),
        updated_at: updatedAt,
      }
      setNote(next)
      setWorkspace((current) => ({ ...current, notes: current.notes.map((item) => item.id === next.id ? next : item) }))
      setSheet(null)
      return true
    } catch (error) {
      announce(error instanceof Error ? error.message : 'The note could not be updated.')
      return false
    }
  }

  async function duplicateNote() {
    if (!notesSource || !note || !(await saveDraft())) return
    try {
      const duplicate = await notesSource.createNote({ title: `${note.title.trim() || 'Untitled'} copy`, content: documentRef.current, folderId: note.folder_id, accent: note.accent })
      const results = await Promise.allSettled(attachedTagIds.map((tagId) => notesSource.addNoteTag(duplicate.id, tagId)))
      setSheet(null)
      if (results.some((result) => result.status === 'rejected')) announce('The note was copied, but some tags could not be copied.')
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
      router.push({ pathname: '/notes/[id]', params: { id: duplicate.id, focus: '1' } } as never)
    } catch (error) {
      announce(error instanceof Error ? error.message : 'The note could not be duplicated.')
    }
  }

  async function trashCurrentNote() {
    if (!notesSource || !note || !(await saveDraft())) return
    try {
      await notesSource.softDeleteNote(note.id)
      setSheet(null)
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
      router.back()
    } catch (error) {
      announce(error instanceof Error ? error.message : 'The note could not be deleted.')
    }
  }

  async function restoreCurrentNote() {
    if (!notesSource || !note) return
    try {
      await notesSource.restoreNote(note.id)
      setNote({ ...note, deleted_at: null })
      setSheet(null)
      setSaveState('saved')
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
    } catch (error) {
      announce(error instanceof Error ? error.message : 'The note could not be restored.')
    }
  }

  async function permanentlyDeleteCurrentNote() {
    if (!notesSource || !note) return
    try {
      await notesSource.permanentlyDeleteNote(note.id)
      setSheet(null)
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
      router.back()
    } catch (error) {
      announce(error instanceof Error ? error.message : 'The note could not be permanently deleted.')
    }
  }

  async function addTag(tag: PlainTag) {
    if (!notesSource || !note || attachedTagIds.includes(tag.id)) return
    try {
      await notesSource.addNoteTag(note.id, tag.id)
      setWorkspace((current) => ({ ...current, tagLinks: [...current.tagLinks, { user_id: note.user_id, note_id: note.id, tag_id: tag.id, created_at: new Date().toISOString() }] }))
      await Haptics.selectionAsync()
    } catch (error) {
      announce(error instanceof Error ? error.message : 'The tag could not be added.')
    }
  }

  async function removeTag(tagId: string) {
    if (!notesSource || !note) return
    try {
      await notesSource.removeNoteTag(note.id, tagId)
      setWorkspace((current) => ({ ...current, tagLinks: current.tagLinks.filter((link) => !(link.note_id === note.id && link.tag_id === tagId)) }))
      await Haptics.selectionAsync()
    } catch (error) {
      announce(error instanceof Error ? error.message : 'The tag could not be removed.')
    }
  }

  async function createTag() {
    const normalized = tagValue.trim()
    if (!notesSource || !note || !normalized) return
    const duplicate = workspace.tags.find((tag) => tag.name.toLocaleLowerCase() === normalized.toLocaleLowerCase())
    try {
      const tag = duplicate ?? await notesSource.createNoteTag(normalized)
      if (!duplicate) setWorkspace((current) => ({ ...current, tags: [...current.tags, tag] }))
      await addTag(tag)
      setTagValue('')
      setSheet(null)
    } catch (error) {
      announce(error instanceof Error ? error.message : 'The tag could not be created.')
    }
  }

  const folderName = note?.folder_id ? folderMap.get(note.folder_id)?.name : undefined
  const paperFill = note?.accent ? {
    sage: colors.background === '#000000' ? '#202A23' : '#F1F5EE',
    clay: colors.background === '#000000' ? '#2C2422' : '#FAF0EB',
    slate: colors.background === '#000000' ? '#22282E' : '#EFF3F7',
    lilac: colors.background === '#000000' ? '#29242F' : '#F5F0F9',
    sand: colors.background === '#000000' ? '#2C2920' : '#F8F3E6',
  }[note.accent] : colors.surfaceElevated
  const paperAccent = note?.accent ? {
    sage: '#789777',
    clay: '#BE846B',
    slate: '#758B9E',
    lilac: '#9684AB',
    sand: '#AE9863',
  }[note.accent] : colors.accent
  const paperEdge = colors.background === '#000000' ? '#35363A' : '#E2DED4'

  function toggleTask(path: NodePath) {
    commitContent(toggleTaskItem(documentRef.current, path))
    void Haptics.selectionAsync()
  }

  function renderSheetAction(title: string, icon: React.ComponentProps<typeof AppIcon>['name'], action: () => void, destructive = false) {
    return <EditorAction key={title} title={title} icon={icon} destructive={destructive} onPress={action} />
  }

  return (
    <View style={[styles.screen, { backgroundColor: colors.background }]} collapsable={false}>
      <Stack.Screen options={{
        title: note?.title.trim() || 'Note',
        headerBackTitle: 'Notes',
        headerLargeTitleEnabled: false,
        headerRight: Platform.OS === 'android' ? () => (
          <Pressable accessibilityRole="button" accessibilityLabel="Note actions" onPress={() => setSheet('actions')} style={styles.androidMore}>
            <AppIcon name={{ ios: 'ellipsis', android: 'more_horiz', web: 'more_horiz' }} color={colors.accent} size={22} />
          </Pressable>
        ) : undefined,
      }} />
      {Platform.OS === 'ios' ? (
        <Stack.Toolbar placement="right">
          <Stack.Toolbar.Button icon="ellipsis" accessibilityLabel="Note actions" onPress={() => setSheet('actions')} />
        </Stack.Toolbar>
      ) : null}

      {loadState === 'loading' ? (
        <View style={styles.state}><ActivityIndicator color={colors.accent} /><AppText tone="secondary">Opening your note…</AppText></View>
      ) : loadState === 'error' || !note ? (
        <EmptyState title="Couldn’t open this note" description="The note may have been deleted or your vault is unavailable." icon={{ ios: 'exclamationmark.triangle', android: 'error_outline', web: 'error_outline' }} action={<AppButton title="Try again" onPress={() => void loadNote()} />} />
      ) : (
        <KeyboardAvoidingView style={styles.keyboard} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
          {notice ? <Pressable accessibilityLiveRegion="polite" onPress={() => { void saveDraft() }} style={[styles.notice, { backgroundColor: colors.surface, borderColor: colors.separator }]}><AppText variant="footnote">{notice}</AppText></Pressable> : null}
          <ScrollView
            style={styles.scroll}
            contentInsetAdjustmentBehavior="automatic"
            keyboardShouldPersistTaps="always"
            keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
            contentContainerStyle={styles.scrollContent}
          >
            <View style={styles.paperStack}>
              <View style={[styles.paperBack, { backgroundColor: colors.background === '#000000' ? '#18191B' : '#D8D4CA', borderColor: paperEdge }]} />
              <View style={[styles.paperMid, { backgroundColor: colors.background === '#000000' ? '#202124' : '#EEEAE0', borderColor: paperEdge }]} />
              <View style={[styles.paper, { backgroundColor: paperFill, borderColor: paperEdge }]}>
                <View style={[styles.paperAccent, { backgroundColor: paperAccent }]} />
                <View pointerEvents="none" style={[styles.paperHighlight, { borderColor: colors.background === '#000000' ? '#FFFFFF11' : '#FFFFFFA6' }]} />
                <View pointerEvents="none" style={styles.paperTexture}>
                  {paperTextureMarks.map((mark, index) => <View key={index} style={[styles.paperTextureMark, { left: mark.left, top: mark.top, width: mark.width, backgroundColor: colors.background === '#000000' ? '#FFFFFF08' : '#554A3509' }]} />)}
                </View>

                <View style={styles.noteMetadata}>
                  <View style={styles.metadataCopy}>
                    <AppText variant="caption" tone="secondary">{folderName ? `Filed in ${folderName}` : 'All Notes'}</AppText>
                    <AppText variant="caption" tone="muted">Edited {fullDateLabel(note.updated_at)}</AppText>
                  </View>
                  <View style={[styles.saveBadge, { backgroundColor: colors.surface }]}>
                    <AppIcon name={saveState === 'error' ? { ios: 'exclamationmark.circle', android: 'error_outline', web: 'error_outline' } : saveState === 'saving' ? { ios: 'arrow.triangle.2.circlepath', android: 'sync', web: 'sync' } : { ios: 'checkmark.circle.fill', android: 'check_circle', web: 'check_circle' }} size={14} color={saveState === 'error' ? colors.danger : saveState === 'saving' ? colors.secondary : colors.success} />
                    <AppText variant="caption" tone={saveState === 'error' ? 'danger' : 'secondary'}>{saveState === 'error' ? 'Not saved' : saveState === 'saving' ? 'Saving' : 'Saved'}</AppText>
                  </View>
                </View>

                <TextInput
                  ref={titleRef}
                  accessibilityLabel="Note title"
                  editable={!isReadOnly}
                  placeholder="Untitled"
                  placeholderTextColor={colors.muted}
                  value={title}
                  onFocus={() => { setFocusedPath(null); activePathRef.current = null; setActivePath(null) }}
                  onChangeText={updateTitle}
                  onBlur={() => { void saveDraft() }}
                  returnKeyType="done"
                  onSubmitEditing={() => Keyboard.dismiss()}
                  style={[styles.titleInput, { color: colors.text, borderBottomColor: colors.separator }]}
                  maxLength={240}
                />

                <View style={styles.tagRow}>
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.tagList}>
                    {attachedTags.map((tag) => (
                      <Pressable key={tag.id} accessibilityRole="button" accessibilityLabel={`Remove ${tag.name} tag`} onPress={() => void removeTag(tag.id)} style={[styles.tagChip, { backgroundColor: colors.accentSubtle }]}>
                        <AppText variant="caption" tone="accent">#{tag.name}</AppText>
                        <AppIcon name={{ ios: 'xmark', android: 'close', web: 'close' }} size={12} color={colors.accentText} />
                      </Pressable>
                    ))}
                    {!isReadOnly ? <Pressable accessibilityRole="button" accessibilityLabel="Add tag" onPress={() => setSheet('tags')} style={[styles.addTag, { borderColor: colors.separator }]}><AppIcon name={{ ios: 'plus', android: 'add', web: 'add' }} size={15} color={colors.secondary} /><AppText variant="caption" tone="secondary">Tag</AppText></Pressable> : null}
                  </ScrollView>
                </View>

                <View style={[styles.toolRail, { borderColor: colors.separator, backgroundColor: colors.background === '#000000' ? '#141517AA' : '#FFFFFFB8' }]}>
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.toolRailContent} keyboardShouldPersistTaps="always">
                    <ToolbarButton label="Undo" icon={{ ios: 'arrow.uturn.backward', android: 'undo', web: 'undo' }} disabled={!history.canUndo || isReadOnly} onPress={undo} />
                    <ToolbarButton label="Redo" icon={{ ios: 'arrow.uturn.forward', android: 'redo', web: 'redo' }} disabled={!history.canRedo || isReadOnly} onPress={redo} />
                    <View style={[styles.toolSeparator, { backgroundColor: colors.separator }]} />
                    <ToolbarButton label="Heading 1" icon={{ ios: 'textformat.size.larger', android: 'format_size', web: 'format_size' }} active={activeNode?.type === 'heading' && activeNode.attrs?.level === 1} disabled={isReadOnly || !activePath} onPress={() => formatBlock('heading-1')} />
                    <ToolbarButton label="Heading 2" icon={{ ios: 'textformat.size', android: 'format_size', web: 'format_size' }} active={activeNode?.type === 'heading' && activeNode.attrs?.level === 2} disabled={isReadOnly || !activePath} onPress={() => formatBlock('heading-2')} />
                    <ToolbarButton label="Heading 3" icon={{ ios: 'textformat.size.smaller', android: 'format_size', web: 'format_size' }} active={activeNode?.type === 'heading' && activeNode.attrs?.level === 3} disabled={isReadOnly || !activePath} onPress={() => formatBlock('heading-3')} />
                    <View style={[styles.toolSeparator, { backgroundColor: colors.separator }]} />
                    <ToolbarButton label="Bold" icon={{ ios: 'bold', android: 'format_bold', web: 'format_bold' }} active={activeMarks.has('bold')} disabled={isReadOnly || !activePath} onPress={() => formatMark('bold')} />
                    <ToolbarButton label="Italic" icon={{ ios: 'italic', android: 'format_italic', web: 'format_italic' }} active={activeMarks.has('italic')} disabled={isReadOnly || !activePath} onPress={() => formatMark('italic')} />
                    <ToolbarButton label="Underline" icon={{ ios: 'underline', android: 'format_underlined', web: 'format_underlined' }} active={activeMarks.has('underline')} disabled={isReadOnly || !activePath} onPress={() => formatMark('underline')} />
                    <ToolbarButton label="Strikethrough" icon={{ ios: 'strikethrough', android: 'format_strikethrough', web: 'format_strikethrough' }} active={activeMarks.has('strike')} disabled={isReadOnly || !activePath} onPress={() => formatMark('strike')} />
                    <ToolbarButton label="Inline code" icon={{ ios: 'chevron.left.forwardslash.chevron.right', android: 'code', web: 'code' }} active={activeMarks.has('code')} disabled={isReadOnly || !activePath} onPress={() => formatMark('code')} />
                    <ToolbarButton label="Bulleted list" icon={{ ios: 'list.bullet', android: 'format_list_bulleted', web: 'format_list_bulleted' }} active={activeAncestorTypes.includes('bulletList')} disabled={isReadOnly || !activePath} onPress={() => formatList('bulletList')} />
                    <ToolbarButton label="Numbered list" icon={{ ios: 'list.number', android: 'format_list_numbered', web: 'format_list_numbered' }} active={activeAncestorTypes.includes('orderedList')} disabled={isReadOnly || !activePath} onPress={() => formatList('orderedList')} />
                    <ToolbarButton label="Checklist" icon={{ ios: 'checklist', android: 'checklist', web: 'checklist' }} active={activeAncestorTypes.includes('taskList')} disabled={isReadOnly || !activePath} onPress={() => formatList('taskList')} />
                    <ToolbarButton label="Blockquote" icon={{ ios: 'text.quote', android: 'format_quote', web: 'format_quote' }} active={activeAncestorTypes.includes('blockquote')} disabled={isReadOnly || !activePath} onPress={() => formatBlock('blockquote')} />
                    <ToolbarButton label="Code block" icon={{ ios: 'chevron.left.forwardslash.chevron.right', android: 'code', web: 'code' }} active={activeNode?.type === 'codeBlock'} disabled={isReadOnly || !activePath} onPress={() => formatBlock('codeBlock')} />
                    <ToolbarButton label="Add link" icon={{ ios: 'link', android: 'link', web: 'link' }} active={activeMarks.has('link')} disabled={isReadOnly || !activePath} onPress={openLinkSheet} />
                    <ToolbarButton label={tablePath >= 0 ? 'Edit table' : 'Insert table'} icon={{ ios: 'tablecells', android: 'table_chart', web: 'table_chart' }} active={tablePath >= 0} disabled={isReadOnly} onPress={addTable} />
                    <ToolbarButton label="Horizontal divider" icon={{ ios: 'minus', android: 'horizontal_rule', web: 'horizontal_rule' }} disabled={isReadOnly} onPress={addHorizontalRule} />
                  </ScrollView>
                </View>

                {isReadOnly ? (
                  <View style={[styles.deletedBanner, { backgroundColor: colors.subtle }]}>
                    <AppIcon name={{ ios: 'trash', android: 'delete_outline', web: 'delete_outline' }} color={colors.secondary} />
                    <AppText tone="secondary">This note is in Recently Deleted. Restore it to edit.</AppText>
                  </View>
                ) : null}

                <RichNoteEditorContent
                  content={content}
                  focusedKey={focusedPath}
                  readOnly={isReadOnly}
                  onFocus={focusBlock}
                  onBlur={() => { setFocusedPath(null); void saveDraft() }}
                  onChangeText={updateBlockText}
                  onSelectionChange={activeSelection}
                  onSubmitEditing={submitTextBlock}
                  onToggleTask={toggleTask}
                />
              </View>
            </View>
          </ScrollView>
          {saveState === 'error' ? <View style={styles.retryBar}><AppText variant="footnote" tone="danger">Your edits are still on this device.</AppText><AppButton title="Retry save" variant="secondary" onPress={() => void saveDraft()} /></View> : null}
        </KeyboardAvoidingView>
      )}

      <NativeSheet visible={sheet !== null} onDismiss={() => setSheet(null)} snapPoints={sheet === 'tags' || sheet === 'move' || sheet === 'table' ? ['half', 'full'] : ['half']}>
        {sheet === 'actions' && note ? (
          <>
            <AppText variant="title" weight="600">{note.title.trim() || 'Untitled'}</AppText>
            {note.deleted_at ? (
              <>
                {renderSheetAction('Restore note', { ios: 'arrow.uturn.backward', android: 'restore_from_trash', web: 'restore_from_trash' }, () => void restoreCurrentNote())}
                {renderSheetAction('Delete permanently', { ios: 'trash.fill', android: 'delete_forever', web: 'delete_forever' }, () => setSheet('confirm'), true)}
              </>
            ) : (
              <>
                {renderSheetAction(note.pinned ? 'Unpin note' : 'Pin note', { ios: 'pin.fill', android: 'push_pin', web: 'push_pin' }, () => void changeNoteMetadata({ pinned: !note.pinned }))}
                <EditorAction title="Duplicate note" icon={{ ios: 'doc.on.doc', android: 'content_copy', web: 'content_copy' }} onPress={duplicateNote} />
                {renderSheetAction('Move to folder', { ios: 'folder', android: 'folder_open', web: 'folder_open' }, () => setSheet('move'))}
                {renderSheetAction('Paper color', { ios: 'paintpalette', android: 'palette', web: 'palette' }, () => setSheet('color'))}
                {renderSheetAction('Move to Recently Deleted', { ios: 'trash', android: 'delete_outline', web: 'delete_outline' }, () => setSheet('confirm'), true)}
              </>
            )}
          </>
        ) : null}

        {sheet === 'move' && note ? (
          <>
            <AppText variant="title" weight="600">Move note</AppText>
            <AppText variant="footnote" tone="secondary">Choose a folder for “{note.title.trim() || 'Untitled'}”.</AppText>
            {renderSheetAction('All Notes (no folder)', { ios: 'tray', android: 'move_to_inbox', web: 'move_to_inbox' }, () => void changeNoteMetadata({ folderId: null }))}
            {flattenFolders(workspace.folders).map(({ folder, depth }) => renderSheetAction(`${'　'.repeat(depth)}${folder.name}`, { ios: 'folder', android: 'folder', web: 'folder' }, () => void changeNoteMetadata({ folderId: folder.id })))}
          </>
        ) : null}

        {sheet === 'color' && note ? (
          <>
            <AppText variant="title" weight="600">Paper color</AppText>
            <AppText variant="footnote" tone="secondary">The material color syncs with your other devices.</AppText>
            <EditorAction title="Default" selected={!note.accent} icon={{ ios: 'circle.lefthalf.filled', android: 'circle', web: 'circle' }} onPress={() => void changeNoteMetadata({ accent: null })} />
            {NOTE_ACCENTS.map((accent) => <EditorAction key={accent} title={accent[0].toUpperCase() + accent.slice(1)} selected={note.accent === accent} icon={{ ios: 'circle.fill', android: 'circle', web: 'circle' }} onPress={() => void changeNoteMetadata({ accent })} />)}
          </>
        ) : null}

        {sheet === 'tags' && note ? (
          <>
            <AppText variant="title" weight="600">Tags</AppText>
            {workspace.tags.filter((tag) => !attachedTagIds.includes(tag.id)).map((tag) => <EditorAction key={tag.id} title={`# ${tag.name}`} icon={{ ios: 'number', android: 'tag', web: 'tag' }} onPress={() => void addTag(tag)} />)}
            {workspace.tags.every((tag) => attachedTagIds.includes(tag.id)) ? <AppText variant="footnote" tone="secondary">No other tags yet.</AppText> : null}
            <View style={styles.sheetFormRow}>
              <TextInput value={tagValue} onChangeText={setTagValue} placeholder="New tag" placeholderTextColor={colors.muted} accessibilityLabel="New tag name" returnKeyType="done" onSubmitEditing={() => void createTag()} style={[styles.sheetInput, { backgroundColor: colors.surface, color: colors.text, borderColor: colors.separator }]} />
              <AppButton title="Create" disabled={!tagValue.trim()} onPress={() => void createTag()} />
            </View>
          </>
        ) : null}

        {sheet === 'create-tag' ? (
          <>
            <AppText variant="title" weight="600">New tag</AppText>
            <TextInput value={tagValue} onChangeText={setTagValue} placeholder="Tag name" placeholderTextColor={colors.muted} accessibilityLabel="Tag name" returnKeyType="done" onSubmitEditing={() => void createTag()} style={[styles.sheetInput, { backgroundColor: colors.surface, color: colors.text, borderColor: colors.separator }]} />
            <AppButton title="Create tag" disabled={!tagValue.trim()} onPress={() => void createTag()} />
          </>
        ) : null}

        {sheet === 'link' ? (
          <>
            <AppText variant="title" weight="600">Add link</AppText>
            <AppText variant="footnote" tone="secondary">Select text in the note first to apply a link to only that text.</AppText>
            <TextInput value={linkValue} onChangeText={setLinkValue} autoCapitalize="none" autoCorrect={false} keyboardType="url" placeholder="https://example.com" placeholderTextColor={colors.muted} accessibilityLabel="Link address" returnKeyType="done" onSubmitEditing={applyLink} style={[styles.sheetInput, { backgroundColor: colors.surface, color: colors.text, borderColor: colors.separator }]} />
            <View style={styles.sheetButtonRow}>
              {activeMarks.has('link') ? <AppButton title="Remove link" variant="secondary" onPress={removeLink} /> : null}
              <AppButton title="Apply link" disabled={!linkValue.trim()} onPress={applyLink} />
            </View>
          </>
        ) : null}

        {sheet === 'table' ? (
          <>
            <AppText variant="title" weight="600">Table</AppText>
            <AppText variant="footnote" tone="secondary">Add or remove rows and columns around the selected cell.</AppText>
            <EditorAction title="Add row below" icon={{ ios: 'plus', android: 'add', web: 'add' }} onPress={() => editTable('add-row')} />
            <EditorAction title="Add column after" icon={{ ios: 'plus', android: 'add', web: 'add' }} onPress={() => editTable('add-column')} />
            <EditorAction title="Delete current row" icon={{ ios: 'minus', android: 'remove', web: 'remove' }} onPress={() => editTable('delete-row')} />
            <EditorAction title="Delete current column" icon={{ ios: 'minus', android: 'remove', web: 'remove' }} onPress={() => editTable('delete-column')} />
            <EditorAction title="Delete table" icon={{ ios: 'trash', android: 'delete_outline', web: 'delete_outline' }} destructive onPress={() => editTable('delete-table')} />
          </>
        ) : null}

        {sheet === 'confirm' ? (
          <>
            <AppText variant="title" weight="600">{note?.deleted_at ? 'Delete this note permanently?' : 'Move this note to Recently Deleted?'}</AppText>
            <AppText variant="footnote" tone="secondary">{note?.deleted_at ? 'The encrypted note will be removed permanently and cannot be restored.' : 'You can restore the note later from Recently Deleted.'}</AppText>
            <View style={styles.sheetButtonRow}>
              <AppButton title="Cancel" variant="secondary" onPress={() => setSheet(null)} />
              <AppButton title={note?.deleted_at ? 'Delete permanently' : 'Move to Recently Deleted'} variant="destructive" onPress={() => note?.deleted_at ? void permanentlyDeleteCurrentNote() : void trashCurrentNote()} />
            </View>
          </>
        ) : null}
      </NativeSheet>
    </View>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  keyboard: { flex: 1 },
  scroll: { flex: 1 },
  scrollContent: { paddingHorizontal: spacing.md, paddingTop: spacing.sm, paddingBottom: spacing.xxxl },
  paperStack: { position: 'relative', marginBottom: spacing.md },
  paperBack: { position: 'absolute', top: 6, left: 7, right: 7, bottom: -5, borderWidth: StyleSheet.hairlineWidth, borderRadius: 21, borderCurve: 'continuous' },
  paperMid: { position: 'absolute', top: 3, left: 3, right: 3, bottom: -2, borderWidth: StyleSheet.hairlineWidth, borderRadius: 20, borderCurve: 'continuous' },
  paper: { overflow: 'hidden', borderWidth: StyleSheet.hairlineWidth, borderRadius: 19, borderCurve: 'continuous', paddingHorizontal: spacing.lg, paddingTop: spacing.md, paddingBottom: spacing.xxl, gap: spacing.md, boxShadow: '0px 8px 20px rgba(35, 30, 20, 0.12), 0px 1px 0px rgba(255,255,255,0.68) inset' },
  paperAccent: { position: 'absolute', top: 0, left: 0, right: 0, height: 3, opacity: 0.55 },
  paperHighlight: { position: 'absolute', left: 8, right: 8, top: 1, height: 1, borderTopWidth: 1 },
  paperTexture: { ...StyleSheet.absoluteFill },
  paperTextureMark: { position: 'absolute', height: 1, borderRadius: 1 },
  noteMetadata: { minHeight: 34, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  metadataCopy: { flex: 1, minWidth: 0, gap: 1 },
  saveBadge: { flexDirection: 'row', alignItems: 'center', gap: spacing.xxs, paddingHorizontal: spacing.sm, paddingVertical: spacing.xs, borderRadius: radii.pill, borderCurve: 'continuous' },
  titleInput: { fontSize: 31, lineHeight: 37, fontWeight: '700', letterSpacing: -0.8, paddingHorizontal: 0, paddingVertical: spacing.sm, borderBottomWidth: StyleSheet.hairlineWidth },
  tagRow: { minHeight: 36 },
  tagList: { alignItems: 'center', gap: spacing.xs, paddingRight: spacing.md },
  tagChip: { minHeight: 29, paddingHorizontal: spacing.sm, borderRadius: radii.pill, borderCurve: 'continuous', flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  addTag: { minHeight: 29, paddingHorizontal: spacing.sm, borderRadius: radii.pill, borderCurve: 'continuous', borderWidth: StyleSheet.hairlineWidth, flexDirection: 'row', alignItems: 'center', gap: spacing.xxs },
  toolRail: { borderWidth: StyleSheet.hairlineWidth, borderRadius: radii.md, borderCurve: 'continuous', marginHorizontal: -spacing.xs, overflow: 'hidden' },
  toolRailContent: { alignItems: 'center', gap: spacing.xs, padding: spacing.xs },
  toolButton: { width: 40, height: 40, borderRadius: 10, borderCurve: 'continuous', alignItems: 'center', justifyContent: 'center' },
  toolPressed: { transform: [{ scale: 0.96 }] },
  toolDisabled: { opacity: 0.38 },
  toolSeparator: { width: StyleSheet.hairlineWidth, height: 24, marginHorizontal: spacing.xxs },
  deletedBanner: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, padding: spacing.md, borderRadius: radii.md, borderCurve: 'continuous' },
  notice: { marginHorizontal: spacing.md, marginTop: spacing.sm, padding: spacing.md, borderWidth: StyleSheet.hairlineWidth, borderRadius: radii.md, borderCurve: 'continuous' },
  retryBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.md, padding: spacing.md, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: '#80808040' },
  state: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.md },
  androidMore: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  sheetAction: { minHeight: 50, paddingHorizontal: spacing.xs, flexDirection: 'row', alignItems: 'center', gap: spacing.md, borderRadius: radii.md, borderCurve: 'continuous' },
  sheetActionPressed: { backgroundColor: '#80808018' },
  sheetActionLabel: { flex: 1 },
  sheetInput: { minHeight: 48, borderWidth: StyleSheet.hairlineWidth, borderRadius: radii.md, borderCurve: 'continuous', paddingHorizontal: spacing.md, fontSize: 16 },
  sheetFormRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  sheetButtonRow: { flexDirection: 'row', justifyContent: 'flex-end', gap: spacing.sm, paddingTop: spacing.sm },
})

const paperTextureMarks: Array<{ left: `${number}%`; top: `${number}%`; width: number }> = [
  { left: '9%', top: '16%', width: 24 },
  { left: '75%', top: '24%', width: 16 },
  { left: '29%', top: '41%', width: 21 },
  { left: '71%', top: '56%', width: 18 },
  { left: '15%', top: '73%', width: 13 },
  { left: '54%', top: '85%', width: 25 },
]

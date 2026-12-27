import { useCallback, useEffect, useMemo, useRef, useState, type ComponentProps, type ComponentRef, type ReactNode } from 'react'
import {
  ActivityIndicator,
  FlatList,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from 'react-native'
import { router, Stack, useFocusEffect } from 'expo-router'
import * as Haptics from 'expo-haptics'
import { AppButton, AppIcon, AppText, EmptyState, SectionHeader } from '@/components/ui/primitives'
import { useHomeTheme, spacing, radii } from '@/features/home/theme'
import { AndroidMoreHeaderButton, AndroidSearchHeaderButton, NativeTabToolbar } from '@/features/navigation/header-actions'
import { useAuth } from '@/lib/auth/AuthProvider'
import {
  EMPTY_NOTE_DOCUMENT,
  NOTE_ACCENTS,
  flattenFolders,
  insertionPosition,
  manualPosition,
  matchesNoteSearch,
  sortNotes,
  type NoteSort,
  type PlainFolder,
  type PlainNote,
  type PlainTag,
} from '@planomy/lib/notes'
import type { NativeNotesWorkspace } from './supabase-source'
import { FolderTile, NotePaperCard } from './notes-cards'
import { NativeSheet } from './native-sheet'

type NotesView = { type: 'all' | 'deleted' | 'unfiled' } | { type: 'folder' | 'tag'; id: string }
type SheetState =
  | { type: 'note-actions'; id: string }
  | { type: 'folder-actions'; id: string }
  | { type: 'tag-actions'; id: string }
  | { type: 'sort' | 'view' }
  | { type: 'move-note'; id: string }
  | { type: 'note-color'; id: string }
  | { type: 'folder-color'; id: string }
  | { type: 'folder-form'; mode: 'create'; parentId: string | null }
  | { type: 'folder-form'; mode: 'rename'; id: string }
  | { type: 'tag-form'; mode: 'create' }
  | { type: 'tag-form'; mode: 'rename'; id: string }
  | { type: 'confirm'; item: 'note' | 'folder' | 'tag'; id: string }

type TargetRect = {
  id: string
  kind: 'note' | 'folder' | 'root'
  x: number
  y: number
  width: number
  height: number
  scrollYAt: number
  folderScrollXAt: number
  horizontal: boolean
}

const sortOptions: Array<{ value: NoteSort; label: string }> = [
  { value: 'modified', label: 'Last edited' },
  { value: 'created', label: 'Date created' },
  { value: 'title', label: 'Alphabetical' },
  { value: 'oldest', label: 'Oldest first' },
  { value: 'manual', label: 'Manual order' },
]

function viewLabel(view: NotesView, folder: PlainFolder | undefined, tag: PlainTag | undefined) {
  if (view.type === 'deleted') return 'Recently Deleted'
  if (view.type === 'unfiled') return 'Unfiled'
  if (view.type === 'folder') return folder?.name ?? 'Folder'
  if (view.type === 'tag') return tag?.name ?? 'Tag'
  return 'All notes'
}

function folderTrail(folder: PlainFolder | undefined, folderMap: Map<string, PlainFolder>) {
  const trail: PlainFolder[] = []
  const visited = new Set<string>()
  for (let current = folder; current && !visited.has(current.id); current = current.parent_id ? folderMap.get(current.parent_id) : undefined) {
    trail.unshift(current)
    visited.add(current.id)
  }
  return trail
}

function SheetAction({
  title,
  subtitle,
  icon,
  destructive = false,
  disabled = false,
  selected = false,
  onPress,
}: {
  title: string
  subtitle?: string
  icon?: ComponentProps<typeof AppIcon>['name']
  destructive?: boolean
  disabled?: boolean
  selected?: boolean
  onPress: () => void
}) {
  const colors = useHomeTheme()
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled, selected }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.sheetAction, pressed && styles.sheetPressed, disabled && styles.sheetDisabled]}
    >
      {icon ? <AppIcon name={icon} size={20} color={destructive ? colors.danger : selected ? colors.accent : colors.secondary} /> : null}
      <View style={styles.sheetActionText}>
        <AppText weight={selected ? '600' : '500'} tone={destructive ? 'danger' : 'primary'}>{title}</AppText>
        {subtitle ? <AppText variant="caption" tone="secondary">{subtitle}</AppText> : null}
      </View>
      {selected ? <AppIcon name={{ ios: 'checkmark', android: 'check', web: 'check' }} size={18} color={colors.accent} /> : null}
    </Pressable>
  )
}

function SheetHeading({ title, subtitle }: { title: string; subtitle?: string }) {
  return (
    <View style={styles.sheetHeading}>
      <AppText variant="title" weight="600" accessibilityRole="header">{title}</AppText>
      {subtitle ? <AppText variant="footnote" tone="secondary">{subtitle}</AppText> : null}
    </View>
  )
}

function MeasuredTarget({
  id,
  kind,
  horizontal = false,
  scrollY,
  folderScrollX,
  onMeasure,
  onRemove,
  style,
  children,
}: {
  id: string
  kind: TargetRect['kind']
  horizontal?: boolean
  scrollY: { current: number }
  folderScrollX: { current: number }
  onMeasure: (rect: TargetRect) => void
  onRemove: (id: string) => void
  style?: object
  children: ReactNode
}) {
  const ref = useRef<ComponentRef<typeof View>>(null)
  const measure = useCallback(() => {
    ref.current?.measureInWindow((x, y, width, height) => {
      onMeasure({ id, kind, x, y, width, height, scrollYAt: scrollY.current, folderScrollXAt: folderScrollX.current, horizontal })
    })
  }, [folderScrollX, horizontal, id, kind, onMeasure, scrollY])
  useEffect(() => () => onRemove(`${kind}:${id}`), [id, kind, onRemove])
  return <View ref={ref} onLayout={measure} style={style}>{children}</View>
}

export default function NotesWorkspaceScreen() {
  const { notesSource } = useAuth()
  const colors = useHomeTheme()
  const { width } = useWindowDimensions()
  const [workspace, setWorkspace] = useState<NativeNotesWorkspace>({ notes: [], folders: [], tags: [], tagLinks: [] })
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [refreshing, setRefreshing] = useState(false)
  const [view, setView] = useState<NotesView>({ type: 'all' })
  const [search, setSearch] = useState('')
  const [sort, setSort] = useState<NoteSort>('modified')
  const [layout, setLayout] = useState<'grid' | 'list'>('grid')
  const [sheet, setSheet] = useState<SheetState | null>(null)
  const [formValue, setFormValue] = useState('')
  const [notice, setNotice] = useState('')
  const [dragging, setDragging] = useState<string | null>(null)
  const [dropTarget, setDropTarget] = useState<string | null>(null)
  const targetRects = useRef(new Map<string, TargetRect>())
  const scrollY = useRef(0)
  const folderScrollX = useRef(0)

  const loadWorkspace = useCallback(async (refresh = false) => {
    if (!notesSource) {
      setStatus('error')
      return
    }
    if (refresh) setRefreshing(true)
    else setStatus('loading')
    try {
      setWorkspace(await notesSource.getNotesWorkspace())
      setStatus('ready')
    } catch {
      setStatus('error')
    } finally {
      setRefreshing(false)
    }
  }, [notesSource])

  useFocusEffect(useCallback(() => {
    void loadWorkspace()
  }, [loadWorkspace]))

  const folderMap = useMemo(() => new Map(workspace.folders.map((folder) => [folder.id, folder])), [workspace.folders])
  const tagMap = useMemo(() => new Map(workspace.tags.map((tag) => [tag.id, tag])), [workspace.tags])
  const links = useMemo(() => {
    const result = new Map<string, string[]>()
    for (const link of workspace.tagLinks) result.set(link.note_id, [...(result.get(link.note_id) ?? []), link.tag_id])
    return result
  }, [workspace.tagLinks])
  const currentFolder = view.type === 'folder' ? folderMap.get(view.id) : undefined
  const currentTag = view.type === 'tag' ? tagMap.get(view.id) : undefined
  const trail = useMemo(() => folderTrail(currentFolder, folderMap), [currentFolder, folderMap])
  const folderCounts = useMemo(() => {
    const counts = new Map<string, number>()
    for (const note of workspace.notes) {
      if (note.folder_id && !note.deleted_at) counts.set(note.folder_id, (counts.get(note.folder_id) ?? 0) + 1)
    }
    return counts
  }, [workspace.notes])

  const scopedNotes = useMemo(() => workspace.notes.filter((note) => {
    if (view.type === 'deleted') return Boolean(note.deleted_at)
    if (note.deleted_at) return false
    if (view.type === 'folder') return note.folder_id === view.id
    if (view.type === 'unfiled') return !note.folder_id
    if (view.type === 'tag') return links.get(note.id)?.includes(view.id)
    return true
  }), [workspace.notes, links, view])
  const visibleNotes = useMemo(() => sortNotes(scopedNotes.filter((note) => matchesNoteSearch(
    note,
    search,
    folderMap.get(note.folder_id ?? '')?.name,
    (links.get(note.id) ?? []).map((id) => tagMap.get(id)?.name ?? ''),
  )), sort), [folderMap, links, scopedNotes, search, sort, tagMap])
  const pinnedNotes = visibleNotes.filter((note) => note.pinned && !note.deleted_at)
  const regularNotes = visibleNotes.filter((note) => !note.pinned || Boolean(note.deleted_at))
  const visibleFolders = useMemo(() => {
    const searchValue = search.trim().toLocaleLowerCase()
    return workspace.folders
      .filter((folder) => searchValue ? folder.name.toLocaleLowerCase().includes(searchValue) : folder.parent_id === (currentFolder?.id ?? null))
      .sort((left, right) => sort === 'manual'
        ? manualPosition(left) - manualPosition(right) || left.id.localeCompare(right.id)
        : left.name.localeCompare(right.name))
  }, [currentFolder?.id, search, sort, workspace.folders])

  const measureTarget = useCallback((rect: TargetRect) => targetRects.current.set(`${rect.kind}:${rect.id}`, rect), [])
  const removeTarget = useCallback((id: string) => targetRects.current.delete(id), [])

  function announce(message: string) {
    setNotice(message)
    setTimeout(() => setNotice((current) => current === message ? '' : current), 2600)
  }

  async function createNote() {
    if (!notesSource) return
    try {
      const folderId = view.type === 'folder' ? view.id : null
      const created = await notesSource.createNote({ title: 'Untitled', content: EMPTY_NOTE_DOCUMENT, folderId })
      setWorkspace((current) => ({ ...current, notes: [created, ...current.notes] }))
      const requestedTagId = view.type === 'tag' ? view.id : null
      if (view.type === 'deleted') setView({ type: 'all' })
      setSearch('')
      if (requestedTagId) {
        try {
          await notesSource.addNoteTag(created.id, requestedTagId)
          setWorkspace((current) => ({ ...current, tagLinks: [...current.tagLinks, { user_id: created.user_id, note_id: created.id, tag_id: requestedTagId, created_at: new Date().toISOString() }] }))
        } catch {
          announce('The note was created, but its tag could not be added.')
        }
      }
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
      router.push({ pathname: '/notes/[id]', params: { id: created.id, focus: '1' } } as never)
    } catch (error) {
      announce(error instanceof Error ? error.message : 'The note could not be created.')
    }
  }

  async function updateNote(note: PlainNote, patch: { folder_id?: string | null; pinned?: boolean; sort_position?: number | null; accent?: string | null }) {
    if (!notesSource) return false
    const previous: Partial<PlainNote> = {}
    for (const key of Object.keys(patch) as Array<keyof typeof patch>) previous[key] = note[key] as never
    setWorkspace((current) => ({ ...current, notes: current.notes.map((item) => item.id === note.id ? { ...item, ...patch } : item) }))
    try {
      await notesSource.updateNote(note.id, {
        ...(patch.folder_id !== undefined ? { folderId: patch.folder_id } : {}),
        ...(patch.pinned !== undefined ? { pinned: patch.pinned } : {}),
        ...(patch.sort_position !== undefined ? { position: patch.sort_position } : {}),
        ...(patch.accent !== undefined ? { accent: patch.accent } : {}),
      })
      return true
    } catch (error) {
      setWorkspace((current) => ({ ...current, notes: current.notes.map((item) => item.id === note.id ? { ...item, ...previous } : item) }))
      announce(error instanceof Error ? error.message : 'The note could not be updated.')
      return false
    }
  }

  async function pinNote(note: PlainNote) {
    if (await updateNote(note, { pinned: !note.pinned })) await Haptics.selectionAsync()
  }

  async function moveNote(note: PlainNote, folderId: string | null) {
    if (note.folder_id === folderId) {
      setSheet(null)
      return
    }
    if (await updateNote(note, { folder_id: folderId })) {
      setSheet(null)
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
    }
  }

  async function duplicateNote(note: PlainNote) {
    if (!notesSource) return
    try {
      const title = `${note.title.trim() || 'Untitled'} copy`
      const duplicate = await notesSource.createNote({ title, content: note.content, folderId: note.folder_id, accent: note.accent })
      const attached = links.get(note.id) ?? []
      const results = await Promise.allSettled(attached.map((tagId) => notesSource.addNoteTag(duplicate.id, tagId)))
      const addedLinks = attached.flatMap((tagId, index) => results[index].status === 'fulfilled' ? [{ user_id: duplicate.user_id, note_id: duplicate.id, tag_id: tagId, created_at: new Date().toISOString() }] : [])
      setWorkspace((current) => ({ ...current, notes: [duplicate, ...current.notes], tagLinks: [...current.tagLinks, ...addedLinks] }))
      setSheet(null)
      if (addedLinks.length < attached.length) announce('The note was copied, but some tags could not be copied.')
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
      router.push({ pathname: '/notes/[id]', params: { id: duplicate.id, focus: '1' } } as never)
    } catch (error) {
      announce(error instanceof Error ? error.message : 'The note could not be duplicated.')
    }
  }

  async function trashNote(noteId: string) {
    if (!notesSource) return
    try {
      await notesSource.softDeleteNote(noteId)
      const now = new Date().toISOString()
      setWorkspace((current) => ({ ...current, notes: current.notes.map((note) => note.id === noteId ? { ...note, deleted_at: now, updated_at: now } : note) }))
      setSheet(null)
      announce('Moved to Recently Deleted.')
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
    } catch (error) {
      announce(error instanceof Error ? error.message : 'The note could not be deleted.')
    }
  }

  async function restoreNote(noteId: string) {
    if (!notesSource) return
    try {
      await notesSource.restoreNote(noteId)
      const now = new Date().toISOString()
      setWorkspace((current) => ({ ...current, notes: current.notes.map((note) => note.id === noteId ? { ...note, deleted_at: null, updated_at: now } : note) }))
      setSheet(null)
      announce('Note restored.')
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
    } catch (error) {
      announce(error instanceof Error ? error.message : 'The note could not be restored.')
    }
  }

  async function permanentlyDeleteNote(noteId: string) {
    if (!notesSource) return
    try {
      await notesSource.permanentlyDeleteNote(noteId)
      setWorkspace((current) => ({ ...current, notes: current.notes.filter((note) => note.id !== noteId), tagLinks: current.tagLinks.filter((link) => link.note_id !== noteId) }))
      setSheet(null)
      announce('Note permanently deleted.')
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
    } catch (error) {
      announce(error instanceof Error ? error.message : 'The note could not be permanently deleted.')
    }
  }

  function openFolderForm(mode: 'create' | 'rename', folder?: PlainFolder, parentId?: string | null) {
    setFormValue(folder?.name ?? '')
    setSheet(mode === 'create'
      ? { type: 'folder-form', mode, parentId: parentId !== undefined ? parentId : folder?.id ?? currentFolder?.id ?? null }
      : { type: 'folder-form', mode, id: folder?.id ?? '' })
  }

  function openTagForm(mode: 'create' | 'rename', tag?: PlainTag) {
    setFormValue(tag?.name ?? '')
    setSheet(mode === 'create' ? { type: 'tag-form', mode } : { type: 'tag-form', mode, id: tag?.id ?? '' })
  }

  async function submitFolderForm() {
    if (!notesSource || !sheet || sheet.type !== 'folder-form' || !formValue.trim()) return
    try {
      if (sheet.mode === 'create') {
        const folder = await notesSource.createNoteFolder(formValue.trim(), sheet.parentId)
        setWorkspace((current) => ({ ...current, folders: [...current.folders, folder] }))
        announce('Folder created.')
      } else {
        await notesSource.renameNoteFolder(sheet.id, formValue.trim())
        setWorkspace((current) => ({ ...current, folders: current.folders.map((folder) => folder.id === sheet.id ? { ...folder, name: formValue.trim(), updated_at: new Date().toISOString() } : folder) }))
        announce('Folder renamed.')
      }
      setSheet(null)
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
    } catch (error) {
      announce(error instanceof Error ? error.message : 'The folder could not be saved.')
    }
  }

  async function submitTagForm() {
    if (!notesSource || !sheet || sheet.type !== 'tag-form' || !formValue.trim()) return
    const normalized = formValue.trim()
    const duplicate = workspace.tags.find((tag) => tag.name.toLocaleLowerCase() === normalized.toLocaleLowerCase() && (sheet.mode === 'create' || tag.id !== sheet.id))
    if (duplicate) {
      announce('That tag already exists.')
      return
    }
    try {
      if (sheet.mode === 'create') {
        const tag = await notesSource.createNoteTag(normalized)
        setWorkspace((current) => ({ ...current, tags: [...current.tags, tag] }))
        announce('Tag created.')
      } else {
        await notesSource.renameNoteTag(sheet.id, normalized)
        setWorkspace((current) => ({ ...current, tags: current.tags.map((tag) => tag.id === sheet.id ? { ...tag, name: normalized, updated_at: new Date().toISOString() } : tag) }))
        announce('Tag renamed.')
      }
      setSheet(null)
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
    } catch (error) {
      announce(error instanceof Error ? error.message : 'The tag could not be saved.')
    }
  }

  async function deleteFolder(folderId: string) {
    if (!notesSource) return
    try {
      await notesSource.deleteNoteFolder(folderId)
      setWorkspace((current) => ({
        ...current,
        folders: current.folders.filter((folder) => folder.id !== folderId).map((folder) => folder.parent_id === folderId ? { ...folder, parent_id: null } : folder),
        notes: current.notes.map((note) => note.folder_id === folderId ? { ...note, folder_id: null } : note),
      }))
      if (view.type === 'folder' && view.id === folderId) setView({ type: 'all' })
      setSheet(null)
      announce('Folder deleted. Its notes are now in All Notes.')
    } catch (error) {
      announce(error instanceof Error ? error.message : 'The folder could not be deleted.')
    }
  }

  async function deleteTag(tagId: string) {
    if (!notesSource) return
    try {
      await notesSource.deleteNoteTag(tagId)
      setWorkspace((current) => ({ ...current, tags: current.tags.filter((tag) => tag.id !== tagId), tagLinks: current.tagLinks.filter((link) => link.tag_id !== tagId) }))
      if (view.type === 'tag' && view.id === tagId) setView({ type: 'all' })
      setSheet(null)
      announce('Tag deleted.')
    } catch (error) {
      announce(error instanceof Error ? error.message : 'The tag could not be deleted.')
    }
  }

  async function changeNoteColor(note: PlainNote, accent: string | null) {
    if (await updateNote(note, { accent })) {
      setSheet(null)
      await Haptics.selectionAsync()
    }
  }

  async function changeFolderAppearance(folder: PlainFolder, patch: { accent?: string | null; sort_position?: number }) {
    if (!notesSource) return
    const previous = { accent: folder.accent, sort_position: folder.sort_position }
    setWorkspace((current) => ({ ...current, folders: current.folders.map((item) => item.id === folder.id ? { ...item, ...patch } : item) }))
    try {
      await notesSource.updateFolderAppearance(folder.id, patch)
      setSheet(null)
      if (patch.accent !== undefined) await Haptics.selectionAsync()
    } catch (error) {
      setWorkspace((current) => ({ ...current, folders: current.folders.map((item) => item.id === folder.id ? { ...item, ...previous } : item) }))
      announce(error instanceof Error ? error.message : 'The folder change could not be saved.')
    }
  }

  async function finishDrop(activeId: string, x: number, y: number) {
    setDragging(null)
    const candidates = [...targetRects.current.values()].filter((rect) => rect.id !== activeId)
    const target = candidates.find((rect) => {
      const currentY = rect.y - (scrollY.current - rect.scrollYAt)
      const currentX = rect.horizontal ? rect.x - (folderScrollX.current - rect.folderScrollXAt) : rect.x
      return x >= currentX && x <= currentX + rect.width && y >= currentY && y <= currentY + rect.height
    })
    if (!target) {
      setDropTarget(null)
      return
    }
    if (target.kind === 'root') {
      const note = workspace.notes.find((item) => item.id === activeId)
      if (note && !note.deleted_at) await moveNote(note, null)
      return
    }
    if (target.kind === 'folder') {
      const note = workspace.notes.find((item) => item.id === activeId)
      const folder = folderMap.get(target.id)
      if (note && folder && !note.deleted_at) {
        setDropTarget(`folder:${folder.id}`)
        await moveNote(note, folder.id)
        setTimeout(() => setDropTarget(null), 300)
      }
      return
    }
    const note = workspace.notes.find((item) => item.id === activeId)
    const destination = visibleNotes.find((item) => item.id === target.id)
    if (!note || !destination || note.deleted_at) return
    if (sort !== 'manual') {
      if (note.pinned !== destination.pinned) await updateNote(note, { pinned: destination.pinned })
      return
    }
    const group = sortNotes(visibleNotes.filter((item) => item.pinned === destination.pinned), 'manual')
    const after = group.findIndex((item) => item.id === note.id) < group.findIndex((item) => item.id === destination.id)
    const position = insertionPosition(group, note.id, destination.id, after)
    if (await updateNote(note, { pinned: destination.pinned, sort_position: position })) await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)
  }

  async function finishFolderDrop(folderId: string, x: number, y: number) {
    setDragging(null)
    const target = [...targetRects.current.values()].find((rect) => {
      if (rect.kind !== 'folder' || rect.id === folderId) return false
      const currentY = rect.y - (scrollY.current - rect.scrollYAt)
      const currentX = rect.x - (folderScrollX.current - rect.folderScrollXAt)
      return x >= currentX && x <= currentX + rect.width && y >= currentY && y <= currentY + rect.height
    })
    if (!target || sort !== 'manual') return
    const folder = folderMap.get(folderId)
    if (!folder || folder.parent_id !== folderMap.get(target.id)?.parent_id) return
    const siblings = visibleFolders.filter((item) => item.parent_id === folder.parent_id)
    const after = siblings.findIndex((item) => item.id === folder.id) < siblings.findIndex((item) => item.id === target.id)
    const position = insertionPosition(siblings, folder.id, target.id, after)
    await changeFolderAppearance(folder, { sort_position: position })
  }

  const onDragStart = useCallback((id: string) => {
    setDragging(id)
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)
  }, [])

  function openNote(noteId: string) {
    router.push({ pathname: '/notes/[id]', params: { id: noteId } } as never)
  }

  const noteName = (note: PlainNote) => note.title.trim() || 'Untitled'
  const selectedNote = sheet?.type === 'note-actions' || sheet?.type === 'move-note' || sheet?.type === 'note-color' || sheet?.type === 'confirm' && sheet.item === 'note'
    ? workspace.notes.find((note) => note.id === sheet.id)
    : undefined
  const selectedFolder = sheet?.type === 'folder-actions' || sheet?.type === 'folder-color' || sheet?.type === 'confirm' && sheet.item === 'folder'
    ? workspace.folders.find((folder) => folder.id === sheet.id)
    : undefined
  const selectedTag = sheet?.type === 'tag-actions' || sheet?.type === 'confirm' && sheet.item === 'tag'
    ? workspace.tags.find((tag) => tag.id === sheet.id)
    : undefined
  const columns = layout === 'grid' && width >= 460 ? 2 : 1
  const sectionTitle = viewLabel(view, currentFolder, currentTag)

  return (
    <View style={[styles.screen, { backgroundColor: colors.background }]} collapsable={false}>
      <Stack.Screen options={{
        title: 'Notes',
        headerLargeTitleEnabled: true,
        ...(Platform.OS === 'android' ? { headerLeft: () => <AndroidSearchHeaderButton />, headerRight: () => <AndroidMoreHeaderButton /> } : {}),
      }} />
      <NativeTabToolbar />
      {notice ? (
        <View accessibilityLiveRegion="polite" style={[styles.notice, { backgroundColor: colors.surfaceElevated, borderColor: colors.separator }]}>
          <AppText variant="footnote">{notice}</AppText>
        </View>
      ) : null}
      {status === 'loading' ? (
        <View style={styles.state}>
          <ActivityIndicator color={colors.accent} />
          <AppText tone="secondary">Loading your notes…</AppText>
        </View>
      ) : status === 'error' ? (
        <EmptyState
          title="Couldn’t load Notes"
          description="Check your connection and try again. Your encrypted data stays in the vault."
          icon={{ ios: 'exclamationmark.arrow.trianglehead.2.clockwise.rotate.90', android: 'sync_problem', web: 'sync_problem' }}
          action={<AppButton title="Try again" onPress={() => void loadWorkspace()} />}
        />
      ) : (
        <FlatList<PlainNote>
          key={`${layout}-${columns}`}
          data={regularNotes}
          numColumns={columns}
          columnWrapperStyle={columns > 1 ? styles.gridRow : undefined}
          style={styles.list}
          contentContainerStyle={styles.listContent}
          contentInsetAdjustmentBehavior="automatic"
          keyboardShouldPersistTaps="always"
          keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void loadWorkspace(true)} tintColor={colors.accent} />}
          onScroll={(event) => { scrollY.current = event.nativeEvent.contentOffset.y }}
          scrollEventThrottle={16}
          keyExtractor={(note) => note.id}
          ListHeaderComponent={(
            <View style={styles.workspaceHeader}>
              <View style={styles.titleRow}>
                <View style={styles.titleCopy}>
                  <AppText variant="heading" weight="600" accessibilityRole="header">{sectionTitle}</AppText>
                  {view.type === 'folder' && currentFolder ? <AppText tone="secondary">{folderCounts.get(currentFolder.id) ?? 0} {(folderCounts.get(currentFolder.id) ?? 0) === 1 ? 'note' : 'notes'}</AppText> : null}
                </View>
                <View style={styles.headerActions}>
                  <Pressable accessibilityRole="button" accessibilityLabel="Create folder" onPress={() => openFolderForm('create', undefined, currentFolder?.id ?? null)} style={[styles.headerIconButton, { backgroundColor: colors.surface, borderColor: colors.separator }]}>
                    <AppIcon name={{ ios: 'folder.badge.plus', android: 'create_new_folder', web: 'create_new_folder' }} color={colors.accent} size={20} />
                  </Pressable>
                  <AppButton title="New note" icon="plus" onPress={() => void createNote()} />
                </View>
              </View>

              <View style={[styles.searchBox, { backgroundColor: colors.surface, borderColor: colors.separator }]}>
                <AppIcon name={{ ios: 'magnifyingglass', android: 'search', web: 'search' }} size={18} color={colors.secondary} />
                <TextInput
                  accessibilityLabel="Search notes and folders"
                  placeholder="Search notes and folders"
                  placeholderTextColor={colors.muted}
                  value={search}
                  onChangeText={setSearch}
                  returnKeyType="search"
                  autoCapitalize="none"
                  style={[styles.searchInput, { color: colors.text }]}
                />
                {search ? <Pressable accessibilityRole="button" accessibilityLabel="Clear search" onPress={() => setSearch('')}><AppIcon name={{ ios: 'xmark.circle.fill', android: 'cancel', web: 'cancel' }} size={17} color={colors.muted} /></Pressable> : null}
              </View>

              <View style={styles.controlRow}>
                <Pressable accessibilityRole="button" accessibilityLabel={`Sort notes, ${sortOptions.find((option) => option.value === sort)?.label}`} onPress={() => setSheet({ type: 'sort' })} style={[styles.controlButton, { backgroundColor: colors.surface, borderColor: colors.separator }]}>
                  <AppIcon name={{ ios: 'arrow.up.arrow.down', android: 'sort', web: 'sort' }} size={17} color={colors.secondary} />
                  <AppText variant="footnote">{sortOptions.find((option) => option.value === sort)?.label}</AppText>
                </Pressable>
                <View style={[styles.segment, { backgroundColor: colors.surface, borderColor: colors.separator }]}>
                  <Pressable accessibilityRole="button" accessibilityLabel="Grid view" accessibilityState={{ selected: layout === 'grid' }} onPress={() => { setLayout('grid'); void Haptics.selectionAsync() }} style={[styles.segmentButton, layout === 'grid' && { backgroundColor: colors.surfaceElevated }]}>
                    <AppIcon name={{ ios: 'square.grid.2x2', android: 'grid_view', web: 'grid_view' }} size={17} color={layout === 'grid' ? colors.accent : colors.secondary} />
                  </Pressable>
                  <Pressable accessibilityRole="button" accessibilityLabel="List view" accessibilityState={{ selected: layout === 'list' }} onPress={() => { setLayout('list'); void Haptics.selectionAsync() }} style={[styles.segmentButton, layout === 'list' && { backgroundColor: colors.surfaceElevated }]}>
                    <AppIcon name={{ ios: 'list.bullet', android: 'view_list', web: 'view_list' }} size={17} color={layout === 'list' ? colors.accent : colors.secondary} />
                  </Pressable>
                </View>
                <Pressable accessibilityRole="button" accessibilityLabel="Notes views and tags" onPress={() => setSheet({ type: 'view' })} style={[styles.moreButton, { backgroundColor: colors.surface, borderColor: colors.separator }]}>
                  <AppIcon name={{ ios: 'ellipsis', android: 'more_horiz', web: 'more_horiz' }} size={20} color={colors.secondary} />
                </Pressable>
              </View>

              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.viewChips}>
                <ViewChip title="All Notes" selected={view.type === 'all'} onPress={() => setView({ type: 'all' })} />
                <MeasuredTarget id="unfiled" kind="root" scrollY={scrollY} folderScrollX={folderScrollX} onMeasure={measureTarget} onRemove={removeTarget}>
                  <ViewChip title="Unfiled" selected={view.type === 'unfiled'} onPress={() => setView({ type: 'unfiled' })} />
                </MeasuredTarget>
                <ViewChip title="Recently Deleted" selected={view.type === 'deleted'} icon={{ ios: 'trash', android: 'delete_outline', web: 'delete_outline' }} onPress={() => setView({ type: 'deleted' })} />
                {workspace.tags.map((tag) => <ViewChip key={tag.id} title={tag.name} selected={view.type === 'tag' && view.id === tag.id} icon={{ ios: 'number', android: 'tag', web: 'tag' }} onPress={() => setView({ type: 'tag', id: tag.id })} onLongPress={() => setSheet({ type: 'tag-actions', id: tag.id })} />)}
              </ScrollView>

              {currentFolder ? (
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.breadcrumbs}>
                  <Pressable accessibilityRole="button" onPress={() => setView({ type: 'all' })}><AppText tone="accent">All notes</AppText></Pressable>
                  {trail.map((folder, index) => (
                    <View key={folder.id} style={styles.crumb}>
                      <AppIcon name={{ ios: 'chevron.right', android: 'chevron_right', web: 'chevron_right' }} size={14} color={colors.muted} />
                      <Pressable accessibilityRole="button" onPress={() => setView({ type: 'folder', id: folder.id })}>
                        <AppText tone={index === trail.length - 1 ? 'primary' : 'accent'} weight={index === trail.length - 1 ? '600' : '400'}>{folder.name}</AppText>
                      </Pressable>
                    </View>
                  ))}
                </ScrollView>
              ) : null}

              {view.type !== 'deleted' && view.type !== 'tag' && view.type !== 'unfiled' ? (
                <View style={styles.folderSection}>
                  <View style={styles.sectionTitleRow}>
                    <SectionHeader title={currentFolder ? 'Subfolders' : 'Folders'} count={visibleFolders.length} />
                    {sort === 'manual' ? <AppText variant="caption" tone="muted">Drag to reorder</AppText> : null}
                  </View>
                  {visibleFolders.length ? (
                    <FlatList<PlainFolder>
                      horizontal
                      data={visibleFolders}
                      showsHorizontalScrollIndicator={false}
                      contentContainerStyle={styles.folderList}
                      keyExtractor={(folder) => folder.id}
                      onScroll={(event) => { folderScrollX.current = event.nativeEvent.contentOffset.x }}
                      scrollEventThrottle={16}
                      renderItem={({ item: folder }) => (
                        <MeasuredTarget
                          id={folder.id}
                          kind="folder"
                          horizontal
                          scrollY={scrollY}
                          folderScrollX={folderScrollX}
                          onMeasure={measureTarget}
                          onRemove={removeTarget}
                        >
                          <FolderTile
                            folder={folder}
                            count={folderCounts.get(folder.id) ?? 0}
                            onOpen={() => { setView({ type: 'folder', id: folder.id }); void Haptics.selectionAsync() }}
                            onLongPress={() => { setSheet({ type: 'folder-actions', id: folder.id }); void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light) }}
                            onDragStart={() => onDragStart(folder.id)}
                            onDrop={(x, y) => void finishFolderDrop(folder.id, x, y)}
                            draggable={sort === 'manual'}
                          />
                        </MeasuredTarget>
                      )}
                    />
                  ) : (
                    <Pressable onPress={() => openFolderForm('create', undefined, currentFolder?.id ?? null)} style={[styles.emptyFolder, { borderColor: colors.separator, backgroundColor: colors.surface }]}>
                      <AppIcon name={{ ios: 'folder.badge.plus', android: 'create_new_folder', web: 'create_new_folder' }} size={21} color={colors.accent} />
                      <AppText tone="secondary">{search ? 'No matching folders' : currentFolder ? 'Add a subfolder' : 'Create your first folder'}</AppText>
                    </Pressable>
                  )}
                </View>
              ) : null}

              {pinnedNotes.length ? (
                <View style={styles.pinnedSection}>
                  <SectionHeader title="Pinned" count={pinnedNotes.length} icon={{ ios: 'pin.fill', android: 'push_pin', web: 'push_pin' }} />
                  <FlatList<PlainNote>
                    horizontal
                    data={pinnedNotes}
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={styles.pinnedList}
                    keyExtractor={(note) => note.id}
                    renderItem={({ item: note }) => (
                      <MeasuredTarget id={note.id} kind="note" scrollY={scrollY} folderScrollX={folderScrollX} onMeasure={measureTarget} onRemove={removeTarget} style={styles.pinnedCell}>
                        <NotePaperCard
                          note={note}
                          folderName={folderMap.get(note.folder_id ?? '')?.name}
                          onOpen={() => openNote(note.id)}
                          onLongPress={() => { setSheet({ type: 'note-actions', id: note.id }); void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light) }}
                          onPin={() => void pinNote(note)}
                          onDragStart={() => onDragStart(note.id)}
                          onDrop={(x, y) => void finishDrop(note.id, x, y)}
                          dragging={dragging === note.id}
                          draggable={!note.deleted_at}
                          layout={layout}
                        />
                      </MeasuredTarget>
                    )}
                  />
                </View>
              ) : null}
              <View style={styles.notesHeading}>
                <SectionHeader title={view.type === 'all' ? 'Notes' : sectionTitle} count={regularNotes.length} />
                {sort === 'manual' ? <AppText variant="caption" tone="muted">Drag to organize</AppText> : null}
              </View>
            </View>
          )}
          ListEmptyComponent={(
            <EmptyState
              title={search ? 'No matching notes' : view.type === 'deleted' ? 'Nothing deleted' : currentFolder ? 'This folder is empty' : 'Your notes live here'}
              description={search ? 'Try a different search.' : view.type === 'deleted' ? 'Deleted notes will stay here until you restore or permanently remove them.' : 'Create a note to get started.'}
              icon={{ ios: view.type === 'deleted' ? 'trash' : 'note.text', android: view.type === 'deleted' ? 'delete_outline' : 'note_alt', web: view.type === 'deleted' ? 'delete_outline' : 'note_alt' }}
              action={!search && view.type !== 'deleted' ? <AppButton title="Create a note" icon="plus" onPress={() => void createNote()} /> : undefined}
            />
          )}
          renderItem={({ item: note }) => (
            <MeasuredTarget id={note.id} kind="note" scrollY={scrollY} folderScrollX={folderScrollX} onMeasure={measureTarget} onRemove={removeTarget} style={columns > 1 ? styles.gridCell : undefined}>
              <NotePaperCard
                note={note}
                folderName={folderMap.get(note.folder_id ?? '')?.name}
                onOpen={() => openNote(note.id)}
                onLongPress={() => { setSheet({ type: 'note-actions', id: note.id }); void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light) }}
                onPin={() => void pinNote(note)}
                onDragStart={() => onDragStart(note.id)}
                onDrop={(x, y) => void finishDrop(note.id, x, y)}
                dragging={dragging === note.id}
                dropTarget={dropTarget === `note:${note.id}`}
                draggable={!note.deleted_at}
                layout={layout}
              />
            </MeasuredTarget>
          )}
        />
      )}

      <NativeSheet visible={sheet !== null} onDismiss={() => setSheet(null)} snapPoints={sheet?.type === 'folder-form' || sheet?.type === 'tag-form' ? ['half'] : ['half', 'full']}>
        {sheet?.type === 'note-actions' && selectedNote ? (
          <>
            <SheetHeading title={noteName(selectedNote)} subtitle={selectedNote.deleted_at ? 'Recently Deleted' : 'Note actions'} />
            {selectedNote.deleted_at ? (
              <>
                <SheetAction title="Restore note" icon={{ ios: 'arrow.uturn.backward', android: 'restore_from_trash', web: 'restore_from_trash' }} onPress={() => void restoreNote(selectedNote.id)} />
                <SheetAction title="Delete permanently" icon={{ ios: 'trash.fill', android: 'delete_forever', web: 'delete_forever' }} destructive onPress={() => setSheet({ type: 'confirm', item: 'note', id: selectedNote.id })} />
              </>
            ) : (
              <>
                <SheetAction title={selectedNote.pinned ? 'Unpin note' : 'Pin note'} icon={{ ios: 'pin.fill', android: 'push_pin', web: 'push_pin' }} selected={selectedNote.pinned} onPress={() => void pinNote(selectedNote)} />
                <SheetAction title="Duplicate note" icon={{ ios: 'doc.on.doc', android: 'content_copy', web: 'content_copy' }} onPress={() => void duplicateNote(selectedNote)} />
                <SheetAction title="Move to folder" icon={{ ios: 'folder', android: 'folder_open', web: 'folder_open' }} onPress={() => setSheet({ type: 'move-note', id: selectedNote.id })} />
                <SheetAction title="Paper color" icon={{ ios: 'paintpalette', android: 'palette', web: 'palette' }} onPress={() => setSheet({ type: 'note-color', id: selectedNote.id })} />
                <SheetAction title="Move to Recently Deleted" icon={{ ios: 'trash', android: 'delete_outline', web: 'delete_outline' }} destructive onPress={() => setSheet({ type: 'confirm', item: 'note', id: selectedNote.id })} />
              </>
            )}
          </>
        ) : null}

        {sheet?.type === 'folder-actions' && selectedFolder ? (
          <>
            <SheetHeading title={selectedFolder.name} subtitle="Folder actions" />
            <SheetAction title="Open folder" icon={{ ios: 'folder', android: 'folder_open', web: 'folder_open' }} onPress={() => { setView({ type: 'folder', id: selectedFolder.id }); setSheet(null) }} />
            <SheetAction title="New subfolder" icon={{ ios: 'folder.badge.plus', android: 'create_new_folder', web: 'create_new_folder' }} onPress={() => openFolderForm('create', selectedFolder, selectedFolder.id)} />
            <SheetAction title="Rename folder" icon={{ ios: 'pencil', android: 'edit', web: 'edit' }} onPress={() => openFolderForm('rename', selectedFolder)} />
            <SheetAction title="Folder color" icon={{ ios: 'paintpalette', android: 'palette', web: 'palette' }} onPress={() => setSheet({ type: 'folder-color', id: selectedFolder.id })} />
            <SheetAction title="Delete folder" icon={{ ios: 'trash', android: 'delete_outline', web: 'delete_outline' }} destructive onPress={() => setSheet({ type: 'confirm', item: 'folder', id: selectedFolder.id })} />
          </>
        ) : null}

        {sheet?.type === 'tag-actions' && selectedTag ? (
          <>
            <SheetHeading title={`# ${selectedTag.name}`} subtitle="Tag actions" />
            <SheetAction title="Show notes with this tag" icon={{ ios: 'number', android: 'tag', web: 'tag' }} onPress={() => { setView({ type: 'tag', id: selectedTag.id }); setSheet(null) }} />
            <SheetAction title="Rename tag" icon={{ ios: 'pencil', android: 'edit', web: 'edit' }} onPress={() => openTagForm('rename', selectedTag)} />
            <SheetAction title="Delete tag" icon={{ ios: 'trash', android: 'delete_outline', web: 'delete_outline' }} destructive onPress={() => setSheet({ type: 'confirm', item: 'tag', id: selectedTag.id })} />
          </>
        ) : null}

        {sheet?.type === 'sort' ? (
          <>
            <SheetHeading title="Sort notes" subtitle="Manual order enables drag and drop." />
            {sortOptions.map((option) => <SheetAction key={option.value} title={option.label} selected={sort === option.value} onPress={() => { setSort(option.value); setSheet(null); void Haptics.selectionAsync() }} />)}
          </>
        ) : null}

        {sheet?.type === 'view' ? (
          <>
            <SheetHeading title="Notes views" subtitle="Browse notes by folder, tag, or state." />
            <SheetAction title="All Notes" icon={{ ios: 'note.text', android: 'note_alt', web: 'note_alt' }} selected={view.type === 'all'} onPress={() => { setView({ type: 'all' }); setSheet(null) }} />
            <SheetAction title="Unfiled" icon={{ ios: 'tray', android: 'move_to_inbox', web: 'move_to_inbox' }} selected={view.type === 'unfiled'} onPress={() => { setView({ type: 'unfiled' }); setSheet(null) }} />
            <SheetAction title="Recently Deleted" icon={{ ios: 'trash', android: 'delete_outline', web: 'delete_outline' }} selected={view.type === 'deleted'} onPress={() => { setView({ type: 'deleted' }); setSheet(null) }} />
            <SheetAction title="New tag" icon={{ ios: 'number', android: 'add', web: 'add' }} onPress={() => openTagForm('create')} />
            {workspace.tags.map((tag) => <SheetAction key={tag.id} title={`# ${tag.name}`} icon={{ ios: 'number', android: 'tag', web: 'tag' }} selected={view.type === 'tag' && view.id === tag.id} onPress={() => { setView({ type: 'tag', id: tag.id }); setSheet(null) }} />)}
          </>
        ) : null}

        {sheet?.type === 'move-note' && selectedNote ? (
          <>
            <SheetHeading title="Move note" subtitle={`Choose a folder for “${noteName(selectedNote)}”.`} />
            <SheetAction title="All Notes (no folder)" icon={{ ios: 'tray', android: 'move_to_inbox', web: 'move_to_inbox' }} selected={!selectedNote.folder_id} onPress={() => void moveNote(selectedNote, null)} />
            {flattenFolders(workspace.folders).map(({ folder, depth }) => <SheetAction key={folder.id} title={`${'　'.repeat(depth)}${folder.name}`} icon={{ ios: 'folder', android: 'folder', web: 'folder' }} selected={selectedNote.folder_id === folder.id} onPress={() => void moveNote(selectedNote, folder.id)} />)}
          </>
        ) : null}

        {(sheet?.type === 'note-color' || sheet?.type === 'folder-color') ? (
          <>
            <SheetHeading title="Choose a material" subtitle="The paper color syncs across your devices." />
            <ColorOption selected={!((sheet.type === 'note-color' ? selectedNote?.accent : selectedFolder?.accent) ?? null)} onPress={() => sheet.type === 'note-color' ? selectedNote && void changeNoteColor(selectedNote, null) : selectedFolder && void changeFolderAppearance(selectedFolder, { accent: null })} />
            {NOTE_ACCENTS.map((accent) => <ColorOption key={accent} accent={accent} selected={(sheet.type === 'note-color' ? selectedNote?.accent : selectedFolder?.accent) === accent} onPress={() => sheet.type === 'note-color' ? selectedNote && void changeNoteColor(selectedNote, accent) : selectedFolder && void changeFolderAppearance(selectedFolder, { accent })} />)}
          </>
        ) : null}

        {sheet?.type === 'folder-form' || sheet?.type === 'tag-form' ? (
          <>
            <SheetHeading title={sheet.mode === 'create' ? sheet.type === 'folder-form' ? 'New folder' : 'New tag' : sheet.type === 'folder-form' ? 'Rename folder' : 'Rename tag'} />
            <TextInput
              autoFocus
              accessibilityLabel={sheet.type === 'folder-form' ? 'Folder name' : 'Tag name'}
              placeholder={sheet.type === 'folder-form' ? 'Folder name' : 'Tag name'}
              placeholderTextColor={colors.muted}
              value={formValue}
              onChangeText={setFormValue}
              maxLength={80}
              returnKeyType="done"
              onSubmitEditing={() => void (sheet.type === 'folder-form' ? submitFolderForm() : submitTagForm())}
              style={[styles.formInput, { backgroundColor: colors.surface, color: colors.text, borderColor: colors.separator }]}
            />
            <View style={styles.formActions}>
              <AppButton variant="secondary" title="Cancel" onPress={() => setSheet(null)} />
              <AppButton title={sheet.mode === 'create' ? 'Create' : 'Save'} disabled={!formValue.trim()} onPress={() => void (sheet.type === 'folder-form' ? submitFolderForm() : submitTagForm())} />
            </View>
          </>
        ) : null}

        {sheet?.type === 'confirm' ? (
          <>
            <SheetHeading
              title={sheet.item === 'folder' ? 'Delete this folder?' : sheet.item === 'tag' ? 'Delete this tag?' : selectedNote?.deleted_at ? 'Delete note forever?' : 'Move note to Recently Deleted?'}
              subtitle={sheet.item === 'folder' ? 'Notes move to All Notes and subfolders become top-level folders.' : sheet.item === 'tag' ? 'This removes the tag from every note. Notes stay in place.' : selectedNote?.deleted_at ? 'This removes the encrypted note permanently and cannot be undone.' : 'You can restore this note from Recently Deleted.'}
            />
            <View style={styles.formActions}>
              <AppButton variant="secondary" title="Cancel" onPress={() => setSheet(null)} />
              <AppButton variant="destructive" title={sheet.item === 'note' && !selectedNote?.deleted_at ? 'Move to Recently Deleted' : 'Delete'} onPress={() => {
                if (sheet.item === 'folder') void deleteFolder(sheet.id)
                else if (sheet.item === 'tag') void deleteTag(sheet.id)
                else if (selectedNote?.deleted_at) void permanentlyDeleteNote(sheet.id)
                else void trashNote(sheet.id)
              }} />
            </View>
          </>
        ) : null}
      </NativeSheet>
    </View>
  )
}

function ViewChip({
  title,
  selected,
  icon,
  onPress,
  onLongPress,
}: {
  title: string
  selected: boolean
  icon?: ComponentProps<typeof AppIcon>['name']
  onPress: () => void
  onLongPress?: () => void
}) {
  const colors = useHomeTheme()
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      onPress={onPress}
      onLongPress={onLongPress}
      delayLongPress={330}
      style={[styles.viewChip, { backgroundColor: selected ? colors.accentSubtle : colors.surface, borderColor: selected ? colors.accent : colors.separator }]}
    >
      {icon ? <AppIcon name={icon} size={14} color={selected ? colors.accent : colors.secondary} /> : null}
      <AppText variant="caption" tone={selected ? 'accent' : 'secondary'} weight={selected ? '600' : '500'}>{title}</AppText>
    </Pressable>
  )
}

function ColorOption({ accent, selected, onPress }: { accent?: string; selected: boolean; onPress: () => void }) {
  const colors = useHomeTheme()
  const swatches: Record<string, string> = { sage: '#789777', clay: '#BE846B', slate: '#758B9E', lilac: '#9684AB', sand: '#AE9863' }
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={accent ? `${accent} paper` : 'Default paper'} accessibilityState={{ selected }} onPress={onPress} style={styles.colorOption}>
      <View style={[styles.colorSwatch, { backgroundColor: accent ? swatches[accent] : colors.surface, borderColor: colors.separator }, selected && { borderColor: colors.accent, borderWidth: 2 }]} />
      <AppText style={styles.colorLabel} variant="footnote" tone="primary">{accent ? accent[0].toUpperCase() + accent.slice(1) : 'Default'}</AppText>
      {selected ? <AppIcon name={{ ios: 'checkmark', android: 'check', web: 'check' }} size={18} color={colors.accent} /> : null}
    </Pressable>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  list: { flex: 1 },
  listContent: { paddingHorizontal: spacing.md, paddingBottom: spacing.xxxl, flexGrow: 1 },
  workspaceHeader: { paddingTop: spacing.sm, gap: spacing.lg },
  titleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.md },
  titleCopy: { flex: 1, minWidth: 0, gap: spacing.xxs },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  headerIconButton: { width: 44, height: 44, borderWidth: StyleSheet.hairlineWidth, borderRadius: radii.md, borderCurve: 'continuous', alignItems: 'center', justifyContent: 'center' },
  searchBox: { minHeight: 48, borderWidth: StyleSheet.hairlineWidth, borderRadius: radii.md, borderCurve: 'continuous', paddingHorizontal: spacing.md, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  searchInput: { flex: 1, minWidth: 0, fontSize: 16, paddingVertical: spacing.sm },
  controlRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  controlButton: { minHeight: 42, flex: 1, borderWidth: StyleSheet.hairlineWidth, borderRadius: radii.md, borderCurve: 'continuous', paddingHorizontal: spacing.sm, flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  segment: { flexDirection: 'row', borderWidth: StyleSheet.hairlineWidth, borderRadius: radii.md, borderCurve: 'continuous', padding: 2, gap: 2 },
  segmentButton: { width: 37, height: 36, borderRadius: 9, borderCurve: 'continuous', alignItems: 'center', justifyContent: 'center' },
  moreButton: { width: 42, height: 42, borderWidth: StyleSheet.hairlineWidth, borderRadius: radii.md, borderCurve: 'continuous', alignItems: 'center', justifyContent: 'center' },
  viewChips: { gap: spacing.sm, paddingRight: spacing.md },
  viewChip: { minHeight: 36, borderWidth: StyleSheet.hairlineWidth, borderRadius: radii.pill, borderCurve: 'continuous', paddingHorizontal: spacing.md, flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  breadcrumbs: { alignItems: 'center', gap: spacing.xs, paddingVertical: spacing.xs },
  crumb: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  folderSection: { gap: spacing.sm },
  sectionTitleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  folderList: { gap: spacing.xs, paddingVertical: spacing.xs },
  emptyFolder: { minHeight: 62, borderWidth: StyleSheet.hairlineWidth, borderStyle: 'dashed', borderRadius: radii.md, borderCurve: 'continuous', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.sm },
  pinnedSection: { gap: spacing.sm },
  pinnedList: { paddingVertical: spacing.xs, paddingRight: spacing.sm },
  pinnedCell: { width: 270 },
  notesHeading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm, marginTop: spacing.xs },
  gridRow: { gap: spacing.xs },
  gridCell: { flex: 1, minWidth: 0 },
  state: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.md },
  notice: { position: 'absolute', zIndex: 10, bottom: spacing.lg, left: spacing.lg, right: spacing.lg, borderWidth: StyleSheet.hairlineWidth, borderRadius: radii.md, borderCurve: 'continuous', padding: spacing.md, boxShadow: '0px 5px 16px rgba(0,0,0,0.14)' },
  sheetHeading: { gap: spacing.xxs, paddingBottom: spacing.xs },
  sheetAction: { minHeight: 52, paddingHorizontal: spacing.xs, flexDirection: 'row', alignItems: 'center', gap: spacing.md, borderRadius: radii.md, borderCurve: 'continuous' },
  sheetPressed: { backgroundColor: '#80808018' },
  sheetDisabled: { opacity: 0.5 },
  sheetActionText: { flex: 1, minWidth: 0 },
  formInput: { minHeight: 48, borderWidth: StyleSheet.hairlineWidth, borderRadius: radii.md, borderCurve: 'continuous', paddingHorizontal: spacing.md, fontSize: 16 },
  formActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: spacing.sm, paddingTop: spacing.sm },
  colorOption: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingHorizontal: spacing.xs },
  colorSwatch: { width: 28, height: 28, borderRadius: radii.pill, borderWidth: 1, borderCurve: 'continuous' },
  colorLabel: { flex: 1, textTransform: 'capitalize' },
})

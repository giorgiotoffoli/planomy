'use client'

import {
  useCallback,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type CSSProperties,
} from 'react'
import {
  FileText,
  Folder,
  MoreHorizontal,
  Pin,
  RotateCcw,
  Trash2,
  X,
  Maximize2,
  Minimize2,
} from 'lucide-react'
import { toast } from 'sonner'
import { useE2EE } from '@/components/e2ee/e2ee-provider'
import { createBlankNote } from './note-creation'
import { decryptString, encryptString } from '@/lib/crypto/e2ee'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import {
  addNoteTag,
  createNote,
  createNoteFolder,
  createNoteTag,
  deleteNoteFolder,
  deleteNoteTag,
  getNotesWorkspace,
  permanentlyDeleteNote,
  removeNoteTag,
  renameNoteFolder,
  renameNoteTag,
  restoreNote,
  softDeleteNote,
  updateNote,
  updateFolderAppearance,
} from './actions'
import type { NoteTagLink } from './actions'
import {
  parseNoteDocument,
  encodeNoteValue,
  decodeNoteValue,
  flattenFolders,
  type NoteSort,
  type PlainFolder,
  type PlainNote,
  type PlainTag,
} from './notes-utils'
import { NoteEditor } from './note-editor'
import { AccentOptions, NotesBoard, type NotesView, type Placement } from './notes-board'

type SaveState = 'idle' | 'saving' | 'saved' | 'error'

type PendingDraft = {
  version: number
  title: string
  content: PlainNote['content']
  updatedAt: number
}

type EncryptedRecoveryDraft = {
  version: number
  updatedAt: number
  titleCiphertext: string
  contentCiphertext: string
}

type NoteCollection = {
  notes: PlainNote[]
  folders: PlainFolder[]
  tags: PlainTag[]
  tagLinks: NoteTagLink[]
}

type FolderDialogState =
  | { mode: 'create'; parentId: string | null }
  | { mode: 'rename'; folderId: string }
  | null

type TagDialogState = { mode: 'create' } | { mode: 'rename'; tagId: string } | null
type ConfirmState = { kind: 'folder' | 'tag' | 'permanent-note'; id: string } | null

const RECOVERY_KEY_PREFIX = 'planomy:notes:recovery:v1:'

function recoveryKey(noteId: string) {
  return `${RECOVERY_KEY_PREFIX}${noteId}`
}

function readRecoveryDraft(noteId: string): EncryptedRecoveryDraft | null {
  try {
    const stored = sessionStorage.getItem(recoveryKey(noteId))
    if (!stored) return null
    const value = JSON.parse(stored) as Partial<EncryptedRecoveryDraft>
    if (
      typeof value.version !== 'number' ||
      typeof value.updatedAt !== 'number' ||
      typeof value.titleCiphertext !== 'string' ||
      typeof value.contentCiphertext !== 'string'
    ) {
      return null
    }
    return value as EncryptedRecoveryDraft
  } catch {
    return null
  }
}

function writeRecoveryDraft(noteId: string, draft: EncryptedRecoveryDraft) {
  try {
    sessionStorage.setItem(recoveryKey(noteId), JSON.stringify(draft))
  } catch {
    // The remote save still runs if browser storage is unavailable.
  }
}

function clearRecoveryDraft(noteId: string, savedVersion: number) {
  const stored = readRecoveryDraft(noteId)
  if (!stored || stored.version > savedVersion) return
  try {
    sessionStorage.removeItem(recoveryKey(noteId))
  } catch {
    // A stale encrypted recovery draft is harmless and will be checked on load.
  }
}

function updateCollectionNote(
  collection: NoteCollection,
  noteId: string,
  patch: Partial<PlainNote>,
): NoteCollection {
  return {
    ...collection,
    notes: collection.notes.map((note) =>
      note.id === noteId ? { ...note, ...patch } : note,
    ),
  }
}

function NoteActionsMenu({
  note,
  onPin,
  onDuplicate,
  onMove,
  onDelete,
  onRestore,
  onPermanentDelete,
  onColor,
}: {
  note: PlainNote
  onPin: (note: PlainNote) => void
  onDuplicate: (note: PlainNote) => void
  onMove: (note: PlainNote) => void
  onDelete: (note: PlainNote) => void
  onRestore: (note: PlainNote) => void
  onPermanentDelete: (note: PlainNote) => void
  onColor: (color: string | null) => void
}) {
  const deleted = Boolean(note.deleted_at)
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={`Actions for ${note.title.trim() || 'Untitled'}`}
          className="size-7 bg-background/80 text-text-secondary shadow-none"
        >
          <MoreHorizontal />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-48">
        {deleted ? (
          <>
            <DropdownMenuItem onSelect={() => onRestore(note)}>
              <RotateCcw /> Restore note
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onSelect={() => onPermanentDelete(note)}>
              <Trash2 /> Delete permanently
            </DropdownMenuItem>
          </>
        ) : (
          <>
            <DropdownMenuItem onSelect={() => onPin(note)}>
              <Pin /> {note.pinned ? 'Unpin note' : 'Pin note'}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => onDuplicate(note)}>
              <FileText /> Duplicate note
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => onMove(note)}>
              <Folder /> Move to folder
            </DropdownMenuItem>
            <AccentOptions value={note.accent} onChange={onColor} />
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onSelect={() => onDelete(note)}>
              <Trash2 /> Move to Recently Deleted
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export default function NotesWorkspace({ initialNoteId, focusTitle = false }: {
  initialNoteId?: string
  focusTitle?: boolean
}) {
  const { masterKey } = useE2EE()
  const [collection, setCollection] = useState<NoteCollection>({ notes: [], folders: [], tags: [], tagLinks: [] })
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(false)
  const [view, setView] = useState<NotesView>({ type: 'all' })
  const [selectedNoteId, setSelectedNoteId] = useState<string | null>(null)
  const [focusNoteId, setFocusNoteId] = useState<string | null>(null)
  const [fullscreen, setFullscreen] = useState(false)
  const [layout, setLayout] = useState<'grid' | 'list'>('grid')
  const returnFocus = useRef<HTMLElement | null>(null)
  const desk = useRef<HTMLDivElement>(null)
  const returnScroll = useRef(0)
  const [editorOrigin, setEditorOrigin] = useState<CSSProperties>()
  const noteMutations = useRef(new Set<string>())
  const folderMutations = useRef(new Set<string>())
  const [search, setSearch] = useState('')
  const [sort, setSort] = useState<NoteSort>('modified')
  const [saveStates, setSaveStates] = useState<Record<string, SaveState>>({})
  const [folderDialog, setFolderDialog] = useState<FolderDialogState>(null)
  const [folderInput, setFolderInput] = useState('')
  const [tagDialog, setTagDialog] = useState<TagDialogState>(null)
  const [tagInput, setTagInput] = useState('')
  const [moveNoteId, setMoveNoteId] = useState<string | null>(null)
  const [moveFolderId, setMoveFolderId] = useState('')
  const [confirmState, setConfirmState] = useState<ConfirmState>(null)
  const notesRef = useRef<PlainNote[]>([])
  const openedNoteLink = useRef<string | null>(null)
  const pendingDraftsRef = useRef(new Map<string, PendingDraft>())
  const networkTimersRef = useRef(new Map<string, number>())
  const recoveryTimersRef = useRef(new Map<string, number>())
  const inFlightRef = useRef(new Map<string, Promise<boolean>>())
  const draftVersionRef = useRef(0)
  const flushSaveRef = useRef<(noteId: string) => Promise<boolean>>(async () => true)

  const setNoteSaveState = useCallback((noteId: string, state: SaveState) => {
    setSaveStates((current) => ({ ...current, [noteId]: state }))
  }, [])

  const flushSave = useCallback(async (noteId: string): Promise<boolean> => {
    if (!masterKey) return false
    const existing = inFlightRef.current.get(noteId)
    if (existing) {
      const existingResult = await existing
      if (!existingResult) return false
    }

    if (!pendingDraftsRef.current.has(noteId)) return true

    const saveTask = (async () => {
      while (true) {
        const draft = pendingDraftsRef.current.get(noteId)
        if (!draft) return true
        try {
          const [titleCiphertext, contentCiphertext] = await Promise.all([
            encryptString(encodeNoteValue(draft.title), masterKey),
            encryptString(encodeNoteValue(JSON.stringify(draft.content)), masterKey),
          ])
          const updatedAt = await updateNote(noteId, { titleCiphertext, contentCiphertext })

          if (pendingDraftsRef.current.get(noteId)?.version === draft.version) {
            pendingDraftsRef.current.delete(noteId)
            clearRecoveryDraft(noteId, draft.version)
            notesRef.current = notesRef.current.map((note) =>
              note.id === noteId ? { ...note, updated_at: updatedAt } : note,
            )
            setCollection((current) => updateCollectionNote(current, noteId, { updated_at: updatedAt }))
            setNoteSaveState(noteId, 'saved')
            return true
          }
        } catch {
          setNoteSaveState(noteId, 'error')
          return false
        }
      }
    })()

    inFlightRef.current.set(noteId, saveTask)
    try {
      return await saveTask
    } finally {
      if (inFlightRef.current.get(noteId) === saveTask) inFlightRef.current.delete(noteId)
    }
  }, [masterKey, setNoteSaveState])

  useEffect(() => {
    flushSaveRef.current = flushSave
  }, [flushSave])

  const queueRecoveryDraft = useCallback((noteId: string, draft: PendingDraft) => {
    const previousTimer = recoveryTimersRef.current.get(noteId)
    if (previousTimer) window.clearTimeout(previousTimer)
    const timer = window.setTimeout(async () => {
      if (!masterKey) return
      try {
        const [titleCiphertext, contentCiphertext] = await Promise.all([
          encryptString(encodeNoteValue(draft.title), masterKey),
          encryptString(encodeNoteValue(JSON.stringify(draft.content)), masterKey),
        ])
        if (pendingDraftsRef.current.get(noteId)?.version !== draft.version) return
        writeRecoveryDraft(noteId, {
          version: draft.version,
          updatedAt: draft.updatedAt,
          titleCiphertext,
          contentCiphertext,
        })
      } catch {
        // The remote autosave remains active if a local recovery write fails.
      }
    }, 160)
    recoveryTimersRef.current.set(noteId, timer)
  }, [masterKey])

  const queueDraftSave = useCallback((noteId: string, patch: Pick<PendingDraft, 'title' | 'content'>) => {
    const current = notesRef.current.find((note) => note.id === noteId)
    if (!current) return
    const nextDraft: PendingDraft = {
      version: ++draftVersionRef.current,
      title: patch.title,
      content: patch.content,
      updatedAt: Date.now(),
    }
    const nextNotes = notesRef.current.map((note) =>
      note.id === noteId
        ? { ...note, title: nextDraft.title, content: nextDraft.content }
        : note,
    )
    notesRef.current = nextNotes
    setCollection((value) => ({ ...value, notes: nextNotes }))
    pendingDraftsRef.current.set(noteId, nextDraft)
    setNoteSaveState(noteId, 'saving')
    queueRecoveryDraft(noteId, nextDraft)

    const previousTimer = networkTimersRef.current.get(noteId)
    if (previousTimer) window.clearTimeout(previousTimer)
    const timer = window.setTimeout(() => {
      void flushSaveRef.current(noteId)
    }, 700)
    networkTimersRef.current.set(noteId, timer)
  }, [queueRecoveryDraft, setNoteSaveState])

  const handleTitleChange = useCallback((noteId: string, title: string) => {
    const note = notesRef.current.find((candidate) => candidate.id === noteId)
    if (note) queueDraftSave(noteId, { title, content: note.content })
  }, [queueDraftSave])

  const handleContentChange = useCallback((noteId: string, content: PlainNote['content']) => {
    const note = notesRef.current.find((candidate) => candidate.id === noteId)
    if (note) queueDraftSave(noteId, { title: note.title, content })
  }, [queueDraftSave])

  const loadNotes = useCallback(async () => {
    if (!masterKey) return
    setLoading(true)
    setLoadError(false)
    try {
      const encrypted = await getNotesWorkspace()
      const [decryptedNotes, decryptedFolders, decryptedTags] = await Promise.all([
        Promise.all(encrypted.notes.map(async (note) => {
          const [title, body] = await Promise.all([
            decryptString(note.title, masterKey).then(decodeNoteValue),
            decryptString(note.content, masterKey).then(decodeNoteValue),
          ])
          let content = parseNoteDocument(body)
          let displayTitle = title
          const recovery = readRecoveryDraft(note.id)
          if (recovery && recovery.updatedAt >= Date.parse(note.updated_at)) {
            try {
              const [recoveredTitle, recoveredBody] = await Promise.all([
                decryptString(recovery.titleCiphertext, masterKey).then(decodeNoteValue),
                decryptString(recovery.contentCiphertext, masterKey).then(decodeNoteValue),
              ])
              displayTitle = recoveredTitle
              content = parseNoteDocument(recoveredBody)
              draftVersionRef.current = Math.max(draftVersionRef.current, recovery.version)
              pendingDraftsRef.current.set(note.id, {
                version: recovery.version,
                title: recoveredTitle,
                content,
                updatedAt: recovery.updatedAt,
              })
              setNoteSaveState(note.id, 'saving')
            } catch {
              // A local draft encrypted by a different vault key is ignored.
            }
          }
          return { ...note, title: displayTitle, content }
        })),
        Promise.all(encrypted.folders.map(async (folder) => ({
          ...folder,
          name: decodeNoteValue(await decryptString(folder.name, masterKey)),
        }))),
        Promise.all(encrypted.tags.map(async (tag) => ({
          ...tag,
          name: decodeNoteValue(await decryptString(tag.name, masterKey)),
        }))),
      ])

      notesRef.current = decryptedNotes
      setCollection({
        notes: decryptedNotes,
        folders: decryptedFolders,
        tags: decryptedTags,
        tagLinks: encrypted.tagLinks,
      })
      if (initialNoteId && openedNoteLink.current !== initialNoteId) {
        openedNoteLink.current = initialNoteId
        if (decryptedNotes.some(note => note.id === initialNoteId && !note.deleted_at)) {
          setSelectedNoteId(initialNoteId)
          if (focusTitle) setFocusNoteId(initialNoteId)
        } else {
          toast.error('This note is unavailable.')
        }
      }
      setLoading(false)
      for (const note of decryptedNotes) {
        if (pendingDraftsRef.current.has(note.id)) {
          window.setTimeout(() => void flushSaveRef.current(note.id), 0)
        }
      }
    } catch {
      setLoadError(true)
      setLoading(false)
    }
  }, [masterKey, setNoteSaveState, initialNoteId, focusTitle])

  useEffect(() => {
    const pendingDrafts = pendingDraftsRef.current
    const loadTimer = window.setTimeout(() => void loadNotes(), 0)
    return () => {
      window.clearTimeout(loadTimer)
      for (const noteId of pendingDrafts.keys()) {
        void flushSaveRef.current(noteId)
      }
    }
  }, [loadNotes])

  useEffect(() => {
    function flushWhenHidden() {
      if (document.visibilityState !== 'hidden') return
      for (const noteId of pendingDraftsRef.current.keys()) void flushSaveRef.current(noteId)
    }

    function warnBeforeUnload(event: BeforeUnloadEvent) {
      if (!pendingDraftsRef.current.size) return
      event.preventDefault()
      event.returnValue = ''
    }

    document.addEventListener('visibilitychange', flushWhenHidden)
    window.addEventListener('beforeunload', warnBeforeUnload)
    return () => {
      document.removeEventListener('visibilitychange', flushWhenHidden)
      window.removeEventListener('beforeunload', warnBeforeUnload)
    }
  }, [])

  const foldersFlat = useMemo(() => flattenFolders(collection.folders), [collection.folders])
  const selectedNote = collection.notes.find((note) => note.id === selectedNoteId) ?? null
  const attachedTagIds = selectedNote
    ? collection.tagLinks.filter((link) => link.note_id === selectedNote.id).map((link) => link.tag_id)
    : []
  async function selectView(nextView: NotesView) {
    if (selectedNoteId && !(await flushSave(selectedNoteId))) {
      toast.error('Save the current note before changing folders.')
      return
    }
    setView(nextView)
    setSelectedNoteId(null)
    setFocusNoteId(null)
    setSearch('')
  }

  async function selectNote(noteId: string) {
    if (selectedNoteId && selectedNoteId !== noteId && !(await flushSave(selectedNoteId))) {
      toast.error('Your note is still unsaved. Try again after the connection returns.')
      return
    }
    returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    returnScroll.current = desk.current?.scrollTop ?? 0
    const source = returnFocus.current?.getBoundingClientRect()
    setEditorOrigin(source ? {
      transformOrigin: (source.left + source.width / 2 - (window.innerWidth - Math.min(780, window.innerWidth - 40)) / 2) + 'px ' +
        (source.top + source.height / 2 - (window.innerHeight - Math.min(.82 * window.innerHeight, 960)) / 2) + 'px',
    } : undefined)
    setSelectedNoteId(noteId)
    setFullscreen(false)
    setFocusNoteId(null)
  }

  async function createNewNote() {
    if (!masterKey) return
    if (selectedNoteId && !(await flushSave(selectedNoteId))) {
      toast.error('Save the current note before creating another.')
      return
    }
    try {
      const newNote = await createBlankNote(masterKey, view.type === 'folder' ? view.id : null)
      const row = newNote
      const nextNotes = [newNote, ...notesRef.current]
      notesRef.current = nextNotes
      setCollection((current) => ({ ...current, notes: nextNotes }))
      const requestedTagId = view.type === 'tag' ? view.id : null
      if (view.type === 'deleted') setView({ type: 'all' })
      setSearch('')
      if (!selectedNoteId) {
        returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
        returnScroll.current = desk.current?.scrollTop ?? 0
      }
      setEditorOrigin(undefined)
      setSelectedNoteId(row.id)
      setFocusNoteId(row.id)
      setSaveStates((current) => ({ ...current, [row.id]: 'saved' }))
      setFullscreen(false)
      if (requestedTagId) {
        try {
          await addNoteTag(row.id, requestedTagId)
          setCollection((current) => ({
            ...current,
            tagLinks: [...current.tagLinks, { note_id: row.id, tag_id: requestedTagId, user_id: row.user_id, created_at: new Date().toISOString() }],
          }))
        } catch {
          toast.error('The note was created, but its tag could not be added.')
        }
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'The note could not be created.')
    }
  }

  async function duplicateNote(note: PlainNote) {
    if (!masterKey) return
    if (!(await flushSave(note.id)) || (selectedNoteId && !(await flushSave(selectedNoteId)))) {
      toast.error('Save the note before duplicating it.')
      return
    }
    try {
      const title = `${note.title.trim() || 'Untitled'} copy`
      const [titleCiphertext, contentCiphertext] = await Promise.all([
        encryptString(encodeNoteValue(title), masterKey),
        encryptString(encodeNoteValue(JSON.stringify(note.content)), masterKey),
      ])
      const row = await createNote({ titleCiphertext, contentCiphertext, folderId: note.folder_id, accent: note.accent ?? undefined })
      const duplicate: PlainNote = { ...row, title, content: note.content }
      const attached = collection.tagLinks.filter((link) => link.note_id === note.id)
      const tagResults = await Promise.allSettled(attached.map((link) => addNoteTag(row.id, link.tag_id)))
      const duplicateLinks = attached.flatMap((link, index) => tagResults[index].status === 'fulfilled' ? [{
        ...link,
        note_id: row.id,
        user_id: row.user_id,
        created_at: new Date().toISOString(),
      }] : [])
      if (duplicateLinks.length < attached.length) toast.error('The note was copied, but some tags could not be added.')
      const nextNotes = [duplicate, ...notesRef.current]
      notesRef.current = nextNotes
      setCollection((current) => ({ ...current, notes: nextNotes, tagLinks: [...current.tagLinks, ...duplicateLinks] }))
      if (!selectedNoteId) {
        returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
        returnScroll.current = desk.current?.scrollTop ?? 0
      }
      setEditorOrigin(undefined)
      setSelectedNoteId(row.id)
      setFocusNoteId(row.id)
      setFullscreen(false)
      setSaveStates((current) => ({ ...current, [row.id]: 'saved' }))
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'The note could not be duplicated.')
    }
  }

  async function placeNote(note: PlainNote, placement: Placement, undo = false) {
    if (noteMutations.current.has(note.id)) return false
    const current = notesRef.current.find((candidate) => candidate.id === note.id)
    if (!current || current.deleted_at) return false
    noteMutations.current.add(note.id)
    const patch: Partial<PlainNote> = {}
    const previous: Partial<PlainNote> = {}
    if (placement.folderId !== undefined) { patch.folder_id = placement.folderId; previous.folder_id = current.folder_id }
    if (placement.pinned !== undefined) { patch.pinned = placement.pinned; previous.pinned = current.pinned }
    if (placement.position !== undefined) { patch.sort_position = placement.position; previous.sort_position = current.sort_position ?? null }
    function apply(values: Partial<PlainNote>) {
      notesRef.current = notesRef.current.map((candidate) => candidate.id === note.id ? { ...candidate, ...values } : candidate)
      setCollection((value) => updateCollectionNote(value, note.id, values))
    }
    try {
      if (!(await flushSave(note.id))) throw new Error('Save the note before moving it.')
      apply(patch)
      try {
        await updateNote(note.id, placement)
      } catch (error) {
        apply(previous)
        throw error
      }
      if (undo) toast.success(placement.folderId !== undefined ? 'Note moved' : placement.pinned !== current.pinned && placement.pinned !== undefined ? (placement.pinned ? 'Note pinned' : 'Note unpinned') : 'Order updated', {
        action: {
          label: 'Undo',
          onClick: () => {
            const latest = notesRef.current.find((candidate) => candidate.id === note.id)
            if (!latest || Object.entries(patch).some(([key, value]) => latest[key as keyof PlainNote] !== value)) {
              toast.error('This note has changed since the move.')
              return
            }
            void placeNote(latest, { folderId: previous.folder_id, pinned: previous.pinned, position: previous.sort_position })
          },
        },
      })
      return true
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'The note could not be updated.')
      return false
    } finally {
      noteMutations.current.delete(note.id)
    }
  }

  function pinNote(note: PlainNote) {
    return placeNote(note, { pinned: !note.pinned })
  }

  async function changeNoteColor(note: PlainNote, accent: string | null) {
    try {
      await updateNote(note.id, { accent })
      notesRef.current = notesRef.current.map((current) => current.id === note.id ? { ...current, accent } : current)
      setCollection((current) => updateCollectionNote(current, note.id, { accent }))
    } catch {
      toast.error('The note color could not be saved.')
    }
  }

  async function changeFolderAppearance(id: string, patch: { accent?: string | null; sort_position?: number }) {
    const folder = collection.folders.find((candidate) => candidate.id === id)
    if (!folder || folderMutations.current.has(id)) return
    folderMutations.current.add(id)
    function apply(values: typeof patch) {
      setCollection((current) => ({ ...current, folders: current.folders.map((item) => item.id === id ? { ...item, ...values } : item) }))
    }
    apply(patch)
    try {
      await updateFolderAppearance(id, patch)
    } catch {
      apply({ accent: folder.accent, sort_position: folder.sort_position ?? undefined })
      toast.error('The folder change could not be saved.')
    } finally {
      folderMutations.current.delete(id)
    }
  }

  async function trashNote(note: PlainNote) {
    if (!(await flushSave(note.id))) {
      toast.error('Save the note before moving it to Recently Deleted.')
      return
    }
    try {
      await softDeleteNote(note.id)
      const deletedAt = new Date().toISOString()
      const patch = { deleted_at: deletedAt, updated_at: deletedAt }
      notesRef.current = notesRef.current.map((candidate) => candidate.id === note.id ? { ...candidate, ...patch } : candidate)
      setCollection((current) => updateCollectionNote(current, note.id, patch))
      if (selectedNoteId === note.id) {
        setSelectedNoteId(null)
      }
      toast.success('Moved to Recently Deleted.')
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'The note could not be deleted.')
    }
  }

  async function restoreDeletedNote(note: PlainNote) {
    try {
      await restoreNote(note.id)
      const updatedAt = new Date().toISOString()
      const patch = { deleted_at: null, updated_at: updatedAt }
      notesRef.current = notesRef.current.map((candidate) => candidate.id === note.id ? { ...candidate, ...patch } : candidate)
      setCollection((current) => updateCollectionNote(current, note.id, patch))
      if (selectedNoteId === note.id) setSelectedNoteId(null)
      toast.success('Note restored.')
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'The note could not be restored.')
    }
  }

  async function permanentlyDelete(noteId: string) {
    try {
      await permanentlyDeleteNote(noteId)
      pendingDraftsRef.current.delete(noteId)
      clearRecoveryDraft(noteId, Number.MAX_SAFE_INTEGER)
      const nextNotes = notesRef.current.filter((note) => note.id !== noteId)
      notesRef.current = nextNotes
      setCollection((current) => ({
        ...current,
        notes: nextNotes,
        tagLinks: current.tagLinks.filter((link) => link.note_id !== noteId),
      }))
      if (selectedNoteId === noteId) setSelectedNoteId(null)
      setConfirmState(null)
      toast.success('Note permanently deleted.')
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'The note could not be permanently deleted.')
    }
  }

  async function moveSelectedNote() {
    const note = notesRef.current.find((candidate) => candidate.id === moveNoteId)
    if (note && await placeNote(note, { folderId: moveFolderId || null }, true)) setMoveNoteId(null)
  }

  function openMoveDialog(note: PlainNote) {
    setMoveNoteId(note.id)
    setMoveFolderId(note.folder_id ?? '')
  }

  function openFolderDialog(state: FolderDialogState) {
    setFolderDialog(state)
    if (state?.mode === 'rename') setFolderInput(collection.folders.find((folder) => folder.id === state.folderId)?.name ?? '')
    else setFolderInput('')
  }

  function handleFolderAction(action: 'create' | 'rename' | 'delete', folder: PlainFolder) {
    if (action === 'create') openFolderDialog({ mode: 'create', parentId: folder.id })
    if (action === 'rename') openFolderDialog({ mode: 'rename', folderId: folder.id })
    if (action === 'delete') setConfirmState({ kind: 'folder', id: folder.id })
  }

  async function submitFolder(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!masterKey || !folderDialog || !folderInput.trim()) return
    try {
      const encryptedName = await encryptString(encodeNoteValue(folderInput.trim()), masterKey)
      if (folderDialog.mode === 'create') {
        const row = await createNoteFolder(encryptedName, folderDialog.parentId)
        setCollection((current) => ({ ...current, folders: [...current.folders, { ...row, name: folderInput.trim() }] }))
      } else {
        await renameNoteFolder(folderDialog.folderId, encryptedName)
        setCollection((current) => ({
          ...current,
          folders: current.folders.map((folder) => folder.id === folderDialog.folderId ? { ...folder, name: folderInput.trim(), updated_at: new Date().toISOString() } : folder),
        }))
      }
      setFolderDialog(null)
      setFolderInput('')
      toast.success(folderDialog.mode === 'create' ? 'Folder created.' : 'Folder renamed.')
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'The folder could not be saved.')
    }
  }

  async function deleteFolder(folderId: string) {
    if (selectedNoteId && !(await flushSave(selectedNoteId))) {
      toast.error('Save the current note before deleting its folder.')
      return
    }
    try {
      await deleteNoteFolder(folderId)
      const notes = notesRef.current.map((note) => note.folder_id === folderId ? { ...note, folder_id: null } : note)
      notesRef.current = notes
      setCollection((current) => ({
        ...current,
        folders: current.folders.filter((folder) => folder.id !== folderId).map((folder) =>
          folder.parent_id === folderId ? { ...folder, parent_id: null } : folder,
        ),
        notes,
      }))
      if (view.type === 'folder' && view.id === folderId) setView({ type: 'all' })
      setConfirmState(null)
      toast.success('Folder deleted. Its notes are now in All Notes.')
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'The folder could not be deleted.')
    }
  }

  function openTagDialog(state: TagDialogState) {
    setTagDialog(state)
    if (state?.mode === 'rename') setTagInput(collection.tags.find((tag) => tag.id === state.tagId)?.name ?? '')
    else setTagInput('')
  }

  function handleTagAction(action: 'rename' | 'delete', tag: PlainTag) {
    if (action === 'rename') openTagDialog({ mode: 'rename', tagId: tag.id })
    if (action === 'delete') setConfirmState({ kind: 'tag', id: tag.id })
  }

  async function submitTag(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!masterKey || !tagDialog || !tagInput.trim()) return
    try {
      const encryptedName = await encryptString(encodeNoteValue(tagInput.trim()), masterKey)
      if (tagDialog.mode === 'create') {
        const row = await createNoteTag(encryptedName)
        setCollection((current) => ({ ...current, tags: [...current.tags, { ...row, name: tagInput.trim() }] }))
      } else {
        await renameNoteTag(tagDialog.tagId, encryptedName)
        setCollection((current) => ({
          ...current,
          tags: current.tags.map((tag) => tag.id === tagDialog.tagId ? { ...tag, name: tagInput.trim(), updated_at: new Date().toISOString() } : tag),
        }))
      }
      setTagDialog(null)
      setTagInput('')
      toast.success(tagDialog.mode === 'create' ? 'Tag created.' : 'Tag renamed.')
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'The tag could not be saved.')
    }
  }

  async function createAndAttachTag(name: string): Promise<PlainTag | null> {
    if (!masterKey) return null
    const existing = collection.tags.find((tag) => tag.name.toLocaleLowerCase() === name.toLocaleLowerCase())
    if (existing) {
      toast.message('That tag already exists.')
      return existing
    }
    try {
      const row = await createNoteTag(await encryptString(encodeNoteValue(name), masterKey))
      const tag = { ...row, name }
      setCollection((current) => ({ ...current, tags: [...current.tags, tag] }))
      return tag
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'The tag could not be created.')
      return null
    }
  }

  async function attachTag(noteId: string, tagId: string) {
    if (collection.tagLinks.some((link) => link.note_id === noteId && link.tag_id === tagId)) return
    try {
      await addNoteTag(noteId, tagId)
      const link: NoteTagLink = {
        note_id: noteId,
        tag_id: tagId,
        user_id: notesRef.current.find((note) => note.id === noteId)?.user_id ?? '',
        created_at: new Date().toISOString(),
      }
      setCollection((current) => current.tagLinks.some((candidate) => candidate.note_id === noteId && candidate.tag_id === tagId)
        ? current
        : { ...current, tagLinks: [...current.tagLinks, link] })
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'The tag could not be added.')
    }
  }

  async function detachTag(noteId: string, tagId: string) {
    try {
      await removeNoteTag(noteId, tagId)
      setCollection((current) => ({
        ...current,
        tagLinks: current.tagLinks.filter((link) => !(link.note_id === noteId && link.tag_id === tagId)),
      }))
      if (view.type === 'tag' && view.id === tagId && selectedNoteId === noteId) {
        setSelectedNoteId(null)
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'The tag could not be removed.')
    }
  }

  async function removeTag(tagId: string) {
    try {
      await deleteNoteTag(tagId)
      setCollection((current) => ({
        ...current,
        tags: current.tags.filter((tag) => tag.id !== tagId),
        tagLinks: current.tagLinks.filter((link) => link.tag_id !== tagId),
      }))
      if (view.type === 'tag' && view.id === tagId) setView({ type: 'all' })
      setConfirmState(null)
      toast.success('Tag deleted.')
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'The tag could not be deleted.')
    }
  }

  function actionsFor(note: PlainNote) {
    return (
      <NoteActionsMenu
        note={note}
        onPin={(value) => void pinNote(value)}
        onDuplicate={(value) => void duplicateNote(value)}
        onMove={openMoveDialog}
        onDelete={(value) => void trashNote(value)}
        onRestore={(value) => void restoreDeletedNote(value)}
        onColor={(color) => void changeNoteColor(note, color)}
        onPermanentDelete={(value) => setConfirmState({ kind: 'permanent-note', id: value.id })}
      />
    )
  }

  async function confirmAction() {
    if (!confirmState) return
    if (confirmState.kind === 'folder') await deleteFolder(confirmState.id)
    else if (confirmState.kind === 'tag') await removeTag(confirmState.id)
    else await permanentlyDelete(confirmState.id)
  }

  async function closeEditor() {
    if (selectedNoteId && !(await flushSave(selectedNoteId))) {
      toast.error('Your changes are still unsaved. Retry when your connection returns.')
      return
    }
    if (initialNoteId) window.history.replaceState(null, '', '/notes')
    setSelectedNoteId(null)
    setFocusNoteId(null)
  }

  useEffect(() => {
    try {
      const preference = JSON.parse(localStorage.getItem('planomy:notes:view:v1') ?? '{}')
      const frame = requestAnimationFrame(() => {
        if (preference.layout === 'list') setLayout('list')
        if (['modified', 'created', 'title', 'oldest', 'manual'].includes(preference.sort)) setSort(preference.sort)
      })
      return () => cancelAnimationFrame(frame)
    } catch {
      // Preferences are optional when storage is unavailable.
    }
  }, [])

  function savePreference(nextLayout: typeof layout, nextSort: NoteSort) {
    setLayout(nextLayout)
    setSort(nextSort)
    try {
      localStorage.setItem('planomy:notes:view:v1', JSON.stringify({ layout: nextLayout, sort: nextSort }))
    } catch {
      // The preference still applies for this session.
    }
  }

  const shortcuts = useEffectEvent((event: KeyboardEvent) => {
    if (event.defaultPrevented || loading || loadError || selectedNoteId || folderDialog || tagDialog || moveNoteId || confirmState) return
    if (event.key === 'Escape' && view.type !== 'all' && event.target instanceof HTMLElement &&
      !event.target.closest('input, textarea, [role="menu"], [role="dialog"], [data-notes-dragging="true"]')) {
      const parentId = view.type === 'folder' ? collection.folders.find((folder) => folder.id === view.id)?.parent_id : null
      void selectView(parentId ? { type: 'folder', id: parentId } : { type: 'all' })
      return
    }
    if ((!event.metaKey && !event.ctrlKey) || event.altKey || event.repeat) return
    const key = event.key.toLowerCase()
    if (key === 'k' && !event.shiftKey) {
      event.preventDefault()
      document.querySelector<HTMLInputElement>('[data-notes-search]')?.focus()
    } else if (key === 'n') {
      event.preventDefault()
      if (event.shiftKey) openFolderDialog({ mode: 'create', parentId: view.type === 'folder' ? view.id : null })
      else void createNewNote()
    }
  })

  useEffect(() => {
    const listener = (event: KeyboardEvent) => shortcuts(event)
    window.addEventListener('keydown', listener)
    return () => window.removeEventListener('keydown', listener)
  }, [])

  if (loading) {
    return (
      <div className="notes-desk" aria-busy="true" role="status" aria-label="Loading encrypted notes">
        <div className="notes-board">
          <Skeleton className="h-12 w-32" />
          <Skeleton className="mt-6 h-9 w-full max-w-sm" />
          <Skeleton className="mb-3 mt-8 h-5 w-20" />
          <div className="notes-folder-grid">
            {[0, 1, 2, 3].map((item) => <Skeleton key={item} className="h-16 rounded-xl" />)}
          </div>
          <Skeleton className="mb-3 mt-8 h-5 w-24" />
          <div className="notes-folder-grid">
            {[0, 1, 2, 3].map((item) => <Skeleton key={item} className={item % 2 ? 'h-32 rounded-xl' : 'h-40 rounded-xl'} />)}
          </div>
        </div>
      </div>
    )
  }

  if (loadError) {
    return (
      <div className="flex h-svh min-h-[26rem] flex-col items-center justify-center gap-3 bg-background px-6 text-center">
        <p className="text-sm font-medium text-text-primary">Notes could not be opened</p>
        <p className="max-w-sm text-sm text-text-secondary">Check your connection and make sure your vault is unlocked, then try again.</p>
        <Button type="button" variant="outline" onClick={() => void loadNotes()}>Try again</Button>
      </div>
    )
  }

  const moveNote = collection.notes.find((note) => note.id === moveNoteId)
  const folderDialogTitle = folderDialog?.mode === 'rename' ? 'Rename folder' : 'Create folder'
  const tagDialogTitle = tagDialog?.mode === 'rename' ? 'Rename tag' : 'Create tag'

  return (
    <div className="notes-desk" ref={desk}>
      <NotesBoard
        view={view} notes={collection.notes} folders={collection.folders} tags={collection.tags} tagLinks={collection.tagLinks}
        search={search} sort={sort} layout={layout} onSearch={setSearch}
        onSort={(value) => savePreference(layout, value)} onLayout={(value) => savePreference(value, sort)}
        onOpen={(id) => void selectNote(id)} onView={(next) => void selectView(next)} onCreate={() => void createNewNote()}
        onCreateFolder={(parentId) => openFolderDialog({ mode: 'create', parentId })}
        onFolderAction={handleFolderAction} onFolderAppearance={(id, patch) => void changeFolderAppearance(id, patch)}
        onPlace={(note, patch, undo) => void placeNote(note, patch, undo)} onPin={(note) => void pinNote(note)}
        onCreateTag={() => openTagDialog({ mode: 'create' })} onTagAction={handleTagAction} actions={actionsFor}
      />

      <Dialog open={Boolean(selectedNote)} onOpenChange={(open) => { if (!open) void closeEditor() }}>
        <DialogContent
          showCloseButton={false}
          className="notes-editor-dialog"
          data-fullscreen={fullscreen}
          style={editorOrigin}
          aria-describedby={undefined}
          onOpenAutoFocus={(event) => { if (focusNoteId) event.preventDefault() }}
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            if (desk.current) desk.current.scrollTop = returnScroll.current
            if (returnFocus.current?.isConnected) returnFocus.current.focus({ preventScroll: true })
            else document.querySelector<HTMLInputElement>('[data-notes-search]')?.focus({ preventScroll: true })
          }}
        >
          <DialogTitle className="sr-only">Note editor</DialogTitle>
          {selectedNote && (
            <NoteEditor
              key={selectedNote.id} note={selectedNote} tags={collection.tags} attachedTagIds={attachedTagIds}
              saveState={saveStates[selectedNote.id] ?? 'idle'} readOnly={Boolean(selectedNote.deleted_at)}
              focusOnMount={focusNoteId === selectedNote.id}
              actionsSlot={<>
                {!selectedNote.deleted_at && <>
                  <Button variant="ghost" size="icon-sm" aria-label="Move note to folder" title="Move note to folder" onClick={() => openMoveDialog(selectedNote)}><Folder /></Button>
                  <Button variant="ghost" size="icon-sm" aria-label={selectedNote.pinned ? 'Unpin note' : 'Pin note'} aria-pressed={selectedNote.pinned} onClick={() => void pinNote(selectedNote)}><Pin className={selectedNote.pinned ? 'fill-current text-primary' : ''} /></Button>
                </>}
                {actionsFor(selectedNote)}
                <Button className="hidden sm:inline-flex" variant="ghost" size="icon-sm" aria-label={fullscreen ? 'Exit fullscreen' : 'Fullscreen'} onClick={() => setFullscreen(!fullscreen)}>{fullscreen ? <Minimize2 /> : <Maximize2 />}</Button>
                <Button variant="ghost" size="icon-sm" aria-label="Close editor" onClick={() => void closeEditor()}><X /></Button>
              </>}
              onTitleChange={handleTitleChange} onContentChange={handleContentChange}
              onAddTag={(tagId) => attachTag(selectedNote.id, tagId)} onRemoveTag={(tagId) => detachTag(selectedNote.id, tagId)}
              onCreateTag={createAndAttachTag} onFlushSave={flushSave}
              onRetrySave={() => void flushSave(selectedNote.id)}
            />
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(folderDialog)} onOpenChange={(open) => !open && setFolderDialog(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{folderDialogTitle}</DialogTitle>
            <DialogDescription>Folder names are encrypted before they leave this device.</DialogDescription>
          </DialogHeader>
          <form onSubmit={submitFolder} className="space-y-4">
            <Input value={folderInput} onChange={(event) => setFolderInput(event.target.value)} aria-label="Folder name" placeholder="Folder name" autoFocus />
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setFolderDialog(null)}>Cancel</Button>
              <Button type="submit" disabled={!folderInput.trim()}>{folderDialog?.mode === 'rename' ? 'Save name' : 'Create folder'}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(tagDialog)} onOpenChange={(open) => !open && setTagDialog(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{tagDialogTitle}</DialogTitle>
            <DialogDescription>Tag names are encrypted before they leave this device.</DialogDescription>
          </DialogHeader>
          <form onSubmit={submitTag} className="space-y-4">
            <Input value={tagInput} onChange={(event) => setTagInput(event.target.value)} aria-label="Tag name" placeholder="Tag name" autoFocus />
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setTagDialog(null)}>Cancel</Button>
              <Button type="submit" disabled={!tagInput.trim()}>{tagDialog?.mode === 'rename' ? 'Save name' : 'Create tag'}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(moveNote)} onOpenChange={(open) => !open && setMoveNoteId(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Move note</DialogTitle>
            <DialogDescription>Choose where “{moveNote?.title.trim() || 'Untitled'}” should live.</DialogDescription>
          </DialogHeader>
          <Select value={moveFolderId || '__root__'} onValueChange={(value) => setMoveFolderId(value === '__root__' ? '' : value)}>
            <SelectTrigger aria-label="Choose destination folder"><SelectValue placeholder="Choose folder" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="__root__">All Notes</SelectItem>
              {foldersFlat.map(({ folder, depth }) => (
                <SelectItem key={folder.id} value={folder.id}>{'　'.repeat(depth)}{folder.name}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setMoveNoteId(null)}>Cancel</Button>
            <Button type="button" onClick={() => void moveSelectedNote()}>Move note</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={Boolean(confirmState)} onOpenChange={(open) => !open && setConfirmState(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {confirmState?.kind === 'folder' ? 'Delete this folder?' : confirmState?.kind === 'tag' ? 'Delete this tag?' : 'Delete this note forever?'}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {confirmState?.kind === 'folder'
                ? 'Notes in this folder will move to All Notes. Any subfolders will become top level folders.'
                : confirmState?.kind === 'tag'
                  ? 'This removes the tag from every note. The notes themselves stay in place.'
                  : 'This note and its encrypted content will be permanently removed. This can’t be undone.'}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={(event) => {
                event.preventDefault()
                void confirmAction()
              }}
              className="bg-destructive text-white hover:bg-destructive/90"
            >
              {confirmState?.kind === 'permanent-note' ? 'Delete forever' : 'Delete'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}

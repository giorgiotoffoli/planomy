'use client'

import {
  DndContext, DragOverlay, KeyboardSensor, MouseSensor, TouchSensor,
  pointerWithin, closestCenter, useDraggable, useDroppable, useSensor, useSensors,
  type CollisionDetection, type DragEndEvent, type DropAnimationFunction,
} from '@dnd-kit/core'
import { AnimatePresence, LayoutGroup, MotionConfig, motion, useReducedMotion } from 'motion/react'
import { ChevronDown, ChevronRight, Folder, FolderPlus, GripVertical, Hash, LayoutGrid, List, MoreHorizontal, Pencil, Pin, Plus, Search, StickyNote, Trash2 } from 'lucide-react'
import { Fragment, useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Button } from '@/components/ui/button'
import { SidebarTrigger } from '@/components/ui/sidebar'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { NotePaper } from './note-paper'
import type { NoteTagLink } from './actions'
import { insertionPosition, manualPosition, matchesNoteSearch, NOTE_ACCENTS, sortNotes, type NoteSort, type PlainFolder, type PlainNote, type PlainTag } from './notes-utils'

export type NotesView = { type: 'all' | 'deleted' | 'unfiled' } | { type: 'folder' | 'tag'; id: string }
export type Placement = { folderId?: string | null; pinned?: boolean; position?: number | null }
type FolderAction = 'create' | 'rename' | 'delete'
type BoardProps = {
  view: NotesView
  notes: PlainNote[]
  folders: PlainFolder[]
  tags: PlainTag[]
  tagLinks: NoteTagLink[]
  search: string
  sort: NoteSort
  layout: 'grid' | 'list'
  onSearch: (value: string) => void
  onSort: (value: NoteSort) => void
  onLayout: (layout: 'grid' | 'list') => void
  onOpen: (id: string) => void
  onView: (view: NotesView) => void
  onCreate: () => void
  onCreateFolder: (parent: string | null) => void
  onFolderAction: (action: FolderAction, folder: PlainFolder) => void
  onFolderAppearance: (id: string, patch: { accent?: string | null; sort_position?: number }) => void
  onPlace: (note: PlainNote, patch: Placement, undo?: boolean) => void
  onPin: (note: PlainNote) => void
  onCreateTag: () => void
  onTagAction: (action: 'rename' | 'delete', tag: PlainTag) => void
  actions: (note: PlainNote) => ReactNode
}

const sortLabels: Record<NoteSort, string> = {
  modified: 'Last edited', created: 'Date created', title: 'Alphabetical', oldest: 'Oldest first', manual: 'Manual',
}

export function AccentOptions({ value, onChange }: { value?: string | null; onChange: (color: string | null) => void }) {
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger>Color</DropdownMenuSubTrigger>
      <DropdownMenuSubContent>
        {[null, ...NOTE_ACCENTS].map((color) => (
          <DropdownMenuItem key={color ?? 'default'} onSelect={() => onChange(color)}>
            <span className="notes-swatch" data-accent={color ?? undefined} />
            <span className="capitalize">{color ?? 'Default'}</span>
            {value === color || (!value && color === null) ? <span className="ml-auto" aria-label="Selected">✓</span> : null}
          </DropdownMenuItem>
        ))}
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  )
}

function FolderObject({ large = false }: { large?: boolean }) {
  return (
    <span className={large ? 'notes-folder-object notes-folder-object-large' : 'notes-folder-object'} aria-hidden="true">
      <span className="notes-folder-back" />
      <span className="notes-folder-sheet notes-folder-sheet-back" />
      <span className="notes-folder-sheet notes-folder-sheet-front" />
      <span className="notes-folder-cover" />
    </span>
  )
}

function FolderTile({ folder, count, manual, receiving, onOpen, onAction, onColor }: {
  folder: PlainFolder; count: number; manual: boolean; receiving: boolean
  onOpen: () => void; onAction: (action: FolderAction) => void; onColor: (color: string | null) => void
}) {
  const id = 'folder:' + folder.id
  const { attributes, listeners, setActivatorNodeRef, setNodeRef: setDragNode, isDragging } = useDraggable({ id, disabled: !manual, data: { kind: 'folder' } })
  const { setNodeRef: setDropNode, isOver, active } = useDroppable({ id, data: { kind: 'folder' } })
  const setNode = useCallback((node: HTMLDivElement | null) => {
    setDropNode(node)
    setDragNode(node)
  }, [setDropNode, setDragNode])
  const filing = receiving || (isOver && String(active?.id).startsWith('note:'))
  return (
    <motion.div layout="position" ref={setNode} className="notes-folder-tile" data-accent={folder.accent} data-filing={filing} data-dragging={isDragging} data-insert={isOver && active?.id !== id && !filing}>
      <button type="button" className="notes-folder-open" aria-label={folder.name + ' · ' + count + (count === 1 ? ' note' : ' notes')} onClick={onOpen}>
        <FolderObject />
        <span className="notes-folder-caption"><strong>{folder.name}</strong><small>{count} {count === 1 ? 'note' : 'notes'}</small></span>
      </button>
      <div className="notes-object-actions">
        {manual && <Button {...attributes} {...listeners} ref={setActivatorNodeRef} variant="ghost" size="icon-sm" className="notes-drag-handle" aria-label={'Drag folder ' + folder.name}><GripVertical /></Button>}
        <DropdownMenu>
          <DropdownMenuTrigger asChild><Button variant="ghost" size="icon-sm" aria-label={'Folder actions for ' + folder.name}><MoreHorizontal /></Button></DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={() => onAction('create')}>New subfolder</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => onAction('rename')}>Rename</DropdownMenuItem>
            <AccentOptions value={folder.accent} onChange={onColor} />
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onSelect={() => onAction('delete')}>Delete folder</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </motion.div>
  )
}

function NoteTile({ note, folder, list, manual, reduce, onOpen, onPin, actions }: {
  note: PlainNote; folder?: string; list: boolean; manual: boolean; reduce: boolean
  onOpen: () => void; onPin: () => void; actions: ReactNode
}) {
  const id = 'note:' + note.id
  const { attributes, listeners, setActivatorNodeRef, setNodeRef: setDragNode, isDragging } = useDraggable({ id, disabled: !!note.deleted_at, data: { kind: 'note' } })
  const { setNodeRef: setDropNode, isOver, active } = useDroppable({ id, disabled: !manual || !!note.deleted_at, data: { kind: 'note' } })
  const setNode = useCallback((node: HTMLElement | null) => {
    setDropNode(node)
    setDragNode(node)
  }, [setDropNode, setDragNode])
  const paper = useRef<HTMLDivElement>(null)
  const [span, setSpan] = useState(48)
  useEffect(() => {
    if (list || !paper.current) return
    const observer = new ResizeObserver(([entry]) => {
      const height = entry.borderBoxSize[0]?.blockSize ?? entry.target.getBoundingClientRect().height
      setSpan(Math.ceil((height + 16) / 4))
    })
    observer.observe(paper.current)
    return () => observer.disconnect()
  }, [list])
  return (
    <motion.article layoutId={'note-paper-' + note.id} layout={reduce ? false : 'position'} transition={{ duration: .23 }} ref={setNode} className="notes-paper-cell" style={list ? undefined : { gridRowEnd: 'span ' + span }}
      data-dragging={isDragging} data-draggable={!note.deleted_at} data-insert={isOver && active?.id !== id}>
      <NotePaper note={note} folder={folder} paperRef={paper} actions={
        <div className="notes-object-actions">
          {!note.deleted_at && <>
            <Button variant="ghost" size="icon-sm" aria-label={note.pinned ? 'Unpin note' : 'Pin note'} aria-pressed={note.pinned} onClick={onPin}><Pin className={note.pinned ? 'fill-current text-primary' : ''} /></Button>
          </>}
          {actions}
        </div>
      }>
        <button
          {...attributes}
          {...listeners}
          ref={setActivatorNodeRef}
          type="button"
          className="notes-paper-trigger"
          onClick={onOpen}
          aria-label={'Open ' + (note.title.trim() || 'Untitled') + (note.pinned ? ', pinned' : '')}
        />
      </NotePaper>
    </motion.article>
  )
}

function SectionDrop({ id, label, floating, children }: { id: string; label: string; floating?: boolean; children: ReactNode }) {
  const { setNodeRef, isOver } = useDroppable({ id, data: { kind: 'section' } })
  return <motion.section layout="position" ref={setNodeRef} aria-label={label} className={floating ? 'notes-floating-target' : 'notes-board-section'} data-drop={isOver}>{children}</motion.section>
}

const detectCollision: CollisionDetection = (args) => {
  const kind = args.active.data.current?.kind
  const containers = args.droppableContainers.filter((entry) => entry.id !== args.active.id &&
    (kind === 'folder' ? entry.data.current?.kind === 'folder' : true))
  const filtered = { ...args, droppableContainers: containers }
  if (!args.pointerCoordinates) return closestCenter(filtered)
  const hits = pointerWithin(filtered)
  return hits.sort((a, b) => Number(a.id === 'pinned' || a.id === 'regular') - Number(b.id === 'pinned' || b.id === 'regular'))
}

export function NotesBoard(props: BoardProps) {
  const { view, notes, folders, tags, tagLinks, search, sort, layout } = props
  const dragContextId = useId()
  const [showFolders, setShowFolders] = useState(true)
  const [allFolders, setAllFolders] = useState(false)
  const [showPinned, setShowPinned] = useState(true)
  const [activeId, setActiveId] = useState<string | null>(null)
  const [receivingFolder, setReceivingFolder] = useState<string | null>(null)
  const receiptTimer = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(receiptTimer.current), [])
  const reduce = !!useReducedMotion()
  const landing = useRef<{ x: number; y: number } | null>(null)
  const animateDrop: DropAnimationFunction = (args) => {
    const target = landing.current
    landing.current = null
    const { node, rect } = args.dragOverlay
    const translate = 'translate(' + args.transform.x + 'px,' + args.transform.y + 'px)'
    if (!target) {
      const dx = args.active.rect.left - rect.left
      const dy = args.active.rect.top - rect.top
      return node.animate([{ transform: translate }, { transform: translate + ' translate(' + dx + 'px,' + dy + 'px)' }],
        { duration: 220, easing: 'ease-out', fill: 'forwards' }).finished.then(() => undefined, () => undefined)
    }
    const dx = target.x - rect.left - rect.width / 2
    const dy = target.y - rect.top - rect.height / 2
    const animation = node.animate([
      { transform: translate, opacity: 1 },
      { transform: translate + ' translate(' + dx + 'px,' + (dy - 16) + 'px) scale(.48)', opacity: .94, clipPath: 'inset(0 0 18% 0)', offset: .72 },
      { transform: translate + ' translate(' + dx + 'px,' + dy + 'px) scale(.14)', opacity: 0, clipPath: 'inset(65% 0 0 0)' },
    ], { duration: 340, easing: 'cubic-bezier(.2,.75,.25,1)', fill: 'forwards' })
    return animation.finished.then(() => undefined, () => undefined)
  }
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 5 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 280, tolerance: 9 } }),
    useSensor(KeyboardSensor),
  )
  const folderMap = useMemo(() => new Map(folders.map((folder) => [folder.id, folder])), [folders])
  const tagMap = useMemo(() => new Map(tags.map((tag) => [tag.id, tag.name])), [tags])
  const links = useMemo(() => {
    const map = new Map<string, string[]>()
    for (const link of tagLinks) map.set(link.note_id, [...(map.get(link.note_id) ?? []), link.tag_id])
    return map
  }, [tagLinks])
  const currentFolder = view.type === 'folder' ? folderMap.get(view.id) : undefined
  const crumbs: PlainFolder[] = []
  const visited = new Set<string>()
  for (let parent = currentFolder; parent && !visited.has(parent.id); parent = folderMap.get(parent.parent_id ?? '')) {
    visited.add(parent.id)
    crumbs.unshift(parent)
  }
  const folderCounts = useMemo(() => {
    const counts = new Map<string, number>()
    for (const note of notes) if (note.folder_id && !note.deleted_at) counts.set(note.folder_id, (counts.get(note.folder_id) ?? 0) + 1)
    return counts
  }, [notes])
  const currentFolderNoteCount = currentFolder ? folderCounts.get(currentFolder.id) ?? 0 : 0
  const visibleFolders = folders.filter((folder) => search.trim()
    ? folder.name.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())
    : folder.parent_id === (currentFolder?.id ?? null))
    .sort((a, b) => sort === 'manual' ? manualPosition(a) - manualPosition(b) || a.id.localeCompare(b.id) : a.name.localeCompare(b.name))
  const scoped = useMemo(() => notes.filter((note) => {
    if (view.type === 'deleted') return !!note.deleted_at
    if (note.deleted_at) return false
    if (view.type === 'folder') return note.folder_id === view.id
    if (view.type === 'unfiled') return !note.folder_id
    if (view.type === 'tag') return links.get(note.id)?.includes(view.id)
    return true
  }), [notes, links, view])
  const visible = useMemo(() => sortNotes(scoped.filter((note) =>
    matchesNoteSearch(note, search, folderMap.get(note.folder_id ?? '')?.name, (links.get(note.id) ?? []).map((id) => tagMap.get(id) ?? ''))), sort),
  [scoped, search, folderMap, links, tagMap, sort])
  const pinned = visible.filter((note) => note.pinned && !note.deleted_at)
  const regular = visible.filter((note) => !note.pinned || !!note.deleted_at)
  const draggedNote = activeId?.startsWith('note:') ? notes.find((note) => note.id === activeId.slice(5)) : undefined
  const draggedFolder = activeId?.startsWith('folder:') ? folderMap.get(activeId.slice(7)) : undefined
  const sectionTitle = view.type === 'deleted' ? 'Recently Deleted' : view.type === 'unfiled' ? 'Unfiled' : view.type === 'tag' ? tagMap.get(view.id) ?? 'Tag' : 'All notes'

  function finishDrag({ active, over }: DragEndEvent) {
    setActiveId(null)
    if (!over || active.id === over.id) return
    const [kind, id] = String(active.id).split(':')
    const [target, targetId] = String(over.id).split(':')
    if (kind === 'folder' && target === 'folder' && sort === 'manual') {
      const index = visibleFolders.findIndex((folder) => folder.id === id)
      const targetIndex = visibleFolders.findIndex((folder) => folder.id === targetId)
      props.onFolderAppearance(id, { sort_position: insertionPosition(visibleFolders, id, targetId, index < targetIndex) })
      return
    }
    const note = notes.find((candidate) => candidate.id === id)
    if (!note || kind !== 'note') return
    if (target === 'folder' || target === 'root') {
      const folderId = target === 'root' ? null : targetId
      if (note.folder_id !== folderId) {
        if (target === 'folder' && !reduce) {
          landing.current = { x: over.rect.left + Math.min(48, over.rect.width / 2), y: over.rect.top + over.rect.height / 2 }
          setReceivingFolder(targetId)
          window.clearTimeout(receiptTimer.current)
          receiptTimer.current = window.setTimeout(() => setReceivingFolder(null), 300)
        }
        props.onPlace(note, { folderId }, true)
      }
      return
    }
    const targetNote = target === 'note' ? notes.find((candidate) => candidate.id === targetId) : undefined
    if (!targetNote && target !== 'pinned' && target !== 'regular') return
    const nextPinned = targetNote?.pinned ?? (target === 'pinned')
    if (sort !== 'manual') {
      if (note.pinned !== nextPinned) props.onPlace(note, { pinned: nextPinned }, true)
      return
    }
    const group = sortNotes(scoped.filter((candidate) => candidate.pinned === nextPinned), 'manual')
    const after = group.findIndex((candidate) => candidate.id === id) < group.findIndex((candidate) => candidate.id === targetId)
    props.onPlace(note, { pinned: nextPinned, position: insertionPosition(group, id, targetId, after) }, true)
  }

  function renderNotes(group: PlainNote[]) {
    return <div className="notes-paper-grid" data-layout={layout}>{group.map((note) => (
      <NoteTile key={note.id} note={note} folder={!currentFolder ? folderMap.get(note.folder_id ?? '')?.name : undefined}
        list={layout === 'list'} manual={sort === 'manual'} reduce={reduce}
        onOpen={() => props.onOpen(note.id)} onPin={() => props.onPin(note)} actions={props.actions(note)} />
    ))}</div>
  }

  return (
    <MotionConfig reducedMotion="user">
    <DndContext id={dragContextId} sensors={sensors} collisionDetection={detectCollision} onDragStart={({ active }) => { landing.current = null; setActiveId(String(active.id)) }} onDragCancel={() => setActiveId(null)} onDragEnd={finishDrag}>
      <div className="notes-board" data-notes-dragging={Boolean(activeId)}>
        <header className="notes-board-header">
          <div className="flex items-center gap-2"><SidebarTrigger className="md:hidden" /><h1>Notes</h1></div>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" onClick={() => props.onCreateFolder(currentFolder?.id ?? null)}><FolderPlus /> New folder</Button>
            <Button onClick={props.onCreate}><Plus /> New note</Button>
          </div>
        </header>

        <div className="notes-board-controls">
          <label className="notes-search"><Search aria-hidden="true" /><Input data-notes-search type="search" value={search} aria-label="Search notes and folders" placeholder="Search notes and folders" onChange={(event) => props.onSearch(event.target.value)} /></label>
          <div className="flex items-center gap-2">
            <Select value={sort} onValueChange={(value) => props.onSort(value as NoteSort)}>
              <SelectTrigger aria-label="Sort notes" className="w-32"><SelectValue /></SelectTrigger>
              <SelectContent>{Object.entries(sortLabels).map(([value, title]) => <SelectItem key={value} value={value}>{title}</SelectItem>)}</SelectContent>
            </Select>
            <div className="notes-layout-toggle" role="group" aria-label="Note layout">
              <Button size="icon-sm" variant="ghost" aria-label="Grid view" aria-pressed={layout === 'grid'} onClick={() => props.onLayout('grid')}><LayoutGrid /></Button>
              <Button size="icon-sm" variant="ghost" aria-label="List view" aria-pressed={layout === 'list'} onClick={() => props.onLayout('list')}><List /></Button>
            </div>
            <DropdownMenu>
              <DropdownMenuTrigger asChild><Button size="icon" variant="ghost" aria-label="More Notes views"><MoreHorizontal /></Button></DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => props.onView({ type: 'unfiled' })}><Folder /> Unfiled</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => props.onView({ type: 'deleted' })}><Trash2 /> Recently Deleted</DropdownMenuItem>
                <DropdownMenuSub>
                  <DropdownMenuSubTrigger><Hash className="mr-2 size-4" /> Tags</DropdownMenuSubTrigger>
                  <DropdownMenuSubContent>
                    <DropdownMenuItem onSelect={props.onCreateTag}><Plus /> New tag</DropdownMenuItem>
                    {tags.map((tag) => (
                      <DropdownMenuSub key={tag.id}>
                        <DropdownMenuSubTrigger>{tag.name}</DropdownMenuSubTrigger>
                        <DropdownMenuSubContent>
                          <DropdownMenuItem onSelect={() => props.onView({ type: 'tag', id: tag.id })}>Show notes</DropdownMenuItem>
                          <DropdownMenuItem onSelect={() => props.onTagAction('rename', tag)}>Rename tag</DropdownMenuItem>
                          <DropdownMenuItem variant="destructive" onSelect={() => props.onTagAction('delete', tag)}>Delete tag</DropdownMenuItem>
                        </DropdownMenuSubContent>
                      </DropdownMenuSub>
                    ))}
                  </DropdownMenuSubContent>
                </DropdownMenuSub>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>

        {view.type !== 'all' && <nav className="notes-crumbs" aria-label="Folder path">
          <RootDrop onClick={() => props.onView({ type: 'all' })} />
          {crumbs.map((folder, index) => <Fragment key={folder.id}><ChevronRight /><button type="button" aria-current={index === crumbs.length - 1 ? 'location' : undefined} onClick={() => props.onView({ type: 'folder', id: folder.id })}>{folder.name}</button></Fragment>)}
          {!currentFolder && <><ChevronRight /><span aria-current="location">{sectionTitle}</span></>}
        </nav>}

        {view.type === 'all' && draggedNote?.folder_id && (
          <div className="notes-floating-target notes-floating-root"><RootDrop onClick={() => props.onView({ type: 'all' })} label="Drop to unfile" /></div>
        )}
        <div className="notes-folder-detail-stage">
          <AnimatePresence initial={false}>
            {currentFolder && (
              <motion.section
                key={'folder-space-' + currentFolder.id}
                aria-labelledby={'notes-folder-detail-title-' + currentFolder.id}
                className="notes-folder-detail"
                data-accent={currentFolder.accent}
                layout="position"
                initial={reduce ? { opacity: 1, x: 0 } : { opacity: 0, x: 18 }}
                animate={{ opacity: 1, x: 0 }}
                exit={reduce ? { opacity: 1, x: 0 } : { opacity: 0, x: -12 }}
                transition={{ duration: reduce ? 0 : .22, ease: 'easeOut' }}
              >
                <FolderObject large />
                <div className="notes-folder-detail-copy">
                  <h2 id={'notes-folder-detail-title-' + currentFolder.id}>
                    <button
                      type="button"
                      className="notes-folder-detail-rename"
                      aria-label={'Rename folder ' + currentFolder.name}
                      title="Rename folder"
                      onClick={() => props.onFolderAction('rename', currentFolder)}
                    >
                      <span>{currentFolder.name}</span><Pencil aria-hidden="true" />
                    </button>
                  </h2>
                  <p>{currentFolderNoteCount} {currentFolderNoteCount === 1 ? 'note' : 'notes'}</p>
                </div>
              </motion.section>
            )}
          </AnimatePresence>
        </div>
        {view.type !== 'deleted' && view.type !== 'tag' && view.type !== 'unfiled' && (
          <motion.section layout="position" className="notes-board-section" aria-label={currentFolder ? 'Subfolders' : 'Folders'}>
            <div className="notes-section-heading">
              <button type="button" aria-expanded={showFolders} onClick={() => setShowFolders(!showFolders)}><ChevronDown data-expanded={showFolders} /><h2>{currentFolder ? 'Subfolders' : 'Folders'}</h2></button>
              {showFolders && visibleFolders.length > 4 && <Button size="sm" variant="ghost" aria-expanded={allFolders} onClick={() => setAllFolders(!allFolders)}>{allFolders ? 'Show less' : 'See all'}</Button>}
            </div>
            <div className="notes-collapse" data-expanded={showFolders} inert={!showFolders}><div>
              {visibleFolders.length ? <div className="notes-folder-grid">{visibleFolders.slice(0, allFolders ? undefined : 4).map((folder) => (
                <FolderTile key={folder.id} folder={folder} count={folderCounts.get(folder.id) ?? 0} manual={sort === 'manual' && !search} receiving={receivingFolder === folder.id}
                  onOpen={() => { props.onView({ type: 'folder', id: folder.id }); setAllFolders(false) }}
                  onAction={(action) => props.onFolderAction(action, folder)} onColor={(accent) => props.onFolderAppearance(folder.id, { accent })} />
              ))}</div> : <p className="notes-folder-empty">{search ? (currentFolder ? 'No matching subfolders.' : 'No matching folders.') : (currentFolder ? 'No subfolders yet.' : 'No folders here yet.')}</p>}
            </div></div>
          </motion.section>
        )}
        <LayoutGroup id="notes-paper-collection">
          {draggedNote && !pinned.length && view.type !== 'deleted' && <SectionDrop id="pinned" label="Drop to pin" floating><Pin /><span>Drop to pin</span></SectionDrop>}
          {pinned.length > 0 && (
            <SectionDrop id="pinned" label="Pinned notes">
              <div className="notes-section-heading"><button type="button" aria-expanded={showPinned} onClick={() => setShowPinned(!showPinned)}><ChevronDown data-expanded={showPinned} /><Pin /><h2>Pinned</h2></button></div>
              <div className="notes-collapse" data-expanded={showPinned} inert={!showPinned}><div>{renderNotes(pinned)}</div></div>
            </SectionDrop>
          )}
          <SectionDrop id="regular" label={sectionTitle}>
            <div className="notes-section-heading"><h2>{sectionTitle}</h2><span>{regular.length}</span></div>
            {regular.length ? renderNotes(regular) : !pinned.length && (
              <div className="notes-board-empty"><StickyNote /><h3>{search ? 'No matching notes' : view.type === 'deleted' ? 'Nothing deleted' : currentFolder ? 'This folder is empty' : 'Your notes live here'}</h3>
                {!search && view.type !== 'deleted' && <Button variant="outline" size="sm" onClick={props.onCreate}><Plus /> Create a note</Button>}
              </div>
            )}
          </SectionDrop>
        </LayoutGroup>
      </div>
      {typeof document !== 'undefined' && createPortal(
        <DragOverlay zIndex={80} style={{ pointerEvents: 'none' }} dropAnimation={reduce ? null : animateDrop}>
          {draggedNote ? <NotePaper note={draggedNote} dragging /> :
            draggedFolder ? <div className="notes-dragged-folder" data-accent={draggedFolder.accent}><FolderObject /><p>{draggedFolder.name}</p></div> : null}
        </DragOverlay>, document.body)}
    </DndContext>
    </MotionConfig>
  )
}

function RootDrop({ onClick, label = 'All notes' }: { onClick: () => void; label?: string }) {
  const { setNodeRef, isOver } = useDroppable({ id: 'root' })
  return <button type="button" ref={setNodeRef} data-drop={isOver} onClick={onClick}>{label}</button>
}

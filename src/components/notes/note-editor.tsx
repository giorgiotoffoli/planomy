'use client'

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import {
  Bold,
  CheckSquare,
  Code2,
  Heading1,
  Heading2,
  Heading3,
  Italic,
  Link2,
  List,
  ListOrdered,
  Minus,
  Plus,
  Quote,
  Redo2,
  Strikethrough,
  Table2,
  Underline as UnderlineIcon,
  Undo2,
  X,
} from 'lucide-react'
import StarterKit from '@tiptap/starter-kit'
import { TableKit } from '@tiptap/extension-table'
import { TaskItem, TaskList } from '@tiptap/extension-list'
import { EditorContent, useEditor, type JSONContent } from '@tiptap/react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover'
import type { PlainNote, PlainTag } from './notes-utils'
import { fullDateLabel } from './notes-utils'

type SaveState = 'idle' | 'saving' | 'saved' | 'error'

type NoteEditorProps = {
  note: PlainNote
  tags: PlainTag[]
  attachedTagIds: string[]
  saveState: SaveState
  readOnly: boolean
  focusOnMount?: boolean
  actionsSlot?: ReactNode
  onTitleChange: (noteId: string, title: string) => void
  onContentChange: (noteId: string, content: JSONContent) => void
  onAddTag: (tagId: string) => Promise<void>
  onRemoveTag: (tagId: string) => Promise<void>
  onCreateTag: (name: string) => Promise<PlainTag | null>
  onFlushSave: (noteId: string) => Promise<boolean>
  onRetrySave: () => void
}

type ToolbarState = {
  bold: boolean
  italic: boolean
  underline: boolean
  strike: boolean
  bulletList: boolean
  orderedList: boolean
  taskList: boolean
  blockquote: boolean
  codeBlock: boolean
  heading1: boolean
  heading2: boolean
  heading3: boolean
  table: boolean
  canUndo: boolean
  canRedo: boolean
}

const EMPTY_TOOLBAR_STATE: ToolbarState = {
  bold: false,
  italic: false,
  underline: false,
  strike: false,
  bulletList: false,
  orderedList: false,
  taskList: false,
  blockquote: false,
  codeBlock: false,
  heading1: false,
  heading2: false,
  heading3: false,
  table: false,
  canUndo: false,
  canRedo: false,
}

function safeLink(value: string) {
  const trimmed = value.trim()
  if (!trimmed) return null
  const withProtocol = /^(https?:|mailto:)/i.test(trimmed)
    ? trimmed
    : `https://${trimmed}`
  try {
    const url = new URL(withProtocol)
    if (url.protocol !== 'https:' && url.protocol !== 'http:' && url.protocol !== 'mailto:') {
      return null
    }
    return url.toString()
  } catch {
    return null
  }
}

function ToolButton({
  label,
  active,
  disabled,
  children,
  onClick,
}: {
  label: string
  active?: boolean
  disabled?: boolean
  children: ReactNode
  onClick: () => void
}) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-sm"
      aria-label={label}
      aria-pressed={active}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className={active ? 'bg-surface-active text-foreground' : 'text-text-secondary'}
    >
      {children}
    </Button>
  )
}

export function NoteEditor({
  note,
  tags,
  attachedTagIds,
  saveState,
  readOnly,
  focusOnMount = false,
  actionsSlot,
  onTitleChange,
  onContentChange,
  onAddTag,
  onRemoveTag,
  onCreateTag,
  onFlushSave,
  onRetrySave,
}: NoteEditorProps) {
  const titleInputRef = useRef<HTMLTextAreaElement | null>(null)
  const [toolbar, setToolbar] = useState(EMPTY_TOOLBAR_STATE)
  const [linkOpen, setLinkOpen] = useState(false)
  const [linkValue, setLinkValue] = useState('')
  const [tagOpen, setTagOpen] = useState(false)
  const [tagValue, setTagValue] = useState('')
  const [tagBusy, setTagBusy] = useState(false)

  const editor = useEditor(
    {
      extensions: [
        StarterKit.configure({
          link: { openOnClick: false, autolink: true, defaultProtocol: 'https' },
          heading: { levels: [1, 2, 3] },
        }),
        TableKit.configure({
          table: {
            resizable: true,
            cellMinWidth: 112,
            handleWidth: 8,
          },
        }),
        TaskList,
        TaskItem.configure({ nested: true }),
      ],
      content: note.content,
      editable: !readOnly,
      immediatelyRender: false,
      editorProps: {
        attributes: {
          class: 'tiptap notes-tiptap min-h-[42vh] outline-none sm:min-h-[48vh]',
          'aria-label': 'Note content',
          spellcheck: 'true',
        },
      },
      onUpdate: ({ editor: activeEditor }) => {
        onContentChange(note.id, activeEditor.getJSON())
      },
      onBlur: () => {
        void onFlushSave(note.id)
      },
      onSelectionUpdate: ({ editor: activeEditor }) => {
        setToolbar({
          bold: activeEditor.isActive('bold'),
          italic: activeEditor.isActive('italic'),
          underline: activeEditor.isActive('underline'),
          strike: activeEditor.isActive('strike'),
          bulletList: activeEditor.isActive('bulletList'),
          orderedList: activeEditor.isActive('orderedList'),
          taskList: activeEditor.isActive('taskList'),
          blockquote: activeEditor.isActive('blockquote'),
          codeBlock: activeEditor.isActive('codeBlock'),
          heading1: activeEditor.isActive('heading', { level: 1 }),
          heading2: activeEditor.isActive('heading', { level: 2 }),
          heading3: activeEditor.isActive('heading', { level: 3 }),
          table: activeEditor.isActive('table'),
          canUndo: activeEditor.can().undo(),
          canRedo: activeEditor.can().redo(),
        })
      },
    },
    [],
  )

  useEffect(() => {
    if (!editor || !focusOnMount) return
    const frame = window.requestAnimationFrame(() => {
      const titleInput = titleInputRef.current
      if (!titleInput) return
      titleInput.focus({ preventScroll: true })
      if (titleInput.value === 'Untitled') titleInput.select()
    })
    return () => window.cancelAnimationFrame(frame)
  }, [editor, focusOnMount])

  useLayoutEffect(() => {
    const titleInput = titleInputRef.current
    if (!titleInput) return

    titleInput.style.height = 'auto'
    titleInput.style.height = `${titleInput.scrollHeight}px`
  }, [note.title])

  useEffect(() => {
    if (!editor) return
    editor.setEditable(!readOnly, false)
  }, [editor, readOnly])

  const attachedTags = useMemo(
    () => tags.filter((tag) => attachedTagIds.includes(tag.id)),
    [attachedTagIds, tags],
  )
  const availableTags = tags.filter((tag) => !attachedTagIds.includes(tag.id))
  const hasLinkAtSelection = Boolean(editor?.getAttributes('link').href)

  function openLinkDialog() {
    const currentHref = editor?.getAttributes('link').href
    setLinkValue(typeof currentHref === 'string' ? currentHref : '')
    setLinkOpen(true)
  }

  function applyLink(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!editor) return
    if (!linkValue.trim()) {
      editor.chain().focus().extendMarkRange('link').unsetLink().run()
      setLinkOpen(false)
      return
    }
    const href = safeLink(linkValue)
    if (!href) return
    editor.chain().focus().extendMarkRange('link').setLink({ href }).run()
    setLinkOpen(false)
  }

  async function createTag(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const name = tagValue.trim()
    if (!name || tagBusy) return
    setTagBusy(true)
    try {
      const created = await onCreateTag(name)
      if (created) {
        await onAddTag(created.id)
        setTagValue('')
        setTagOpen(false)
      }
    } finally {
      setTagBusy(false)
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-background">
      <header className="flex h-12 min-h-12 items-center justify-between border-b border-border-subtle px-3 sm:px-5">
        <div className="flex min-w-0 items-center gap-2">
          <p aria-live="polite" className="truncate text-xs text-text-tertiary" title={fullDateLabel(note.updated_at)}>
            {saveState === 'saving' ? 'Saving…' : null}
            {saveState === 'saved' ? 'Saved' : null}
            {saveState === 'idle' ? `Edited ${fullDateLabel(note.updated_at)}` : null}
            {saveState === 'error' ? 'Save failed' : null}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {actionsSlot}
        </div>
      </header>

      {saveState === 'error' ? (
        <div className="flex items-center justify-center gap-3 border-b border-destructive/20 bg-destructive/5 px-5 py-2 text-xs text-destructive">
          <span>Your latest edits are kept in this tab.</span>
          <Button type="button" variant="ghost" size="sm" className="h-7 text-destructive hover:text-destructive" onClick={onRetrySave}>Retry save</Button>
        </div>
      ) : null}

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-[850px] px-6 pb-24 pt-8 sm:px-10 sm:pt-11 lg:px-14">
          <textarea
            ref={titleInputRef}
            value={note.title}
            onChange={(event) => onTitleChange(note.id, event.target.value)}
            onBlur={() => void onFlushSave(note.id)}
            readOnly={readOnly}
            aria-label="Note title"
            placeholder="Untitled"
            rows={1}
            wrap="soft"
            onKeyDown={(event) => {
              if (event.key !== 'Tab' || event.shiftKey || readOnly) return
              event.preventDefault()
              editor?.chain().focus('start').run()
            }}
            className="notes-title-input block w-full border-0 bg-transparent px-0 py-1 font-heading text-text-primary shadow-none focus-visible:outline-none focus-visible:ring-0"
          />

          <div className="mt-3 flex min-h-7 flex-wrap items-center gap-x-2 gap-y-2 text-xs text-text-tertiary">
            <span>{fullDateLabel(note.updated_at)}</span>
            {attachedTags.map((tag) => (
              <span
                key={tag.id}
                className="inline-flex h-6 items-center gap-1 rounded-full bg-accent-soft px-2.5 text-text-secondary"
              >
                <span>{tag.name}</span>
                {!readOnly ? (
                  <button
                    type="button"
                    aria-label={`Remove ${tag.name} tag`}
                    onClick={() => void onRemoveTag(tag.id)}
                    className="rounded-full p-0.5 hover:bg-surface-active focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <X className="size-3" />
                  </button>
                ) : null}
              </span>
            ))}
            {!readOnly ? (
              <Popover open={tagOpen} onOpenChange={setTagOpen}>
                <PopoverTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label="Add a tag"
                    title="Add a tag"
                    className="size-6 rounded-full text-text-tertiary"
                  >
                    <Plus className="size-3.5" />
                  </Button>
                </PopoverTrigger>
                <PopoverContent align="start" className="w-64 p-2">
                  <p className="px-2 pb-1 pt-1 text-xs font-medium text-text-secondary">Tags</p>
                  {availableTags.length ? (
                    <div className="max-h-40 overflow-y-auto">
                      {availableTags.map((tag) => (
                        <button
                          key={tag.id}
                          type="button"
                          onClick={async () => {
                            await onAddTag(tag.id)
                            setTagOpen(false)
                          }}
                          className="flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-sm hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          <span className="size-1.5 rounded-full bg-primary" />
                          {tag.name}
                        </button>
                      ))}
                    </div>
                  ) : (
                    <p className="px-2 py-2 text-xs text-text-tertiary">No other tags yet.</p>
                  )}
                  <form onSubmit={createTag} className="mt-2 flex gap-2 border-t border-border-subtle pt-2">
                    <Input
                      value={tagValue}
                      onChange={(event) => setTagValue(event.target.value)}
                      placeholder="New tag"
                      aria-label="New tag name"
                      className="h-8"
                    />
                    <Button type="submit" size="icon-sm" aria-label="Create tag" disabled={!tagValue.trim() || tagBusy}>
                      <Plus />
                    </Button>
                  </form>
                </PopoverContent>
              </Popover>
            ) : null}
          </div>

          <div className="mt-8 border-y border-border-subtle py-2 sm:mt-10">
            <div className="flex items-center gap-1 overflow-x-auto" role="toolbar" aria-label="Text formatting">
              <div className="flex shrink-0 items-center gap-0.5">
                <ToolButton label="Undo" disabled={!toolbar.canUndo || readOnly} onClick={() => editor?.chain().focus().undo().run()}><Undo2 /></ToolButton>
                <ToolButton label="Redo" disabled={!toolbar.canRedo || readOnly} onClick={() => editor?.chain().focus().redo().run()}><Redo2 /></ToolButton>
              </div>
              <span aria-hidden="true" className="mx-1 h-5 w-px shrink-0 bg-border-strong" />
              <div className="flex shrink-0 items-center gap-0.5">
                <ToolButton label="Heading 1" active={toolbar.heading1} disabled={readOnly} onClick={() => editor?.chain().focus().toggleHeading({ level: 1 }).run()}><Heading1 /></ToolButton>
                <ToolButton label="Heading 2" active={toolbar.heading2} disabled={readOnly} onClick={() => editor?.chain().focus().toggleHeading({ level: 2 }).run()}><Heading2 /></ToolButton>
                <ToolButton label="Heading 3" active={toolbar.heading3} disabled={readOnly} onClick={() => editor?.chain().focus().toggleHeading({ level: 3 }).run()}><Heading3 /></ToolButton>
              </div>
              <span aria-hidden="true" className="mx-1 h-5 w-px shrink-0 bg-border-strong" />
              <div className="flex shrink-0 items-center gap-0.5">
                <ToolButton label="Bold" active={toolbar.bold} disabled={readOnly} onClick={() => editor?.chain().focus().toggleBold().run()}><Bold /></ToolButton>
                <ToolButton label="Italic" active={toolbar.italic} disabled={readOnly} onClick={() => editor?.chain().focus().toggleItalic().run()}><Italic /></ToolButton>
                <ToolButton label="Underline" active={toolbar.underline} disabled={readOnly} onClick={() => editor?.chain().focus().toggleUnderline().run()}><UnderlineIcon /></ToolButton>
                <ToolButton label="Strikethrough" active={toolbar.strike} disabled={readOnly} onClick={() => editor?.chain().focus().toggleStrike().run()}><Strikethrough /></ToolButton>
              </div>
              <span aria-hidden="true" className="mx-1 h-5 w-px shrink-0 bg-border-strong" />
              <div className="flex shrink-0 items-center gap-0.5">
                <ToolButton label="Bulleted list" active={toolbar.bulletList} disabled={readOnly} onClick={() => editor?.chain().focus().toggleBulletList().run()}><List /></ToolButton>
                <ToolButton label="Numbered list" active={toolbar.orderedList} disabled={readOnly} onClick={() => editor?.chain().focus().toggleOrderedList().run()}><ListOrdered /></ToolButton>
                <ToolButton label="Checklist" active={toolbar.taskList} disabled={readOnly} onClick={() => editor?.chain().focus().toggleTaskList().run()}><CheckSquare /></ToolButton>
                <ToolButton label="Blockquote" active={toolbar.blockquote} disabled={readOnly} onClick={() => editor?.chain().focus().toggleBlockquote().run()}><Quote /></ToolButton>
                <ToolButton label="Code block" active={toolbar.codeBlock} disabled={readOnly} onClick={() => editor?.chain().focus().toggleCodeBlock().run()}><Code2 /></ToolButton>
              </div>
              <span aria-hidden="true" className="mx-1 h-5 w-px shrink-0 bg-border-strong" />
              <div className="flex shrink-0 items-center gap-0.5">
                <ToolButton label="Add link" disabled={readOnly} onClick={openLinkDialog}><Link2 /></ToolButton>
                <ToolButton label="Insert table" disabled={readOnly} onClick={() => editor?.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()}><Table2 /></ToolButton>
                {toolbar.table && !readOnly ? (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        aria-label="Table tools"
                        title="Table tools"
                        className="h-8 shrink-0 px-2 text-xs text-text-secondary"
                      >
                        Table tools
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="start" className="min-w-48">
                      <DropdownMenuItem onSelect={() => editor?.chain().focus().addRowBefore().run()}>
                        Add row above
                      </DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => editor?.chain().focus().addRowAfter().run()}>
                        Add row below
                      </DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => editor?.chain().focus().deleteRow().run()}>
                        Delete row
                      </DropdownMenuItem>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem onSelect={() => editor?.chain().focus().addColumnBefore().run()}>
                        Add column before
                      </DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => editor?.chain().focus().addColumnAfter().run()}>
                        Add column after
                      </DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => editor?.chain().focus().deleteColumn().run()}>
                        Delete column
                      </DropdownMenuItem>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem onSelect={() => editor?.chain().focus().toggleHeaderRow().run()}>
                        Toggle header row
                      </DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => editor?.chain().focus().mergeOrSplit().run()}>
                        Merge or split cells
                      </DropdownMenuItem>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem
                        variant="destructive"
                        onSelect={() => editor?.chain().focus().deleteTable().run()}
                      >
                        Delete table
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                ) : null}
                <ToolButton label="Horizontal divider" disabled={readOnly} onClick={() => editor?.chain().focus().setHorizontalRule().run()}><Minus /></ToolButton>
              </div>
            </div>
          </div>

          <div className="notes-editor mt-5 text-[1rem] leading-[1.85] text-text-primary sm:text-[1.05rem]">
            {editor ? <EditorContent editor={editor} /> : null}
          </div>

          {readOnly ? (
            <p className="mt-10 text-sm text-text-tertiary">
              This note is in Recently Deleted. Restore it to keep editing.
            </p>
          ) : null}
        </div>
      </div>

      <Dialog open={linkOpen} onOpenChange={setLinkOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Add a link</DialogTitle>
            <DialogDescription>Enter a web address or email link for the selected text.</DialogDescription>
          </DialogHeader>
          <form onSubmit={applyLink} className="space-y-4">
            <Input
              value={linkValue}
              onChange={(event) => setLinkValue(event.target.value)}
              placeholder="https://example.com"
              aria-label="Link address"
              autoFocus
            />
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setLinkOpen(false)}>Cancel</Button>
              {hasLinkAtSelection ? (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    editor?.chain().focus().extendMarkRange('link').unsetLink().run()
                    setLinkOpen(false)
                  }}
                >
                  Remove link
                </Button>
              ) : null}
              <Button type="submit" disabled={!safeLink(linkValue)}>Apply link</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  )
}

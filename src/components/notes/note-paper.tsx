import { Folder, Pin } from 'lucide-react'
import { memo, type ReactNode, type Ref } from 'react'
import type { JSONContent } from '@tiptap/react'
import { modifiedLabel, notePlainText, type PlainNote } from './notes-utils'

function PreviewNode({ node, depth = 0 }: { node: JSONContent; depth?: number }) {
  if (depth > 8) return null
  if (node.type === 'text') {
    return (node.marks ?? []).reduce<ReactNode>((child, mark) => {
      if (mark.type === 'bold') return <strong>{child}</strong>
      if (mark.type === 'italic') return <em>{child}</em>
      if (mark.type === 'strike') return <s>{child}</s>
      if (mark.type === 'code') return <code>{child}</code>
      if (mark.type === 'underline' || mark.type === 'link') return <u>{child}</u>
      return child
    }, node.text?.slice(0, 420))
  }
  const children = node.content?.slice(0, 8).map((child, index) => <PreviewNode key={index} node={child} depth={depth + 1} />)
  switch (node.type) {
    case 'heading': return <p><strong>{children}</strong></p>
    case 'taskItem': return <li className="notes-preview-task"><span aria-hidden="true">{node.attrs?.checked ? '☑' : '☐'}</span><span>{children}</span></li>
    case 'taskList': return <ul>{children}</ul>
    case 'bulletList': return <ul className="list-disc pl-4">{children}</ul>
    case 'orderedList': return <ol className="list-decimal pl-4">{children}</ol>
    case 'listItem': return <li>{children}</li>
    case 'blockquote': return <blockquote className="border-l-2 border-current pl-2">{children}</blockquote>
    case 'codeBlock': return <pre>{children}</pre>
    case 'hardBreak': return <br />
    case 'horizontalRule': return <hr />
    case 'table': return <p>{notePlainText(node).slice(0, 160)}</p>
    case 'paragraph': return <p>{children}</p>
    default: return <>{children}</>
  }
}

const NotePreview = memo(function NotePreview({ content }: { content: JSONContent }) {
  return <div className="notes-paper-preview"><PreviewNode node={content} /></div>
})

function Paper({ note, folder }: { note: PlainNote; folder?: string }) {
  return (
    <>
      <div className="notes-paper-title">
        <h3>{note.title.trim() || 'Untitled'}</h3>
        {note.pinned && <span className="notes-paper-pin" aria-hidden="true"><Pin /></span>}
      </div>
      <NotePreview content={note.content} />
      <div className="notes-paper-meta"><time dateTime={note.deleted_at ?? note.updated_at}>{modifiedLabel(note.deleted_at ?? note.updated_at)}</time>{folder && <span><Folder />{folder}</span>}</div>
    </>
  )
}

export function NotePaper({ note, folder, paperRef, children, actions, dragging }: {
  note: PlainNote
  folder?: string
  paperRef?: Ref<HTMLDivElement>
  children?: ReactNode
  dragging?: boolean
  actions?: ReactNode
}) {
  return (
    <div ref={paperRef} className={dragging ? 'notes-paper notes-dragged-paper' : 'notes-paper'} data-accent={note.accent}>
      {children}
      <div className="notes-paper-open"><Paper note={note} folder={folder} /></div>
      {actions}
    </div>
  )
}

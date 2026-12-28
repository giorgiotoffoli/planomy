'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { ArrowUpRight, Pin } from 'lucide-react'
import { toast } from 'sonner'
import { useE2EE } from '@/components/e2ee/e2ee-provider'
import { getRecentNotes, setNotePinned } from '@/components/notes/actions'
import { NotePaper } from '@/components/notes/note-paper'
import { decodeNoteValue, parseNoteDocument, type PlainNote } from '@/components/notes/notes-utils'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { decryptString } from '@/lib/crypto/e2ee'

export function RecentNotes() {
  const { masterKey } = useE2EE()
  const [notes, setNotes] = useState<PlainNote[] | 'error' | null>(null)
  const [saving, setSaving] = useState(false)
  const updating = useRef(false)

  const load = useCallback(async () => {
    if (!masterKey) return []
    const rows = await getRecentNotes()
    return Promise.all(rows.map(async note => {
      const [title, body] = await Promise.all([
        decryptString(note.title, masterKey).then(decodeNoteValue),
        decryptString(note.content, masterKey).then(decodeNoteValue),
      ])
      return { ...note, title, content: parseNoteDocument(body) }
    }))
  }, [masterKey])

  useEffect(() => {
    let active = true
    void load().then(result => {
      if (active) setNotes(result)
    }).catch(() => {
      if (active) setNotes('error')
    })
    return () => { active = false }
  }, [load])

  async function togglePin(note: PlainNote) {
    if (updating.current) return
    updating.current = true
    setSaving(true)
    try {
      await setNotePinned(note.id, !note.pinned)
      setNotes(await load())
    } catch {
      toast.error('The pin could not be refreshed.')
    } finally {
      updating.current = false
      setSaving(false)
    }
  }

  if (Array.isArray(notes) && !notes.length) return null

  return (
    <section aria-labelledby="home-recent-notes" className="hidden sm:block">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 id="home-recent-notes" className="text-base font-semibold">Notes</h2>
        <Link href="/notes" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
          All notes <ArrowUpRight className="size-3.5" aria-hidden="true" />
        </Link>
      </div>
      {!notes ? <Skeleton className="h-20 w-full rounded-xl" /> :
        notes === 'error' ? <p className="text-sm text-muted-foreground">Notes are unavailable.</p> : (
          <div className="notes-paper-grid" data-layout="list">
            {notes.map(note => {
              const title = note.title.trim() || 'Untitled'
              return (
                <article key={note.id} className="notes-paper-cell" data-dragging={false}>
                  <NotePaper note={note} actions={
                    <div className="notes-object-actions">
                      <Button type="button" variant="ghost" size="icon-sm" aria-label={(note.pinned ? 'Unpin ' : 'Pin ') + title}
                        aria-pressed={note.pinned} disabled={saving} onClick={() => void togglePin(note)}>
                        <Pin className={note.pinned ? 'fill-current text-primary' : ''} aria-hidden="true" />
                      </Button>
                    </div>
                  }>
                    <Link href={'/notes?note=' + encodeURIComponent(note.id)} className="notes-paper-trigger" aria-label={'Open ' + title} />
                  </NotePaper>
                </article>
              )
            })}
          </div>
        )}
    </section>
  )
}

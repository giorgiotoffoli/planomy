'use client'

import { useCallback, useEffect, useRef, useState, useTransition, type CSSProperties, type PointerEvent } from 'react'
import Link from 'next/link'
import { ArrowUpRight } from 'lucide-react'
import { useE2EE } from '@/components/e2ee/e2ee-provider'
import { getRecentNotes } from '@/components/notes/actions'
import { NotePaper } from '@/components/notes/note-paper'
import { decodeNoteValue, EMPTY_NOTE_DOCUMENT, parseNoteDocument, type PlainNote } from '@/components/notes/notes-utils'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { decryptString } from '@/lib/crypto/e2ee'
import styles from './recent-notes.module.css'

const refreshInterval = 30_000

async function loadRecentNotes(masterKey: Uint8Array): Promise<PlainNote[]> {
  const rows = await getRecentNotes()

  return Promise.all(rows.reverse().map(async note => {
    const [title, body] = await Promise.allSettled([
      decryptString(note.title, masterKey).then(decodeNoteValue),
      decryptString(note.content, masterKey).then(decodeNoteValue),
    ])

    return {
      ...note,
      title: title.status === 'fulfilled' ? title.value.trim() || 'Untitled' : 'Unavailable note',
      content: body.status === 'fulfilled' ? parseNoteDocument(body.value) : EMPTY_NOTE_DOCUMENT,
    }
  }))
}

export function RecentNotes({ onCreate }: { onCreate: () => Promise<boolean> }) {
  const { masterKey, isRestoring } = useE2EE()
  const [drawerOpen, setDrawerOpen] = useState(true)
  const [drawerOpening, setDrawerOpening] = useState(false)
  const [fileRowHeight, setFileRowHeight] = useState(2)
  const [result, setResult] = useState<{
    key: Uint8Array
    notes: PlainNote[] | 'error'
  }>()
  const [creating, startCreating] = useTransition()
  const notes = result?.key === masterKey ? result.notes : undefined
  const openHeight = Array.isArray(notes) && notes.length
    ? 2.875 + (notes.length - 1) * fileRowHeight + 4.5
    : 6.375

  function toggleDrawer() {
    const nextOpen = !drawerOpen
    setDrawerOpen(nextOpen)
    setDrawerOpening(nextOpen && !window.matchMedia('(prefers-reduced-motion: reduce)').matches)
  }

  useEffect(() => {
    const coarsePointer = window.matchMedia('(pointer: coarse)')
    const update = () => setFileRowHeight(coarsePointer.matches ? 2.75 : 2)
    update()
    coarsePointer.addEventListener('change', update)
    return () => coarsePointer.removeEventListener('change', update)
  }, [])

  useEffect(() => {
    if (!masterKey) return
    const key = masterKey
    let active = true
    let loading = false

    async function refresh() {
      if (document.hidden || loading) return
      loading = true
      try {
        const notes = await loadRecentNotes(key)
        if (active) setResult({ key, notes })
      } catch {
        if (active) setResult({ key, notes: 'error' })
      } finally {
        loading = false
      }
    }

    void refresh()
    const timer = window.setInterval(refresh, refreshInterval)
    window.addEventListener('focus', refresh)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      active = false
      window.clearInterval(timer)
      window.removeEventListener('focus', refresh)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [masterKey])

  return (
    <section aria-labelledby="home-recent-notes" className={styles.section}>
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 id="home-recent-notes" className="text-base font-semibold">Notes</h2>
        <Link href="/notes" className={styles.allNotes}>
          All notes <ArrowUpRight className="size-3.5" aria-hidden="true" />
        </Link>
      </div>
      <div
        id="home-recent-notes-drawer"
        className={styles.drawer}
        data-open={drawerOpen}
        data-opening={drawerOpening || undefined}
        style={{ '--drawer-open-height': openHeight + 'rem', '--drawer-opening-offset': Math.max(0, openHeight - 2.5) * 0.8 + 'rem' } as CSSProperties}
        onTransitionEnd={event => {
          if (event.target === event.currentTarget && event.propertyName === 'height') setDrawerOpening(false)
        }}
      >
        <div className={styles.cabinetScene}>
          <div className={styles.drawerContent}>
            {Array.isArray(notes) && notes.length ? (
              <NoteDeck notes={notes} />
            ) : (
              <div className={styles.empty}>
                {!masterKey && !isRestoring ? <p role="status">Notes are locked.</p> :
                  notes === 'error' ? <p role="status">Notes are unavailable.</p> :
                    notes === undefined ? (
                      <div role="status" aria-label="Loading notes" className="w-full px-3">
                        <Skeleton className={styles.skeleton} />
                      </div>
                    ) : (
                      <Button type="button" variant="outline" size="sm" disabled={creating}
                        onClick={() => startCreating(async () => { await onCreate() })}>
                        {creating ? 'Creating note…' : 'Create note'}
                      </Button>
                    )}
              </div>
            )}
          </div>
          <TooltipProvider delayDuration={450}>
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  className={styles.drawerFront}
                  aria-label={drawerOpen ? 'Close recent notes drawer' : 'Open recent notes drawer'}
                  aria-expanded={drawerOpen}
                  aria-controls="home-recent-notes-drawer"
                  onClick={toggleDrawer}
                >
                  <span className={styles.handleCavity} />
                </button>
              </TooltipTrigger>
              <TooltipContent side="top" sideOffset={7}>
                {drawerOpen ? 'Close drawer' : 'Open drawer'}
              </TooltipContent>
            </Tooltip>
          </TooltipProvider>
        </div>
      </div>
    </section>
  )
}

function NoteDeck({ notes }: { notes: PlainNote[] }) {
  const [selection, setSelection] = useState<{ id: string; direction: number }>()
  const list = useRef<HTMLUListElement>(null)
  const drag = useRef<{ id: number; x: number; y: number; horizontal: boolean } | null>(null)
  const skipClick = useRef(false)
  const selected = notes.findIndex(note => note.id === selection?.id)
  const frontIndex = selected < 0 ? notes.length - 1 : selected
  const deck = notes.slice(frontIndex + 1).concat(notes.slice(0, frontIndex + 1))

  const browse = useCallback((direction: number) => {
    const nextIndex = (frontIndex - direction + notes.length) % notes.length
    const id = notes[nextIndex].id
    setSelection({ id, direction })
    return id
  }, [frontIndex, notes])

  // Trackpad momentum belongs to the same gesture, even after the front note changes.
  const wheel = useRef({ time: 0, distance: 0, browsed: false })
  useEffect(() => {
    const element = list.current
    if (!element || notes.length < 2) return

    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey || Math.abs(event.deltaX) <= Math.abs(event.deltaY)) return
      event.preventDefault()
      if (event.timeStamp - wheel.current.time > 180) {
        wheel.current = { time: 0, distance: 0, browsed: false }
      }
      wheel.current.time = event.timeStamp
      if (wheel.current.browsed) return
      const scale = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? element.clientWidth : 1
      wheel.current.distance += event.deltaX * scale
      if (Math.abs(wheel.current.distance) < 36) return
      wheel.current.browsed = true
      browse(Math.sign(wheel.current.distance))
    }

    element.addEventListener('wheel', onWheel, { passive: false })
    return () => element.removeEventListener('wheel', onWheel)
  }, [browse, notes.length])

  function finishSwipe(event: PointerEvent<HTMLUListElement>, commit: boolean) {
    const start = drag.current
    if (!start || start.id !== event.pointerId) return
    drag.current = null
    event.currentTarget.style.removeProperty('--swipe-offset')
    const distance = start.x - event.clientX
    if (commit && start.horizontal && Math.abs(distance) >= 36) browse(Math.sign(distance))
  }

  return (
    <ul
      ref={list}
      role="list"
      className={styles.files}
      data-browsable={notes.length > 1}
      onPointerDown={event => {
        if (!event.isPrimary || event.button !== 0) return
        skipClick.current = false
        if (notes.length < 2) return
        drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, horizontal: false }
      }}
      onPointerMove={event => {
        const start = drag.current
        if (!start || start.id !== event.pointerId) return
        const x = event.clientX - start.x
        const y = event.clientY - start.y
        if (!start.horizontal) {
          if (Math.abs(y) > 8 && Math.abs(y) >= Math.abs(x)) {
            drag.current = null
            return
          }
          if (Math.abs(x) <= 8) return
          start.horizontal = true
          event.currentTarget.setPointerCapture(event.pointerId)
        }

        skipClick.current = true
        event.currentTarget.style.setProperty('--swipe-offset', Math.max(-24, Math.min(24, x / 2)) + 'px')
      }}
      onPointerLeave={event => {
        if (!event.currentTarget.hasPointerCapture(event.pointerId)) finishSwipe(event, false)
      }}
      onPointerUp={event => finishSwipe(event, true)}
      onPointerCancel={event => finishSwipe(event, false)}
      onClickCapture={event => {
        if (event.detail === 0 || !skipClick.current) return
        event.preventDefault()
        event.stopPropagation()
        skipClick.current = false
      }}
      onKeyDown={event => {
        if (notes.length < 2 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
        event.preventDefault()
        const id = browse(event.key === 'ArrowRight' ? 1 : -1)
        requestAnimationFrame(() => {
          document.getElementById('today-note-' + id)?.closest('a')?.focus({ preventScroll: true })
        })
      }}
    >
      {deck.map((note, index) => {
        const front = index === deck.length - 1
        return (
          <li key={note.id} className={styles.file} style={{
            '--stack-index': index + 1,
            '--paper-opening-delay': Math.min(index * 40, 120) + 'ms',
            '--paper-opening-duration': Math.min(180 + index * 40, 300) + 'ms',
          } as CSSProperties} data-front={front || undefined} data-arriving={front && selected >= 0 ? selection?.direction : undefined}>
            <NotePaper note={note} />
            <Link
              id={'today-note-' + note.id}
              href={'/notes?note=' + encodeURIComponent(note.id)}
              aria-label={'Open ' + (note.title.trim() || 'Untitled')}
              className={styles.noteLink}
              draggable={false}
              onNavigate={() => {
                if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
                document.getElementById('today-note-' + note.id)?.closest('li')?.querySelector('.notes-paper')?.animate(
                  { transform: 'translateY(-9px)' },
                  { duration: 150, easing: 'ease-out' },
                )
              }}
            />
          </li>
        )
      })}
    </ul>
  )
}

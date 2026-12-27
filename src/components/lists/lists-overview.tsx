'use client'

import { useDroppable } from '@dnd-kit/core'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { ArrowUpRight, Inbox, MoreHorizontal, Plus } from 'lucide-react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'
import CreateListDialog from './create-list/create-list-dialog'
import { DeleteListButton } from './delete-list/delete-list-button'
import { ListColorMenu } from './list-color-menu'
import { ListEmoji } from './list-emoji'
import { RenameListButton } from './rename-list/rename-list-button'
import { LISTS_CHANGED, listMutationFromEvent } from './mutations'
import { TASKS_CHANGED, TASK_ORGANIZATION_CHANGED } from '@/components/tasks/mutations'
import { decryptString } from '@/lib/crypto/e2ee'
import { useE2EE } from '@/components/e2ee/e2ee-provider'
import { listColorStyle } from '@/lib/list-colors'
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import type { List, TaskWithList } from '@/types'
import styles from './lists-experience.module.css'

type PlainList = List & { title: string; emoji: string | null }

function ListCardActions({ list, onColor }: { list: PlainList; onColor: (color: List['color']) => void }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" aria-label={list.title + ' actions'} title="List actions"><MoreHorizontal aria-hidden="true" /></button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <ListColorMenu listId={list.id} color={list.color} onChange={onColor} />
        <RenameListButton list={list} />
        <DeleteListButton list={list} />
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function ListCard({ list, count, preview, onChanged }: {
  list: PlainList
  count: number
  preview: string[]
  onChanged: (listId: string, color: List['color']) => void
}) {
  const reduceMotion = useReducedMotion()
  const { setNodeRef, isOver, active } = useDroppable({
    id: 'lists-overview:' + list.id,
    data: { kind: 'list-target', listId: list.id },
  })

  return (
    <motion.article ref={setNodeRef} layout={!reduceMotion} className={styles.listCard}
      data-over={isOver || undefined} data-dragging={Boolean(isOver && active?.data.current?.kind === 'task') || undefined}
      data-drop-ready={active?.data.current?.kind === 'task' || undefined}
      style={listColorStyle(list.color)}
      whileHover={reduceMotion ? undefined : { y: -3, rotate: 0.25 }}
      whileTap={reduceMotion ? undefined : { scale: 0.985 }}
      transition={{ type: 'spring', stiffness: 420, damping: 32 }}>
      <Link className={styles.cardLink} href={`/lists/${list.id}?view=${list.default_view ?? 'list'}`}
        aria-label={`Open ${list.title}, ${count} incomplete ${count === 1 ? 'task' : 'tasks'}`}>
        <span className={styles.cardTopline}>
          <span className={styles.listIcon}><ListEmoji emoji={list.emoji} className="text-2xl" /></span>
          <span className={styles.count}>{count}</span>
        </span>
        <span className={styles.cardTitle}>{list.title}</span>
        <span className={styles.preview}>
          {preview.length ? preview.map((title, index) => <span key={`${index}:${title}`}>{title}</span>) : <span>No open tasks</span>}
        </span>
        <ArrowUpRight className={styles.openIcon} aria-hidden="true" />
      </Link>
      <div className={styles.cardActions}>
        <ListCardActions list={list} onColor={color => onChanged(list.id, color)} />
      </div>
    </motion.article>
  )
}

function InboxCard({ count, preview }: { count: number; preview: string[] }) {
  const { setNodeRef, isOver, active } = useDroppable({
    id: 'lists-overview:inbox',
    data: { kind: 'list-target', listId: null },
  })

  return (
    <article ref={setNodeRef} className={styles.inboxCard} data-over={isOver || undefined}
      data-dragging={Boolean(isOver && active?.data.current?.kind === 'task') || undefined}
      data-drop-ready={active?.data.current?.kind === 'task' || undefined}>
      <Link className={styles.inboxLink} href="/inbox"
        aria-label={`Open Inbox, ${count} incomplete ${count === 1 ? 'task' : 'tasks'}`}>
        <span className={styles.inboxIcon}><Inbox aria-hidden="true" /></span>
        <span className={styles.inboxCopy}>
          <span className={styles.inboxTitle}>Inbox</span>
          <span className={styles.inboxPreview}>{preview.length ? preview.join('  ·  ') : 'A clear place for tasks without a list'}</span>
        </span>
        <span className={styles.inboxCount}>{count}</span>
        <ArrowUpRight className={styles.openIcon} aria-hidden="true" />
      </Link>
    </article>
  )
}

export default function ListsOverview({ lists: initialLists, tasks: initialTasks }: {
  lists: List[]
  tasks: TaskWithList[]
}) {
  const { masterKey } = useE2EE()
  const router = useRouter()
  const reduceMotion = useReducedMotion()
  const [lists, setLists] = useState<PlainList[]>([])
  const [tasks, setTasks] = useState<TaskWithList[]>([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    if (!masterKey) return
    let cancelled = false
    Promise.all([
      Promise.all(initialLists.map(async list => ({
        ...list,
        title: await decryptString(list.title, masterKey),
        emoji: list.emoji ? await decryptString(list.emoji, masterKey) : null,
      }))),
      Promise.all(initialTasks.map(async task => ({
        ...task,
        title: await decryptString(task.title, masterKey),
      }))),
    ]).then(([decryptedLists, decryptedTasks]) => {
      if (!cancelled) {
        setLists(decryptedLists)
        setTasks(decryptedTasks)
        setLoading(false)
      }
    }).catch(() => {
      if (!cancelled) { setLoading(false); toast.error('Your lists could not be opened.') }
    })
    return () => { cancelled = true }
  }, [initialLists, initialTasks, masterKey])

  useEffect(() => {
    const changed = (event: Event) => {
      const mutation = listMutationFromEvent(event)
      if (mutation?.color && mutation.listId) setLists(current => current.map(list =>
        list.id === mutation.listId ? { ...list, color: mutation.color! } : list))
      if (!mutation || !mutation.phase) router.refresh()
    }
    const tasksChanged = () => router.refresh()
    window.addEventListener(LISTS_CHANGED, changed)
    window.addEventListener(TASKS_CHANGED, tasksChanged)
    window.addEventListener(TASK_ORGANIZATION_CHANGED, tasksChanged)
    return () => {
      window.removeEventListener(LISTS_CHANGED, changed)
      window.removeEventListener(TASKS_CHANGED, tasksChanged)
      window.removeEventListener(TASK_ORGANIZATION_CHANGED, tasksChanged)
    }
  }, [router])

  const sortedLists = useMemo(() => [...lists].sort((a, b) => a.title.localeCompare(b.title)), [lists])
  const inboxTasks = tasks.filter(task => task.list_id === null && !task.completed)
  const countFor = (id: string) => tasks.reduce((count, task) => count + Number(task.list_id === id && !task.completed), 0)
  const previewFor = (id: string) => tasks.filter(task => task.list_id === id && !task.completed).slice(0, 2).map(task => task.title)

  return (
    <main className={styles.page}>
      <div className={styles.content}>
        <header className={styles.header}>
          <div><h1>Lists</h1><p>Your tasks, gathered by list.</p></div>
        </header>
        <section aria-labelledby="lists-inbox-heading" className={styles.inboxSection}>
          <h2 id="lists-inbox-heading">Inbox</h2>
          <InboxCard count={inboxTasks.length} preview={inboxTasks.slice(0, 2).map(task => task.title)} />
        </section>
        <section aria-labelledby="lists-collection-heading" className={styles.collection}>
          <div className={styles.collectionHeading}><h2 id="lists-collection-heading">Your lists</h2><span>{lists.length}</span></div>
          <div className={styles.grid}>
            <AnimatePresence initial={false}>
              {sortedLists.map(list => (
                <ListCard key={list.id} list={list} count={countFor(list.id)} preview={previewFor(list.id)}
                  onChanged={(listId, color) => setLists(current => current.map(item => item.id === listId ? { ...item, color } : item))} />
              ))}
              <motion.div key="new-list" layout={!reduceMotion} className={styles.newCard}
                whileHover={reduceMotion ? undefined : { y: -2 }} transition={{ type: 'spring', stiffness: 400, damping: 34 }}>
                <CreateListDialog onCreated={() => router.refresh()}>
                  <button type="button" className={styles.newCardButton}><span><Plus aria-hidden="true" /></span><strong>Create a list</strong></button>
                </CreateListDialog>
              </motion.div>
            </AnimatePresence>
          </div>
          {!loading && lists.length === 0 && (
            <p className={styles.empty}>Your organizers will live here. Create a list to give a task its place.</p>
          )}
        </section>
      </div>
    </main>
  )
}

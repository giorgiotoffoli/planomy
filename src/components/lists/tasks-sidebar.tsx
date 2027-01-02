'use client'

import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { ArrowDown, ArrowUp, Bell, CalendarDays, CircleCheck, Inbox, MoreHorizontal, Plus, X } from 'lucide-react'
import { toast } from 'sonner'
import { useE2EE } from '@/components/e2ee/e2ee-provider'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { encryptString } from '@/lib/crypto/e2ee'
import { DEFAULT_LIST_EMOJI } from '@/lib/list-emojis'
import { TASK_VIEWS, taskListHref, taskViewHref, type TaskView } from '@/lib/tasks-workspace'
import type { List } from '@/types'
import { createList, getTasksListOrder, saveTasksListOrder } from './actions'
import { DeleteListButton } from './delete-list/delete-list-button'
import { ListColorMenu } from './list-color-menu'
import { ListEmoji } from './list-emoji'
import { notifyListsChanged } from './mutations'
import { RenameListButton } from './rename-list/rename-list-button'
import styles from './tasks-workspace.module.css'

export const taskViews = {
  inbox: { title: 'Inbox', icon: Inbox, empty: 'Inbox is clear.' },
  upcoming: { title: 'Upcoming', icon: CalendarDays, empty: 'No overdue or upcoming tasks.' },
  reminders: { title: 'Reminders', icon: Bell, empty: 'No active reminders.' },
  completed: { title: 'Completed', icon: CircleCheck, empty: 'No completed tasks yet.' },
}

export function TasksSidebar({
  lists, activeList, activeView, counts, listCounts, collapsed, id,
}: {
  lists: List[]
  activeList: string | null
  activeView: TaskView
  counts: Record<TaskView, number>
  listCounts: Map<string, number>
  collapsed: boolean
  id: string
}) {
  const router = useRouter()
  const { masterKey } = useE2EE()
  const [creating, setCreating] = useState(false)
  const [name, setName] = useState('')
  const [saving, setSaving] = useState(false)
  const [order, setOrder] = useState<string[]>([])
  const [reordering, setReordering] = useState(false)
  const orderRequest = useRef(0)
  const orderPending = useRef(false)

  useEffect(() => {
    let cancelled = false
    function loadOrder() {
      if (orderPending.current || !navigator.onLine) return
      const request = ++orderRequest.current
      void getTasksListOrder().then(ids => {
        if (!cancelled && request === orderRequest.current) setOrder(ids)
      }).catch(() => {
        if (!cancelled && request === orderRequest.current) toast.error('List order could not be loaded.', { id: 'tasks-list-order' })
      })
    }
    loadOrder()
    window.addEventListener('online', loadOrder)
    window.addEventListener('focus', loadOrder)
    return () => {
      cancelled = true
      window.removeEventListener('online', loadOrder)
      window.removeEventListener('focus', loadOrder)
    }
  }, [])

  const rank = new Map(order.map((listId, index) => [listId, index]))
  const orderedLists = [...lists].sort((a, b) =>
    (rank.get(a.id) ?? Infinity) - (rank.get(b.id) ?? Infinity) || a.title.localeCompare(b.title))

  async function moveList(index: number, direction: -1 | 1) {
    const destination = index + direction
    if (orderPending.current || destination < 0 || destination >= orderedLists.length) return
    const previous = order
    const next = orderedLists.map(list => list.id)
    const [listId] = next.splice(index, 1)
    next.splice(destination, 0, listId)
    orderRequest.current++
    orderPending.current = true
    setReordering(true)
    setOrder(next)
    try {
      setOrder(await saveTasksListOrder(next))
    } catch {
      setOrder(previous)
      toast.error('List order could not be saved.')
    } finally {
      orderPending.current = false
      setReordering(false)
    }
  }

  async function addList(data: FormData) {
    const name = String(data.get('name') ?? '').trim()
    if (!name || !masterKey || saving) return
    setSaving(true)
    try {
      const [title, emoji] = await Promise.all([
        encryptString(name, masterKey),
        encryptString(DEFAULT_LIST_EMOJI, masterKey),
      ])
      const listId = await createList(title, emoji)
      setCreating(false)
      setName('')
      notifyListsChanged()
      router.push(taskListHref(listId, 'list'))
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'List could not be created.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <aside id={id} hidden={collapsed} className={styles.sidebar}>
      <nav aria-label="Task views">
        {TASK_VIEWS.map(view => {
          const { title, icon: Icon } = taskViews[view]
          return (
            <Link key={view} href={taskViewHref(view)} className={styles.viewLink}
              aria-current={!activeList && activeView === view ? 'page' : undefined}>
              <Icon aria-hidden="true" />
              <span>{title}</span>
              {view !== 'completed' && counts[view] > 0 && <small>{counts[view]}</small>}
            </Link>
          )
        })}
      </nav>

      <section aria-labelledby={`${id}-lists`} className={styles.myLists}>
        <div className={styles.sectionHeading}>
          <h2 id={`${id}-lists`}>My Lists</h2>
          <Button type="button" variant="ghost" size="icon-sm" aria-label={creating ? 'Cancel new list' : 'New list'}
            title={creating ? 'Cancel new list' : 'New list'} aria-expanded={creating} disabled={saving}
            onClick={() => setCreating(value => !value)}>
            {creating ? <X /> : <Plus />}
          </Button>
        </div>
        {creating && (
          <form action={addList} className={styles.addList} onKeyDown={event => {
            if (event.key === 'Escape' && !saving) setCreating(false)
          }}>
            <Input name="name" value={name} onChange={event => setName(event.target.value)} autoFocus aria-label="List name" placeholder="List name" autoComplete="off" required readOnly={saving} />
            <Button type="submit" size="sm" disabled={saving || !name.trim()}>Add</Button>
          </form>
        )}
        <ul className={styles.listItems}>
          {orderedLists.map((list, index) => {
            const selected = activeList === list.id
            const count = listCounts.get(list.id) ?? 0
            return (
              <li key={list.id} className={styles.listRow}>
                <Link href={taskListHref(list.id, list.default_view)} className={styles.viewLink}
                  aria-current={selected ? 'page' : undefined}>
                  <span className={styles.listIcon}><ListEmoji emoji={list.emoji} className="text-xs leading-none" /></span>
                  <span>{list.title}</span>
                  {count > 0 && <small>{count}</small>}
                </Link>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${list.title}`} className={styles.listMenu}>
                      <MoreHorizontal />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <ListColorMenu listId={list.id} color={list.color} />
                    <RenameListButton list={list} />
                    {orderedLists.length > 1 && (
                      <>
                        <DropdownMenuItem disabled={reordering || index === 0} onSelect={() => void moveList(index, -1)}>
                          <ArrowUp /> Move up
                        </DropdownMenuItem>
                        <DropdownMenuItem disabled={reordering || index === orderedLists.length - 1} onSelect={() => void moveList(index, 1)}>
                          <ArrowDown /> Move down
                        </DropdownMenuItem>
                        <DropdownMenuSeparator />
                      </>
                    )}
                    <DeleteListButton list={list} onDeleted={() => {
                      notifyListsChanged()
                      if (selected) router.replace(taskViewHref('inbox'))
                      else {
                        router.refresh()
                      }
                    }} />
                  </DropdownMenuContent>
                </DropdownMenu>
              </li>
            )
          })}
        </ul>
      </section>
    </aside>
  )
}

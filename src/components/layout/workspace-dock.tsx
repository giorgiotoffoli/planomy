'use client'

import { Calendar1, CircleCheck, createLucideIcon, Feather, Inbox, ListChecks, User, type IconNode } from 'lucide-react'
import { motion, useReducedMotion, useSpring, useTransform, useVelocity, type MotionStyle, type MotionValue } from 'motion/react'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { startTransition, useEffect, useLayoutEffect, useOptimistic, useRef, useState, type ReactNode } from 'react'
import { CommandDialog } from '@/components/ui/command'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useIsMobile } from '@/hooks/use-mobile'
import type { List } from '@/types'
import ListGroup from './app-sidebar/list-group'
import { ProfileButton } from './app-sidebar/profile-button'
import SearchModal from './search-modal'
import styles from './workspace-dock.module.css'

const astroidIconNode: IconNode = [
  [
    'path',
    {
      d: 'M12.983 21.186a1 1 0 0 1-1.966 0 10 10 0 0 0-8.203-8.203 1 1 0 0 1 0-1.966 10 10 0 0 0 8.203-8.203 1 1 0 0 1 1.966 0 10 10 0 0 0 8.203 8.203 1 1 0 0 1 0 1.966 10 10 0 0 0-8.203 8.203',
    },
  ],
]

const Astroid = createLucideIcon('Astroid', astroidIconNode)

const destinations = [
  { label: 'Today', href: '/home', Icon: Astroid },
  { label: 'Calendar', href: '/calendar', Icon: Calendar1 },
  { label: 'Notes', href: '/notes', Icon: Feather },
] as const

const spring = { stiffness: 360, damping: 33, mass: 0.85 }

function routeDestination(pathname: string) {
  const primary = destinations.findIndex(({ href }) => href === pathname)
  if (primary >= 0) return primary
  if (pathname === '/today') return 0
  return pathname === '/lists' || pathname.startsWith('/lists/') || pathname === '/inbox' ? 3 : -1
}

function Selection({ index }: { index: number }) {
  const reduceMotion = useReducedMotion()
  const previousIndex = useRef(index)
  const position = useSpring(Math.max(0, index), spring)
  const velocity = useVelocity(position)
  const stretch = useTransform(velocity, (speed) => 1 + Math.min(Math.abs(speed) * 0.009, 0.19))

  useLayoutEffect(() => {
    if (index >= 0) {
      if (reduceMotion || previousIndex.current < 0) position.jump(index)
      else position.set(index)
    }
    previousIndex.current = index
  }, [index, position, reduceMotion])

  const style: MotionStyle & { '--dock-index': MotionValue<number>; '--dock-destination': number } = {
    '--dock-index': position,
    '--dock-destination': Math.max(0, index),
    scaleX: reduceMotion ? 1 : stretch,
  }
  return <motion.span aria-hidden="true" className={styles.selection} data-visible={index >= 0} style={style} />
}

export function WorkspaceDock({ lists }: { lists: List[] }) {
  const pathname = usePathname()
  const router = useRouter()
  const isMobile = useIsMobile()
  const current = routeDestination(pathname)
  const [destination, selectDestination] = useOptimistic(current)
  const [listsOpenedAt, setListsOpenedAt] = useState<string | null>(null)
  const [searchOpen, setSearchOpen] = useState(false)
  const dockRef = useRef<HTMLElement>(null)
  const listsOpen = !isMobile && listsOpenedAt === pathname
  const closeLists = () => setListsOpenedAt(null)

  useLayoutEffect(() => {
    const dock = dockRef.current
    const workspace = dock?.closest<HTMLElement>('[data-slot="sidebar-wrapper"]')
    if (!dock || !workspace) return

    const updateHeight = () => {
      const height = dock.getBoundingClientRect().height
      if (height > 0) workspace.style.setProperty('--workspace-dock-height', `${height}px`)
      else workspace.style.removeProperty('--workspace-dock-height')
    }
    const observer = new ResizeObserver(updateHeight)
    observer.observe(dock, { box: 'border-box' })
    updateHeight()
    return () => {
      observer.disconnect()
      workspace.style.removeProperty('--workspace-dock-height')
    }
  }, [])

  useEffect(() => {
    function onShortcut(event: KeyboardEvent) {
      if (event.defaultPrevented || event.repeat || !(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey ||
        !window.matchMedia('(min-width: 48rem)').matches) return
      if (event.target instanceof HTMLElement &&
        (event.target.isContentEditable || event.target.closest('input, textarea, select, [role="textbox"], [role="dialog"], [role="menu"]'))) return
      const index = ['1', '2', '3', '4'].indexOf(event.key)
      if (index < 0) return
      event.preventDefault()
      if (index === 3) setListsOpenedAt(pathname)
      else {
        setListsOpenedAt(null)
        startTransition(() => {
          selectDestination(index)
          router.push(destinations[index].href)
        })
      }
    }
    window.addEventListener('keydown', onShortcut)
    return () => window.removeEventListener('keydown', onShortcut)
  }, [pathname, router, selectDestination])

  const selected = listsOpen ? 3 : destination
  return (
    <>
      <nav ref={dockRef} className={styles.dock} aria-label="Workspace">
        <div className={styles.tabs}>
          <Selection index={selected} />
          {destinations.map(({ label, href, Icon }, index) => (
            <Link key={href} href={href} prefetch className={styles.item}
              aria-label={label}
              aria-current={current === index ? 'page' : undefined}
              aria-keyshortcuts={`Meta+${index + 1} Control+${index + 1}`}
              data-active={selected === index}
              onNavigate={(event) => {
                event.preventDefault()
                closeLists()
                startTransition(() => {
                  selectDestination(index)
                  router.push(href)
                })
              }}>
              <span className={styles.icon}><Icon aria-hidden="true" /></span>
              <span>{label}</span>
            </Link>
          ))}
          <Popover open={listsOpen} onOpenChange={(open) => setListsOpenedAt(open ? pathname : null)}>
            <PopoverTrigger asChild>
              <button type="button" className={styles.item} data-active={selected === 3}
                aria-label="Tasks"
                aria-current={current === 3 ? 'location' : undefined} aria-keyshortcuts="Meta+4 Control+4">
                <span className={styles.icon}><CircleCheck aria-hidden="true" /></span>
                <span>Tasks</span>
              </button>
            </PopoverTrigger>
            <PopoverContent side="top" sideOffset={14} aria-label="Tasks"
              className="max-h-(--radix-popover-content-available-height) w-72 overflow-y-auto rounded-2xl p-2.5">
              <Link href="/lists" onNavigate={closeLists} aria-current={pathname === '/lists' ? 'page' : undefined}
                className="mb-1 flex min-h-9 items-center gap-2 rounded-lg px-2 text-sm font-semibold hover:bg-surface-hover aria-[current=page]:bg-accent">
                <ListChecks className="size-4 text-primary" aria-hidden="true" /> All lists
              </Link>
              <div className="mx-2 mb-1 border-t border-border-subtle" />
              <Link href="/inbox" onNavigate={closeLists} aria-current={pathname === '/inbox' ? 'page' : undefined}
                className="flex min-h-9 items-center gap-2 rounded-lg px-2 text-sm hover:bg-surface-hover aria-[current=page]:bg-accent">
                <Inbox className="size-4 text-muted-foreground" aria-hidden="true" /> Inbox
              </Link>
              <div className="mt-2 border-t [&>[data-slot=sidebar-group]]:mt-1">
                <ListGroup lists={lists} onNavigate={closeLists} />
              </div>
            </PopoverContent>
          </Popover>
        </div>
        <div className={styles.account}>
          <ProfileButton onSearch={() => setSearchOpen(true)} trigger={
            <button type="button" className={styles.item} aria-label="Account">
              <span className={styles.avatar}><User aria-hidden="true" /></span>
              <span>Account</span>
            </button>
          } />
        </div>
      </nav>
      <CommandDialog open={searchOpen} onOpenChange={setSearchOpen}>
        <SearchModal setOpen={setSearchOpen} />
      </CommandDialog>
    </>
  )
}

export function WorkspaceContent({ children }: { children: ReactNode }) {
  const pathname = usePathname()
  const previousPath = useRef(pathname)
  const content = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (previousPath.current === pathname) return
    previousPath.current = pathname
    if (!window.matchMedia('(min-width: 48rem) and (prefers-reduced-motion: no-preference)').matches) return
    // Animate the live content after commit without snapshotting the glass or delaying navigation.
    const animation = content.current?.animate([{ opacity: 0.88 }, { opacity: 1 }], { duration: 145, easing: 'ease-out' })
    return () => animation?.cancel()
  }, [pathname])

  return <div ref={content} className="flex min-h-0 min-w-0 flex-1 flex-col">{children}</div>
}

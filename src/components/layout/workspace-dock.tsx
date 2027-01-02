'use client'

import { Calendar1, CircleCheck, createLucideIcon, Feather, User, type IconNode } from 'lucide-react'
import { motion, useReducedMotion, useSpring, useTransform, useVelocity, type MotionStyle, type MotionValue } from 'motion/react'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { startTransition, useCallback, useEffect, useLayoutEffect, useOptimistic, useRef, useState, type ReactNode } from 'react'
import { CommandDialog } from '@/components/ui/command'
import { TASK_VIEWS, taskSelectionKey, taskViewHref } from '@/lib/tasks-workspace'
import { ProfileButton } from './app-sidebar/profile-button'
import SearchModal from './search-modal'
import styles from './workspace-dock.module.css'

const astroidIconNode: IconNode = [
  [
    'path',
    {
      key: 'astroid',
      d: 'M12.983 21.186a1 1 0 0 1-1.966 0 10 10 0 0 0-8.203-8.203 1 1 0 0 1 0-1.966 10 10 0 0 0 8.203-8.203 1 1 0 0 1 1.966 0 10 10 0 0 0 8.203 8.203 1 1 0 0 1 0 1.966 10 10 0 0 0-8.203 8.203',
    },
  ],
]

const Astroid = createLucideIcon('Astroid', astroidIconNode)

const destinations = [
  { label: 'Today', href: '/today', Icon: Astroid },
  { label: 'Calendar', href: '/calendar', Icon: Calendar1 },
  { label: 'Notes', href: '/notes', Icon: Feather },
  { label: 'Tasks', href: '/lists', Icon: CircleCheck },
] as const

const spring = { stiffness: 360, damping: 33, mass: 0.85 }

function routeDestination(pathname: string) {
  const primary = destinations.findIndex(({ href }) => href === pathname)
  if (primary >= 0) return primary
  return pathname.startsWith('/lists/') || pathname === '/inbox' || pathname === '/completed' ? 3 : -1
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

export function WorkspaceDock({ userId }: { userId: string }) {
  const pathname = usePathname()
  const router = useRouter()
  const current = routeDestination(pathname)
  const [destination, selectDestination] = useOptimistic(current)
  const [searchOpen, setSearchOpen] = useState(false)
  const dockRef = useRef<HTMLElement>(null)
  const tasksHref = useCallback(() => {
    try {
      const saved = sessionStorage.getItem(taskSelectionKey(userId))
      if (saved === '/lists?view=today' || saved === '/lists?view=scheduled') return taskViewHref('upcoming')
      if (saved && (TASK_VIEWS.some(view => taskViewHref(view) === saved) ||
        /^\/lists\/[0-9a-f-]{36}\?view=(list|board)$/i.test(saved))) return saved
    } catch {
      // Browser storage can be disabled.
    }
    return '/lists'
  }, [userId])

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
      startTransition(() => {
        selectDestination(index)
        router.push(index === 3 ? tasksHref() : destinations[index].href)
      })
    }
    window.addEventListener('keydown', onShortcut)
    return () => window.removeEventListener('keydown', onShortcut)
  }, [router, selectDestination, tasksHref])

  const selected = destination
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
                startTransition(() => {
                  selectDestination(index)
                  router.push(index === 3 ? tasksHref() : href)
                })
              }}>
              <span className={styles.icon}><Icon aria-hidden="true" /></span>
              <span>{label}</span>
            </Link>
          ))}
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

'use client'

import {
  SidebarMenu,
  SidebarMenuAction,
  SidebarMenuButton,
  SidebarMenuItem,
} from '@/components/ui/sidebar'
import { MoreHorizontal } from 'lucide-react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from '../../ui/dropdown-menu'
import { DeleteListButton } from '../../lists/delete-list/delete-list-button'
import { RenameListButton } from '../../lists/rename-list/rename-list-button'
import { List } from '@/types'
import { useEffect, useState } from 'react'
import { useE2EE } from '@/components/e2ee/e2ee-provider'
import { decryptString } from '@/lib/crypto/e2ee'
import { ListEmoji } from '@/components/lists/list-emoji'
import { ListColorMenu } from '@/components/lists/list-color-menu'
import { LISTS_CHANGED, listMutationFromEvent } from '@/components/lists/mutations'
import { applyListMutationToList } from '@/lib/live-mutations'
import { Skeleton } from '@/components/ui/skeleton'

export function NavLists({ lists, onNavigate }: { lists: List[]; onNavigate?: () => void }) {
  const { masterKey } = useE2EE()
  const pathname = usePathname()
  const [decryptedState, setDecryptedState] = useState<{
    sourceSignature: string
    lists: List[]
  } | null>(null)
  const sourceSignature = JSON.stringify(
    lists.map(({ id, title, emoji, default_view, color, user_id }) =>
      [id, title, emoji, default_view, color, user_id]),
  )
  const isReady = decryptedState?.sourceSignature === sourceSignature
  const localLists = isReady ? decryptedState.lists : []

  useEffect(() => {
    if (!masterKey) return

    const unlockedMasterKey = masterKey
    let isCancelled = false

    async function decryptLists() {
      const decryptedLists = await Promise.all(
        lists.map(async (list) => ({
          ...list,
          title: await decryptString(list.title, unlockedMasterKey),
          emoji: list.emoji
            ? await decryptString(list.emoji, unlockedMasterKey)
            : list.emoji,
        })),
      )
      if (!isCancelled) {
        setDecryptedState({ sourceSignature, lists: decryptedLists })
      }
    }

    decryptLists().catch((error) => {
      console.error('Failed to decrypt lists', error)
    })

    return () => {
      isCancelled = true
    }
  }, [lists, masterKey, sourceSignature])

  useEffect(() => {
    const handleListsChanged = (event: Event) => {
      const change = listMutationFromEvent(event)
      if (!change) return
      setDecryptedState((current) => current
        ? {
            ...current,
            lists: current.lists.map((list) => applyListMutationToList(list, change)),
          }
        : current)
    }

    window.addEventListener(LISTS_CHANGED, handleListsChanged)
    return () => window.removeEventListener(LISTS_CHANGED, handleListsChanged)
  }, [])

  return (
    <SidebarMenu aria-label={isReady ? 'Lists' : 'Loading lists'} aria-busy={!isReady}>
      {!isReady
        ? lists.map((list) => (
            <SidebarMenuItem key={list.id}>
              <SidebarMenuButton disabled>
                <Skeleton className="size-5 rounded-full" />
                <Skeleton className="h-4 w-28 max-w-full" />
              </SidebarMenuButton>
            </SidebarMenuItem>
          ))
        : null}
      {isReady && localLists.map((list) => {
        return (
          <SidebarMenuItem key={list.id}>
            <SidebarMenuButton
              asChild
              tooltip={list.title}
              isActive={pathname === `/lists/${list.id}`}
            >
              <Link
                href={`/lists/${list.id}?view=${list.default_view ?? 'list'}`}
                onNavigate={onNavigate}
                prefetch
              >
                <ListEmoji emoji={list.emoji} className="text-lg" />
                <span>{list.title}</span>
              </Link>
            </SidebarMenuButton>

            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <SidebarMenuAction showOnHover>
                  <MoreHorizontal />
                  <span className="sr-only">Edit {list.title}</span>
                </SidebarMenuAction>
              </DropdownMenuTrigger>

              <DropdownMenuContent align="start" side="right">
                <ListColorMenu
                  listId={list.id}
                  color={list.color}
                  onChange={(color) =>
                    setDecryptedState((current) => current
                      ? {
                          ...current,
                          lists: current.lists.map((item) =>
                            item.id === list.id ? { ...item, color } : item,
                          ),
                        }
                      : current)
                  }
                />
                <RenameListButton list={list} />
                <DeleteListButton list={list} />
              </DropdownMenuContent>
            </DropdownMenu>
          </SidebarMenuItem>
        )
      })}
    </SidebarMenu>
  )
}

'use client'
import { signOut } from '@/app/auth/actions'
import Link from 'next/link'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { SidebarMenuButton, SidebarMenuItem } from '@/components/ui/sidebar'
import { AlarmClock, Archive, User, SettingsIcon, LogOutIcon, Search, Shield, SunMoon } from 'lucide-react'
import { useRef, type ReactNode } from 'react'
import { useE2EE } from '@/components/e2ee/e2ee-provider'

export function ProfileButton({ trigger, onSearch }: { trigger?: ReactNode; onSearch?: () => void }) {
  const { lock } = useE2EE()
  const signOutForm = useRef<HTMLFormElement>(null)

  const menu = (
    <DropdownMenu modal={!trigger}>
      <DropdownMenuTrigger asChild>
        {trigger ?? <SidebarMenuButton
          tooltip="Profile"
          variant="outline"
          className="border-sidebar-border bg-sidebar/40 [&>svg]:!size-5"
        >
          <User />
          <span>Profile</span>
        </SidebarMenuButton>}
      </DropdownMenuTrigger>
      <DropdownMenuContent side={trigger ? 'top' : undefined} sideOffset={trigger ? 14 : undefined}>
        {onSearch && <>
          <DropdownMenuItem onSelect={onSearch}><Search /> Search</DropdownMenuItem>
          <DropdownMenuItem asChild><Link href="/deadlines"><AlarmClock /> Deadlines</Link></DropdownMenuItem>
          <DropdownMenuItem asChild><Link href="/completed"><Archive /> Archive</Link></DropdownMenuItem>
          <DropdownMenuSeparator />
        </>}
        <DropdownMenuItem asChild>
          <Link href="/settings">
            <SettingsIcon />
            Settings
          </Link>
        </DropdownMenuItem>
        {trigger && <>
          <DropdownMenuItem asChild><Link href="/settings#appearance"><SunMoon /> Appearance</Link></DropdownMenuItem>
          <DropdownMenuItem asChild><Link href="/settings#account-password"><Shield /> Security and privacy</Link></DropdownMenuItem>
        </>}
        <DropdownMenuSeparator />
        <form ref={signOutForm} action={signOut} onSubmit={lock} />
        <DropdownMenuItem variant="destructive" onSelect={() => signOutForm.current?.requestSubmit()}>
          <LogOutIcon /> Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
  return trigger ? menu : <SidebarMenuItem>{menu}</SidebarMenuItem>
}

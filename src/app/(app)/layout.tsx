import { SidebarInset, SidebarProvider } from '@/components/ui/sidebar'
import { AppSidebar } from '@/components/layout/app-sidebar/app-sidebar'
import E2EEGate from '@/components/e2ee/e2ee-gate'
import AgendaProvider from '@/components/agenda/agenda-provider'
import { E2EEProvider } from '@/components/e2ee/e2ee-provider'
import { getOnboardingState } from '@/components/onboarding/actions'
import { redirect } from 'next/navigation'
import { getUserLists } from '@/components/lists/queries'
import { WorkspaceContent, WorkspaceDock } from '@/components/layout/workspace-dock'
import { RemindersProvider } from '@/components/reminders/reminders-provider'
import dockStyles from '@/components/layout/workspace-dock.module.css'

export default async function AppLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  const onboarding = await getOnboardingState()

  if (!onboarding.complete) redirect('/onboarding')
  const lists = await getUserLists()

  return (
    <E2EEProvider userId={onboarding.userId}>
      <SidebarProvider className={dockStyles.workspace}>
        <E2EEGate initialKeychain={onboarding.keychain}>
          <RemindersProvider key={onboarding.userId}>
            <AppSidebar lists={lists} />
            <SidebarInset className="min-w-0 p-0">
              <AgendaProvider><WorkspaceContent>{children}</WorkspaceContent></AgendaProvider>
            </SidebarInset>
            <WorkspaceDock userId={onboarding.userId} />
          </RemindersProvider>
        </E2EEGate>
      </SidebarProvider>
    </E2EEProvider>
  )
}

import { SidebarInset, SidebarProvider } from '@/components/ui/sidebar'
import { AppSidebar } from '@/components/layout/app-sidebar/app-sidebar'
import E2EEGate from '@/components/e2ee/e2ee-gate'
import AgendaProvider from '@/components/agenda/agenda-provider'
import { E2EEProvider } from '@/components/e2ee/e2ee-provider'
import { getOnboardingState } from '@/components/onboarding/actions'
import { redirect } from 'next/navigation'
import { getUserLists } from '@/components/lists/queries'
import { WorkspaceContent, WorkspaceDock } from '@/components/layout/workspace-dock'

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
      <SidebarProvider>
        <E2EEGate initialKeychain={onboarding.keychain}>
          <AppSidebar lists={lists} />
          <SidebarInset className="min-w-0 p-0 md:[--workspace-dock-clearance:calc(4.875rem+max(0.875rem,env(safe-area-inset-bottom)))]">
            <AgendaProvider><WorkspaceContent>{children}</WorkspaceContent></AgendaProvider>
          </SidebarInset>
          <WorkspaceDock lists={lists} />
        </E2EEGate>
      </SidebarProvider>
    </E2EEProvider>
  )
}

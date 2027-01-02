import TaskWorkspace from '@/components/layout/task-workspace'
import { getUserLists } from '@/components/lists/queries'
import { getTasks } from '@/components/tasks/queries'

export default async function InboxPage() {
  const [tasks, lists] = await Promise.all([getTasks('workspace'), getUserLists()])
  return <TaskWorkspace workspaceView="inbox" tasks={tasks} lists={lists} listId={null} currentView="list" headerTitle="Inbox" />
}

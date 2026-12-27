import TaskWorkspace from '@/components/layout/task-workspace'
import { getUserLists } from '@/components/lists/queries'
import { getTasks } from '@/components/tasks/queries'

export default async function InboxPage() {
  const [tasks, lists] = await Promise.all([getTasks('inbox'), getUserLists()])
  return <TaskWorkspace tasks={tasks} lists={lists} listId={null} currentView="list" headerTitle="Inbox" />
}

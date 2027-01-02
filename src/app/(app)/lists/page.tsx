import { getUserLists } from '@/components/lists/queries'
import { getTasks } from '@/components/tasks/queries'
import ListsOverview from '@/components/lists/lists-overview'
import TaskWorkspace from '@/components/layout/task-workspace'
import { parseTaskView } from '@/lib/tasks-workspace'

export default async function ListsPage({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  const [lists, tasks, { view }] = await Promise.all([getUserLists(), getTasks('workspace'), searchParams])
  return (
    <TaskWorkspace
      tasks={tasks}
      lists={lists}
      listId={null}
      currentView="list"
      headerTitle="Inbox"
      workspaceView={parseTaskView(view)}
      narrowOverview={<ListsOverview lists={lists} tasks={tasks.filter(task => !task.completed)} />}
    />
  )
}

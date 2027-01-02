import { getListEvents, getUserLists } from '@/components/lists/queries'
import { getTasks } from '@/components/tasks/queries'
import { redirect } from 'next/navigation'
import getCategories from '@/components/boards/queries'
import TaskWorkspace from '@/components/layout/task-workspace'

interface ListPageProps {
  params: Promise<{ 'list-id': string }>
  searchParams: Promise<{ view?: string }>
}

export default async function ListPage({
  params,
  searchParams,
}: ListPageProps) {
  const { 'list-id': listId } = await params
  const { view } = await searchParams

  const lists = await getUserLists()
  const currentList = lists.find(list => list.id === listId)
  if (!currentList) redirect('/lists')

  const [tasks, events, categories] = await Promise.all([
    getTasks('workspace'),
    getListEvents(listId),
    getCategories(listId),
  ])

  const currentView = view === 'board' || view === 'list' ? view : currentList.default_view

  return (
    <TaskWorkspace key={listId}
    tasks={tasks}
    events={events}
      currentView={currentView}
      workspaceView="inbox"
      listId={listId}
      lists={lists}
      categories={categories}
      headerTitle={currentList.title}
      headerEmoji={currentList.emoji}
    />
  )
}

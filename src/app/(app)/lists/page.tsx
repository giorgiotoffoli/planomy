import { getUserLists } from '@/components/lists/queries'
import { getTasks } from '@/components/tasks/queries'
import ListsOverview from '@/components/lists/lists-overview'

export default async function ListsPage() {
  const [lists, tasks] = await Promise.all([getUserLists(), getTasks('all')])
  return <ListsOverview lists={lists} tasks={tasks} />
}

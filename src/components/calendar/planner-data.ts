import { decryptString } from '@/lib/crypto/e2ee'
import { applyTaskOccurrenceOverride } from '@/lib/task-occurrence-overrides'
import type { AgendaBlock, CalendarEventWithList, Category, List, TaskWithList } from '@/types'

export async function decryptTasks(tasks: TaskWithList[], masterKey: Uint8Array) {
  return Promise.all(
    tasks.map(async (task) => ({
      ...task,
      title: await decryptString(task.title, masterKey),
      notes: task.notes
        ? await decryptString(task.notes, masterKey)
        : task.notes,
      list: task.list
        ? {
            ...task.list,
            title: await decryptString(task.list.title, masterKey),
            emoji: task.list.emoji
              ? await decryptString(task.list.emoji, masterKey)
              : task.list.emoji,
          }
        : task.list,
    })),
  )
}

export async function decryptLists(lists: List[], masterKey: Uint8Array) {
  return Promise.all(
    lists.map(async (list) => ({
      ...list,
      title: await decryptString(list.title, masterKey),
      emoji: list.emoji
        ? await decryptString(list.emoji, masterKey)
        : list.emoji,
    })),
  )
}

export async function decryptScheduledTasks(
  blocks: AgendaBlock[],
  masterKey: Uint8Array,
  lists: List[],
  categories: Category[],
) {
  return Promise.all(
    blocks.map(async (block) => ({
      ...block,
      task: await applyTaskOccurrenceOverride(
        (await decryptTasks([block.task], masterKey))[0],
        block.occurrence,
        masterKey,
        lists,
        categories,
      ),
    })),
  )
}

export async function decryptEvents(
  events: CalendarEventWithList[],
  masterKey: Uint8Array,
) {
  return Promise.all(
    events.map(async (event) => ({
      ...event,
      title: await decryptString(event.title, masterKey),
      description: event.description
        ? await decryptString(event.description, masterKey)
        : event.description,
      location: event.location
        ? await decryptString(event.location, masterKey)
        : event.location,
      list: event.list
        ? {
            ...event.list,
            title: await decryptString(event.list.title, masterKey),
            emoji: event.list.emoji
              ? await decryptString(event.list.emoji, masterKey)
              : event.list.emoji,
          }
        : null,
    })),
  )
}

export async function decryptCategories(
  categories: Category[],
  masterKey: Uint8Array,
) {
  return Promise.all(
    categories.map(async (category) => ({
      ...category,
      title: await decryptString(category.title, masterKey),
    })),
  )
}

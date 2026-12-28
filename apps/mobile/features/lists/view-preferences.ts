import * as SecureStore from 'expo-secure-store'
import { isTaskSortOption, type TaskSortOption } from '@planomy/lib/task-sorting'

function storageKey(userId: string, listId: string) {
  return `planomy.list-view.v1.${encodeURIComponent(userId)}.${encodeURIComponent(listId)}`
}

export async function loadListSortPreference(userId: string, listId: string): Promise<TaskSortOption | null> {
  try {
    const value = await SecureStore.getItemAsync(storageKey(userId, listId))
    return value && isTaskSortOption(value) ? value : null
  } catch {
    return null
  }
}

export async function saveListSortPreference(userId: string, listId: string, sort: TaskSortOption) {
  try {
    await SecureStore.setItemAsync(storageKey(userId, listId), sort)
  } catch {
    // Keep sorting available when local preference storage is unavailable.
  }
}

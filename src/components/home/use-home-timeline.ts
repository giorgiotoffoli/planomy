'use client'

import { useCallback, useEffect, useReducer } from 'react'
import { useE2EE } from '@/components/e2ee/e2ee-provider'
import { TASKS_CHANGED, TASK_ORGANIZATION_CHANGED, taskVisualMutationFromEvent } from '@/components/tasks/mutations'
import { EVENTS_CHANGED, eventVisualMutationFromEvent } from '@/components/events/mutations'
import { LISTS_CHANGED, listMutationFromEvent } from '@/components/lists/mutations'
import { CATEGORIES_CHANGED, categoryVisualMutationFromEvent } from '@/components/categories/mutations'
import { PLAN_TIME_CHANGED } from '@/components/agenda/mutations'
import { decryptCategories, decryptEvents, decryptLists, decryptScheduledTasks, decryptTasks } from '@/components/calendar/planner-data'
import { applyTaskOccurrenceOverride } from '@/lib/task-occurrence-overrides'
import { dayBounds } from '@/lib/agenda'
import { addCalendarDays } from '@/lib/today'
import { getHomeTimeline } from './timeline-actions'

async function loadTimeline(day: string, key: Uint8Array) {
  const { start, end } = dayBounds(day)
  const encrypted = await getHomeTimeline({
    startsAt: new Date(start).toISOString(),
    endsAt: new Date(end).toISOString(),
    startsOn: day,
    endsOn: addCalendarDays(day, 1),
  })
  const [lists, categories, tasks, events] = await Promise.all([
    decryptLists(encrypted.lists, key),
    decryptCategories(encrypted.categories, key),
    decryptTasks(encrypted.planning.map(({ task }) => task), key),
    decryptEvents(encrypted.events, key),
  ])
  const occurrences = new Map(encrypted.occurrences.map(occurrence => [occurrence.task_id, occurrence]))
  const [blocks, planning] = await Promise.all([
    decryptScheduledTasks(encrypted.blocks, key, lists, categories),
    Promise.all(encrypted.planning.map(async (entry, index) => ({
      ...entry,
      task: await applyTaskOccurrenceOverride(tasks[index], occurrences.get(entry.task.id), key, lists, categories),
    }))),
  ])
  return { ...encrypted, day, lists, categories, events, blocks, planning }
}

type TimelineData = Awaited<ReturnType<typeof loadTimeline>>
type State = {
  data: TimelineData | null
  failure: { day: string; message: string } | null
  revision: number
}

type Action =
  | { type: 'refresh' }
  | { type: 'loaded'; data: TimelineData }
  | { type: 'failed'; day: string; message: string }
  | { type: 'complete'; taskId: string; occurrenceId?: string; completed: boolean }

function reduce(state: State, action: Action): State {
  switch (action.type) {
    case 'refresh':
      return { ...state, failure: null, revision: state.revision + 1 }
    case 'loaded':
      return { ...state, failure: null, data: action.data }
    case 'failed':
      return { ...state, failure: { day: action.day, message: action.message } }
    case 'complete': {
      if (!state.data) return state
      const { taskId, occurrenceId, completed } = action
      return { ...state, data: {
        ...state.data,
        planning: state.data.planning.map(entry => !occurrenceId && entry.task.id === taskId
          ? { ...entry, task: { ...entry.task, completed } } : entry),
        occurrences: state.data.occurrences.map(occurrence => occurrence.id === occurrenceId
          ? { ...occurrence, completed } : occurrence),
        blocks: state.data.blocks.map(block => block.task_id === taskId &&
          (occurrenceId ? block.occurrence?.id === occurrenceId : !block.occurrence)
          ? { ...block, task: { ...block.task, completed },
            occurrence: block.occurrence ? { ...block.occurrence, completed } : block.occurrence }
          : block),
      } }
    }
  }
}

export function useHomeTimeline(day: string) {
  const { masterKey } = useE2EE()
  const [{ data, failure, revision }, dispatch] = useReducer(reduce, { data: null, failure: null, revision: 0 })
  const refresh = useCallback(() => dispatch({ type: 'refresh' }), [])

  useEffect(() => {
    if (!masterKey) return
    let current = true
    void loadTimeline(day, masterKey)
      .then(data => { if (current) dispatch({ type: 'loaded', data }) })
      .catch(() => {
        if (current) dispatch({ type: 'failed', day, message: 'Your schedule could not be loaded.' })
      })
    return () => { current = false }
  }, [day, masterKey, revision])

  useEffect(() => {
    function tasksChanged(event: Event) {
      if (!taskVisualMutationFromEvent(event)?.phase) refresh()
    }
    function eventsChanged(event: Event) {
      if (!eventVisualMutationFromEvent(event)?.phase) refresh()
    }
    function listsChanged(event: Event) {
      if (!listMutationFromEvent(event)?.phase) refresh()
    }
    function categoriesChanged(event: Event) {
      if (!categoryVisualMutationFromEvent(event)?.phase) refresh()
    }
    function visible() {
      if (!document.hidden) refresh()
    }
    window.addEventListener(TASKS_CHANGED, tasksChanged)
    window.addEventListener(EVENTS_CHANGED, eventsChanged)
    window.addEventListener(LISTS_CHANGED, listsChanged)
    window.addEventListener(CATEGORIES_CHANGED, categoriesChanged)
    window.addEventListener(TASK_ORGANIZATION_CHANGED, refresh)
    window.addEventListener(PLAN_TIME_CHANGED, refresh)
    document.addEventListener('visibilitychange', visible)
    return () => {
      window.removeEventListener(TASKS_CHANGED, tasksChanged)
      window.removeEventListener(EVENTS_CHANGED, eventsChanged)
      window.removeEventListener(LISTS_CHANGED, listsChanged)
      window.removeEventListener(CATEGORIES_CHANGED, categoriesChanged)
      window.removeEventListener(TASK_ORGANIZATION_CHANGED, refresh)
      window.removeEventListener(PLAN_TIME_CHANGED, refresh)
      document.removeEventListener('visibilitychange', visible)
    }
  }, [refresh])

  return { data: masterKey && data?.day === day ? data : null, error: failure?.day === day ? failure.message : null, refresh, dispatch }
}

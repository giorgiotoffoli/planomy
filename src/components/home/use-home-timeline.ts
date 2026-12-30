'use client'

import { useCallback, useEffect, useReducer, useRef } from 'react'
import { useE2EE } from '@/components/e2ee/e2ee-provider'
import { TASKS_CHANGED, TASK_ORGANIZATION_CHANGED, taskVisualMutationFromEvent } from '@/components/tasks/mutations'
import { EVENTS_CHANGED, eventVisualMutationFromEvent } from '@/components/events/mutations'
import { LISTS_CHANGED, listMutationFromEvent } from '@/components/lists/mutations'
import { CATEGORIES_CHANGED, categoryVisualMutationFromEvent } from '@/components/categories/mutations'
import { PLAN_TIME_CHANGED, planTimeMutationFromEvent } from '@/components/agenda/mutations'
import { decryptCategories, decryptEvents, decryptLists, decryptScheduledTasks, decryptTasks } from '@/components/calendar/planner-data'
import { applyTaskOccurrenceOverride } from '@/lib/task-occurrence-overrides'
import { dayBounds } from '@/lib/agenda'
import { addCalendarDays } from '@/lib/today'
import { applyEventMutationToEvents, applyEventVisualMutation, applyPlanTimeMutation, applyTaskMutationToBlocks, applyTaskVisualMutation, type EventVisualMutation, type TaskVisualMutation } from '@/lib/live-mutations'
import { getHomeTimeline } from './timeline-actions'

async function loadTimeline(day: string, timeZone: string, key: Uint8Array) {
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
  return { ...encrypted, day, timeZone, lists, categories, events, blocks, planning }
}

type TimelineData = Awaited<ReturnType<typeof loadTimeline>>
type State = {
  data: TimelineData | null
  failure: { day: string; timeZone: string; message: string } | null
  revision: number
}

type Action =
  | { type: 'refresh' }
  | { type: 'loaded'; data: TimelineData }
  | { type: 'failed'; day: string; timeZone: string; message: string }
  | { type: 'complete'; taskId: string; occurrenceId?: string; completed: boolean }
  | { type: 'task-mutation'; change: TaskVisualMutation }
  | { type: 'event-mutation'; change: EventVisualMutation }
  | { type: 'plan-mutation'; change: NonNullable<ReturnType<typeof planTimeMutationFromEvent>> }

function reduce(state: State, action: Action): State {
  switch (action.type) {
    case 'refresh':
      return { ...state, failure: null, revision: state.revision + 1 }
    case 'loaded':
      return { ...state, failure: null, data: action.data }
    case 'failed':
      return { ...state, failure: { day: action.day, timeZone: action.timeZone, message: action.message } }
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
    case 'task-mutation': {
      if (!state.data) return state
      const change = action.change
      let planning = change.occurrenceId ? state.data.planning : state.data.planning.map(entry => ({
        ...entry,
        task: applyTaskVisualMutation(entry.task, change, state.data!.lists),
        days: change.day && entry.task.id === change.taskId
          ? change.selected
            ? [...new Set([...entry.days, change.day])]
            : entry.days.filter(day => day !== change.day)
          : entry.days,
      }))
      let blocks = applyTaskMutationToBlocks(state.data.blocks, change, state.data.lists)
      if (change.operation === 'delete') {
        planning = planning.filter(entry => entry.task.id !== change.taskId)
        blocks = blocks.filter(block => block.task_id !== change.taskId)
      } else if (change.operation === 'upsert' && change.task && !planning.some(entry => entry.task.id === change.taskId)
        && (change.days?.includes(state.data.day) || (change.day === state.data.day && change.selected)
          || change.task.due_date === state.data.day)) {
        planning = [...planning, {
          task: change.task,
          days: change.days ?? (change.day && change.selected ? [change.day] : []),
          sessionOccurrences: [],
        }]
      }
      return { ...state, data: {
        ...state.data,
        planning,
        blocks,
        occurrences: change.operation === 'delete'
          ? state.data.occurrences.filter(occurrence => occurrence.task_id !== change.taskId)
          : change.patch?.completed !== undefined
          ? state.data.occurrences.map(occurrence => occurrence.task_id === change.taskId
            && (!change.occurrenceId || occurrence.id === change.occurrenceId)
            ? { ...occurrence, completed: change.patch!.completed! }
            : occurrence)
          : state.data.occurrences,
      } }
    }
    case 'event-mutation': {
      if (!state.data) return state
      const change = action.change
      const events = change.operation === 'upsert' && change.event
          ? state.data.events.some(event => event.id === change.eventId)
            ? state.data.events.map(event => event.id === change.eventId ? { ...event, ...change.event } : event)
            : [...state.data.events, change.event]
          : state.data.events.map(event => applyEventVisualMutation(event, change, state.data!.lists))
      return { ...state, data: { ...state.data, events: change.operation === 'delete'
        ? applyEventMutationToEvents(state.data.events, change, state.data.lists)
        : events } }
    }
    case 'plan-mutation': {
      if (!state.data) return state
      return { ...state, data: { ...state.data, blocks: applyPlanTimeMutation(state.data.blocks, action.change) } }
    }
  }
}

export function useHomeTimeline(day: string, timeZone: string) {
  const { masterKey } = useE2EE()
  const [{ data, failure, revision }, dispatch] = useReducer(reduce, { data: null, failure: null, revision: 0 })
  const mutationEpoch = useRef(0)
  const refresh = useCallback(() => dispatch({ type: 'refresh' }), [])

  useEffect(() => {
    if (!masterKey) return
    let current = true
    let requestedEpoch = mutationEpoch.current
    const load = async () => {
      try {
        const loaded = await loadTimeline(day, timeZone, masterKey)
        if (!current) return
        if (requestedEpoch !== mutationEpoch.current) {
          requestedEpoch = mutationEpoch.current
          void load()
          return
        }
        dispatch({ type: 'loaded', data: loaded })
      } catch {
        if (!current) return
        if (requestedEpoch !== mutationEpoch.current) {
          requestedEpoch = mutationEpoch.current
          void load()
          return
        }
        dispatch({ type: 'failed', day, timeZone, message: 'Your schedule could not be loaded.' })
      }
    }
    void load()
    return () => { current = false }
  }, [day, masterKey, revision, timeZone])

  useEffect(() => {
    function tasksChanged(event: Event) {
      const change = taskVisualMutationFromEvent(event)
      if (change) {
        mutationEpoch.current++
        dispatch({ type: 'task-mutation', change })
      }
      if (!change?.phase) refresh()
    }
    function eventsChanged(event: Event) {
      const change = eventVisualMutationFromEvent(event)
      if (change) {
        mutationEpoch.current++
        dispatch({ type: 'event-mutation', change })
      }
      if (!change?.phase) refresh()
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
    const planTimeChanged = (event: Event) => {
      const change = planTimeMutationFromEvent(event)
      if (change) {
        mutationEpoch.current++
        dispatch({ type: 'plan-mutation', change })
      }
      if (!change?.phase) refresh()
    }
    window.addEventListener(PLAN_TIME_CHANGED, planTimeChanged)
    document.addEventListener('visibilitychange', visible)
    return () => {
      window.removeEventListener(TASKS_CHANGED, tasksChanged)
      window.removeEventListener(EVENTS_CHANGED, eventsChanged)
      window.removeEventListener(LISTS_CHANGED, listsChanged)
      window.removeEventListener(CATEGORIES_CHANGED, categoriesChanged)
      window.removeEventListener(TASK_ORGANIZATION_CHANGED, refresh)
      window.removeEventListener(PLAN_TIME_CHANGED, planTimeChanged)
      document.removeEventListener('visibilitychange', visible)
    }
  }, [refresh])

  return {
    data: masterKey && data?.day === day && data.timeZone === timeZone ? data : null,
    error: failure?.day === day && failure.timeZone === timeZone ? failure.message : null,
    refresh,
    dispatch,
  }
}

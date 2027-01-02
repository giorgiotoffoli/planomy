'use client'

import { useEffect, useState } from 'react'
import { CalendarFold, ChevronDown, Eye, EyeOff, MapPin, Plus, Repeat } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import type { CalendarEventWithList, Category, List } from '@/types'
import EventDialog from '@/components/events/event-dialog'
import { setEventListVisibility } from '@/components/events/actions'
import { notifyEventsChanged } from '@/components/events/mutations'
import { clientMutationQueue } from '@/lib/client-mutation-queue'
import { cn } from '@/lib/utils'
import { recurrenceLabel } from '@/lib/recurrence'
import { eventColorStyle } from '@/lib/list-colors'

const OPEN_STORAGE_PREFIX = 'planomy:list-events-open:'

type EventListProps = {
  events: CalendarEventWithList[]
  lists: List[]
  categories: Category[]
  listId: string
  compact?: boolean
}

function eventDateLabel(event: CalendarEventWithList) {
  if (event.all_day) return `${event.starts_on} · All day`
  if (event.starts_at) {
    return new Date(event.starts_at).toLocaleString([], {
      dateStyle: 'medium',
      timeStyle: 'short',
    })
  }
  return 'Event'
}

export default function EventList({ events, lists, categories, listId, compact = false }: EventListProps) {
  const [editing, setEditing] = useState<CalendarEventWithList | null>(null)
  const [creating, setCreating] = useState(false)
  const [open, setOpen] = useState(!compact)
  const [showHidden, setShowHidden] = useState(false)
  const [savingEventId, setSavingEventId] = useState<string | null>(null)

  useEffect(() => {
    const timeoutId = window.setTimeout(() => {
      setShowHidden(false)
      try {
        const saved = window.localStorage.getItem(`${OPEN_STORAGE_PREFIX}${listId}`)
        setOpen(saved === null ? !compact : saved === 'true')
      } catch {
        setOpen(!compact)
      }
    }, 0)

    return () => window.clearTimeout(timeoutId)
  }, [compact, listId])

  const visibleEvents = events.filter((event) => event.show_in_list !== false)
  const hiddenEvents = events.filter((event) => event.show_in_list === false)
  const displayedEvents = showHidden
    ? [...visibleEvents, ...hiddenEvents]
    : visibleEvents

  if (events.length === 0) return null

  function handleOpenChange(nextOpen: boolean) {
    setOpen(nextOpen)
    try {
      window.localStorage.setItem(`${OPEN_STORAGE_PREFIX}${listId}`, String(nextOpen))
    } catch {
      // The widget still works when browser storage is unavailable.
    }
  }

  async function handleVisibilityChange(event: CalendarEventWithList, visible: boolean) {
    if (savingEventId) return

    setSavingEventId(event.id)
    const previousVisibility = event.show_in_list ?? true
    notifyEventsChanged({
      eventId: event.id,
      showInList: visible,
      phase: 'optimistic',
    })

    try {
      let persisted = false
      await clientMutationQueue.enqueue(`event:${event.source_event_id ?? event.id}`, {
        rollback: () => notifyEventsChanged({
          eventId: event.id,
          showInList: previousVisibility,
          phase: 'rollback',
        }),
        persist: async () => {
          await setEventListVisibility(event.id, visible)
          persisted = true
          notifyEventsChanged({ eventId: event.id, showInList: visible, phase: 'committed' })
        },
        onFailure: (cause) => toast.error(cause instanceof Error ? cause.message : 'Event visibility could not be saved.'),
        fields: ['show_in_list'],
      })
      if (!persisted) return
      toast.success(visible ? 'Event shown in Lists' : 'Event hidden from Lists')
    } finally {
      setSavingEventId(null)
    }
  }

  return (
    <section
      className={compact ? 'border-b border-border-subtle' :
        'rounded-2xl border border-indigo-200/70 bg-indigo-50/35 p-3 dark:border-indigo-400/20 dark:bg-indigo-500/5 sm:p-4'}
      aria-labelledby="list-events-heading"
    >
      <Collapsible open={open} onOpenChange={handleOpenChange}>
        <div className={cn('flex items-center justify-between gap-3', compact ? 'pb-1' : 'mb-2')}>
          <h2 id="list-events-heading" className={compact ? 'text-sm font-medium' : 'font-heading text-lg font-semibold'}>
            <CollapsibleTrigger asChild>
              <button type="button"
                className="flex min-h-8 min-w-0 items-center gap-2 rounded-md text-left focus-visible:ring-2 focus-visible:ring-ring/50">
                {!compact && <CalendarFold className="size-5 shrink-0 text-indigo-600 dark:text-indigo-300" aria-hidden="true" />}
                <span>Events</span>
                {visibleEvents.length > 0 && <span className="text-xs tabular-nums text-muted-foreground">{visibleEvents.length}</span>}
                <ChevronDown
                  className={cn('size-3.5 shrink-0 text-muted-foreground', open && 'rotate-180')}
                  aria-hidden="true" />
              </button>
            </CollapsibleTrigger>
          </h2>

          <div className="flex shrink-0 items-center gap-1">
            {open && hiddenEvents.length ? (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                aria-pressed={showHidden}
                aria-label={showHidden ? 'Hide hidden events' : 'Show hidden events'}
                title={showHidden ? 'Hide hidden events' : 'Show hidden events'}
                onClick={() => setShowHidden((current) => !current)}
                className="px-2 text-xs text-muted-foreground"
              >
                {showHidden ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
                <span className="hidden sm:inline">{showHidden ? 'Hide hidden' : `${hiddenEvents.length} hidden`}</span>
              </Button>
            ) : null}
            <Button type="button" size="sm" variant={compact ? "ghost" : "outline"} onClick={() => setCreating(true)}>
              <Plus aria-hidden="true" />
              <span className="hidden sm:inline">Add event</span>
              <span className="sr-only sm:hidden">Add event</span>
            </Button>
          </div>
        </div>

        <CollapsibleContent>
          {displayedEvents.length ? (
            <ul className={cn("divide-y", compact ? "divide-border-subtle" : "divide-indigo-200/60 dark:divide-indigo-300/10")}>
              {displayedEvents.map((event) => {
                const hidden = event.show_in_list === false
                const saving = savingEventId === event.id

                return (
                  <li key={event.id} className={`group flex items-start gap-2 ${hidden ? 'opacity-60' : ''}`}>
                    <button
                      type="button"
                      className={cn('flex min-w-0 flex-1 items-start gap-3 text-left focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/50',
                        compact ? 'px-1 py-2 hover:bg-surface-hover' : 'px-2 py-3 hover:bg-indigo-100/40 dark:hover:bg-indigo-500/10')}
                      onClick={() => setEditing(event)}
                    >
                      <span
                        className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-lg border bg-(--list-color)/10 text-(--list-color)"
                        style={eventColorStyle(event.color, event.category?.color, event.list?.color, event.color_source, `event:${event.source_event_id ?? event.id}`)}
                      >
                        <CalendarFold className="size-4" aria-hidden="true" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-medium">{event.title}</span>
                        <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                          {eventDateLabel(event)}
                          {event.location ? (
                            <span className="inline-flex items-center gap-1">
                              <MapPin className="size-3" aria-hidden="true" />
                              {event.location}
                            </span>
                          ) : null}
                          {event.recurrence_rule ? (
                            <span className="inline-flex items-center gap-1">
                              <Repeat className="size-3" aria-hidden="true" />
                              {recurrenceLabel(event.recurrence_rule)}
                            </span>
                          ) : null}
                          {hidden ? <span className="text-indigo-700 dark:text-indigo-200">Hidden from Lists</span> : null}
                        </span>
                      </span>
                    </button>
                    <Button
                      type="button"
                      size="icon-sm"
                      variant="ghost"
                      disabled={saving}
                      title={hidden ? 'Show event in Lists' : 'Hide event from Lists'}
                      aria-label={hidden ? `Show ${event.title} in Lists` : `Hide ${event.title} from Lists`}
                      onClick={() => void handleVisibilityChange(event, hidden)}
                      className="mt-2 shrink-0 sm:opacity-0 sm:transition-opacity sm:group-hover:opacity-100 sm:group-focus-within:opacity-100"
                    >
                      {hidden ? <Eye aria-hidden="true" /> : <EyeOff aria-hidden="true" />}
                    </Button>
                  </li>
                )
              })}
            </ul>
          ) : (
            <p className="px-1 py-2 text-sm text-muted-foreground">All events are hidden from this list.</p>
          )}
        </CollapsibleContent>
      </Collapsible>

      {creating ? <EventDialog lists={lists} categories={categories} initialListId={listId} open onOpenChange={(nextOpen) => { if (!nextOpen) setCreating(false) }} /> : null}
      {editing ? <EventDialog lists={lists} categories={categories} event={editing} open onOpenChange={(nextOpen) => { if (!nextOpen) setEditing(null) }} /> : null}
    </section>
  )
}

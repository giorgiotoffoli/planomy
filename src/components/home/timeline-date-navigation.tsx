'use client'

import { format } from 'date-fns'
import { ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react'
import { useCallback, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { Calendar } from '@/components/ui/calendar'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useCalendarPreferences } from '@/components/settings/calendar-preferences-provider'
import { addCalendarDays, localDateKey } from '@/lib/today'
import styles from './home-timeline.module.css'

const DATE_WINDOW_RADIUS = 21
const DATE_WINDOW_EXTENSION = 28
const DATE_EDGE_THRESHOLD = 150

type DateWindow = { start: string; end: string }
type PendingExtension = { previousWidth: number; direction: 'before' | 'after' }

function dateWindowAround(day: string): DateWindow {
  return {
    start: addCalendarDays(day, -DATE_WINDOW_RADIUS),
    end: addCalendarDays(day, DATE_WINDOW_RADIUS),
  }
}

function datesInWindow(window: DateWindow) {
  const dates: string[] = []
  for (let date = window.start; ; date = addCalendarDays(date, 1)) {
    dates.push(date)
    if (date === window.end) return dates
  }
}

function scrollBehavior(): ScrollBehavior {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'
}

export function TimelineDateNavigation({ day, today, onDay }: {
  day: string
  today: string
  onDay: (day: string) => void
}) {
  const { preferences } = useCalendarPreferences()
  const [pickerOpen, setPickerOpen] = useState(false)
  const [dateWindow, setDateWindow] = useState(() => dateWindowAround(day))
  const [centerRequest, setCenterRequest] = useState(0)
  const [todayVisible, setTodayVisible] = useState(true)
  const stripRef = useRef<HTMLElement | null>(null)
  const pendingExtension = useRef<PendingExtension | null>(null)
  const centerOnSelection = useRef(true)
  const focusSelection = useRef(false)
  const centeredOnce = useRef(false)
  const dates = useMemo(() => datesInWindow(dateWindow), [dateWindow])
  const dayDate = new Date(day + 'T12:00:00')
  const dateLabel = format(dayDate, day.slice(0, 4) === today.slice(0, 4) ? 'EEEE, MMMM d' : 'EEEE, MMMM d, yyyy')

  function selectDay(nextDay: string, forceCenter = false) {
    if (nextDay !== day || forceCenter) {
      centerOnSelection.current = true
      if (forceCenter) setCenterRequest(request => request + 1)
    }
    setDateWindow(current => nextDay >= current.start && nextDay <= current.end
      ? current
      : dateWindowAround(nextDay))
    onDay(nextDay)
  }

  const updateTodayVisibility = useCallback(() => {
    const strip = stripRef.current
    if (!strip) return

    const todayButton = strip.querySelector<HTMLButtonElement>(`[data-date="${today}"]`)
    if (!todayButton) {
      setTodayVisible(false)
      return
    }

    const stripBounds = strip.getBoundingClientRect()
    const todayBounds = todayButton.getBoundingClientRect()
    const fadeInset = 12
    const visible = todayBounds.left >= stripBounds.left + fadeInset
      && todayBounds.right <= stripBounds.right - fadeInset
    setTodayVisible(current => current === visible ? current : visible)
  }, [today])

  useLayoutEffect(() => {
    const strip = stripRef.current
    if (!strip) return

    const extension = pendingExtension.current
    if (extension) {
      if (extension.direction === 'before') strip.scrollLeft += strip.scrollWidth - extension.previousWidth
      pendingExtension.current = null
    }

    const selected = strip.querySelector<HTMLButtonElement>(`[data-date="${day}"]`)
    if (!selected) return

    if (centerOnSelection.current) {
      const stripRect = strip.getBoundingClientRect()
      const selectedRect = selected.getBoundingClientRect()
      const left = strip.scrollLeft + selectedRect.left - stripRect.left - (strip.clientWidth - selected.clientWidth) / 2
      strip.scrollTo({ left, behavior: centeredOnce.current ? scrollBehavior() : 'auto' })
      centeredOnce.current = true
      centerOnSelection.current = false
    }

    updateTodayVisibility()

    if (focusSelection.current) {
      selected.focus({ preventScroll: true })
      focusSelection.current = false
    }
  }, [day, dateWindow, centerRequest, updateTodayVisibility])

  function extendWindow(direction: PendingExtension['direction']) {
    const strip = stripRef.current
    if (!strip || pendingExtension.current) return
    pendingExtension.current = { previousWidth: strip.scrollWidth, direction }
    setDateWindow(current => direction === 'before'
      ? { ...current, start: addCalendarDays(current.start, -DATE_WINDOW_EXTENSION) }
      : { ...current, end: addCalendarDays(current.end, DATE_WINDOW_EXTENSION) })
  }

  function onStripScroll() {
    const strip = stripRef.current
    if (!strip) return
    updateTodayVisibility()
    if (pendingExtension.current) return
    const remaining = strip.scrollWidth - strip.clientWidth - strip.scrollLeft
    if (strip.scrollLeft <= DATE_EDGE_THRESHOLD) extendWindow('before')
    else if (remaining <= DATE_EDGE_THRESHOLD) extendWindow('after')
  }

  function scrollDates(direction: -1 | 1) {
    const strip = stripRef.current
    if (!strip) return
    const firstDate = strip.querySelector<HTMLButtonElement>('[data-date]')
    if (!firstDate) return
    const gap = Number.parseFloat(window.getComputedStyle(strip).columnGap) || 0
    const weekWidth = 7 * firstDate.getBoundingClientRect().width + 6 * gap
    strip.scrollBy({ left: direction * weekWidth, behavior: scrollBehavior() })
  }

  function onDateKeyDown(event: KeyboardEvent<HTMLButtonElement>, date: string) {
    const offset = event.key === 'ArrowLeft' ? -1
      : event.key === 'ArrowRight' ? 1
        : event.key === 'PageUp' ? -7
          : event.key === 'PageDown' ? 7
            : 0
    if (!offset) return
    event.preventDefault()
    focusSelection.current = true
    selectDay(addCalendarDays(date, offset))
  }

  function returnToToday() {
    selectDay(today, true)
    setPickerOpen(false)
  }

  const showReturnToToday = day !== today || !todayVisible

  return (
    <header className={styles.dateNavigation}>
      <div className={styles.dateHeadingBlock}>
        <Popover open={pickerOpen} onOpenChange={setPickerOpen}>
          <h1 className={`font-heading ${styles.dateHeading}`}>
            <PopoverTrigger asChild>
              <button type="button" className={styles.datePickerTrigger} aria-label={`Choose date, ${format(dayDate, 'EEEE, MMMM d, yyyy')}`}>
                <time dateTime={day}>{dateLabel}</time>
                <ChevronDown aria-hidden="true" className={styles.dateChevron} />
              </button>
            </PopoverTrigger>
          </h1>
          <PopoverContent side="bottom" align="start" sideOffset={8} className={`w-auto p-0 ${styles.datePickerContent}`}>
            <Calendar key={day} mode="single" selected={dayDate} defaultMonth={dayDate} weekStartsOn={preferences.firstDay}
              onSelect={date => { if (date) selectDay(localDateKey(date)); setPickerOpen(false) }} />
            {day !== today && <div className={styles.calendarFooter}>
              <button type="button" onClick={returnToToday}>Return to today</button>
            </div>}
          </PopoverContent>
        </Popover>
        <div className={styles.returnTodaySlot}>
          <button type="button" className={styles.returnToday} data-visible={showReturnToToday}
            aria-hidden={!showReturnToToday} disabled={!showReturnToToday} onClick={returnToToday}>
            Return to today?
          </button>
        </div>
      </div>

      <div className={styles.dateStripRegion}>
        <button type="button" className={`${styles.dateStripArrow} ${styles.dateStripArrowEarlier}`} aria-label="Scroll to earlier dates" onClick={() => scrollDates(-1)}>
          <ChevronLeft aria-hidden="true" />
        </button>
        <div className={styles.dateStripViewport}>
          <nav ref={stripRef} aria-label="Dates" className={styles.dateStrip} onScroll={onStripScroll}>
            {dates.map(date => {
              const value = new Date(date + 'T12:00:00')
              const selected = date === day
              const isToday = date === today
              return (
                <button key={date} data-date={date} type="button" aria-label={format(value, 'EEEE, MMMM d, yyyy') + (isToday ? ', today' : '')}
                  aria-pressed={selected} aria-current={isToday ? 'date' : undefined} tabIndex={selected ? 0 : -1}
                  onClick={() => selectDay(date)} onKeyDown={event => onDateKeyDown(event, date)}>
                  <span>{format(value, 'EEE')}</span>
                  <span className={styles.dateNumber}>{format(value, 'd')}{isToday && !selected && <span aria-hidden="true" className={styles.todayDot} />}</span>
                </button>
              )
            })}
          </nav>
        </div>
        <button type="button" className={`${styles.dateStripArrow} ${styles.dateStripArrowLater}`} aria-label="Scroll to later dates" onClick={() => scrollDates(1)}>
          <ChevronRight aria-hidden="true" />
        </button>
      </div>
    </header>
  )
}

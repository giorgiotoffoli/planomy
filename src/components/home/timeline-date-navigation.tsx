'use client'

import { format } from 'date-fns'
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Calendar } from '@/components/ui/calendar'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useCalendarPreferences } from '@/components/settings/calendar-preferences-provider'
import { homeTimelineWeek } from '@/lib/home-timeline'
import { addCalendarDays, localDateKey } from '@/lib/today'
import { useState } from 'react'
import styles from './home-timeline.module.css'

export function TimelineDateNavigation({ day, today, onDay }: {
  day: string
  today: string
  onDay: (day: string) => void
}) {
  const { preferences } = useCalendarPreferences()
  const [pickerOpen, setPickerOpen] = useState(false)
  const dayDate = new Date(day + 'T12:00:00')
  const week = homeTimelineWeek(day, preferences.firstDay)

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <p className="mb-0.5 text-sm font-medium text-muted-foreground">{format(dayDate, 'EEEE')}</p>
          <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">
            <time dateTime={day}>{format(dayDate, day.slice(0, 4) === today.slice(0, 4) ? 'MMMM d' : 'MMMM d, yyyy')}</time>
          </h1>
        </div>
        <div className="flex items-center gap-0.5">
          <Button type="button" variant="outline" size="sm" onClick={() => onDay(today)}>Today</Button>
          <Button type="button" variant="ghost" size="icon-sm" aria-label="Previous day" onClick={() => onDay(addCalendarDays(day, -1))}><ChevronLeft /></Button>
          <Button type="button" variant="ghost" size="icon-sm" aria-label="Next day" onClick={() => onDay(addCalendarDays(day, 1))}><ChevronRight /></Button>
          <Popover open={pickerOpen} onOpenChange={setPickerOpen}>
            <PopoverTrigger asChild>
              <Button type="button" variant="ghost" size="icon-sm" aria-label="Choose a date"><CalendarDays /></Button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-auto p-0">
              <Calendar mode="single" selected={dayDate} defaultMonth={dayDate} weekStartsOn={preferences.firstDay}
                onSelect={date => { if (date) onDay(localDateKey(date)); setPickerOpen(false) }} />
            </PopoverContent>
          </Popover>
        </div>
      </div>
      <nav aria-label="Timeline week" className={styles.week}>
        <Button type="button" variant="ghost" size="icon-sm" className={styles.weekArrow} aria-label="Previous week" onClick={() => onDay(addCalendarDays(day, -7))}><ChevronLeft /></Button>
        {week.map(date => {
          const value = new Date(date + 'T12:00:00')
          return (
            <button key={date} type="button" aria-label={format(value, 'EEEE, MMMM d, yyyy')}
              aria-pressed={date === day} aria-current={date === today ? 'date' : undefined} onClick={() => onDay(date)}>
              <span>{format(value, 'EEE')}</span>
              <span>{value.getDate()}</span>
            </button>
          )
        })}
        <Button type="button" variant="ghost" size="icon-sm" className={styles.weekArrow} aria-label="Next week" onClick={() => onDay(addCalendarDays(day, 7))}><ChevronRight /></Button>
      </nav>
    </div>
  )
}

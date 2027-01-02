'use client'

import Link from 'next/link'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import type { TimeFormat } from '@/lib/calendar-preferences'
import { formatReminderTime, reminderHref, type Reminder } from '@/lib/reminders'
import styles from './reminders.module.css'

function ReminderPopover({ reminders, timeFormat, pin = false, overflow = false }: {
  reminders: readonly Reminder[]
  timeFormat: TimeFormat
  pin?: boolean
  overflow?: boolean
}) {
  const first = reminders[0]
  const time = formatReminderTime(first.notify_at, timeFormat)
  const name = first.title ?? 'Reminder'
  const caption = overflow ? `+${reminders.length} more`
    : reminders.length > 1 ? `${name} +${reminders.length - 1}` : name
  const label = overflow ? `${reminders.length} more reminders` : `Reminder: ${caption} at ${time}`

  return (
    <Popover>
      <PopoverTrigger asChild>
        <button type="button" data-no-schedule data-no-drag className={pin ? styles.pin : styles.component} aria-label={label} title={label}>
          <span aria-hidden="true" className={styles.bellEmoji}>🔔</span>
          <span className={styles.reminderCaption}>{caption}</span>
          {!pin && !overflow && <time dateTime={first.notify_at}>{time}</time>}
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-64 p-1.5" aria-label="Reminders">
        <ul className={styles.popoverList}>
          {reminders.map(reminder => <li key={reminder.id}>
            <Link href={reminderHref(reminder.id)}>
              <time dateTime={reminder.notify_at}>{formatReminderTime(reminder.notify_at, timeFormat)}</time>
              <span className="break-words">{reminder.title ?? 'Reminder'}</span>
            </Link>
          </li>)}
        </ul>
      </PopoverContent>
    </Popover>
  )
}

export function TimelineReminderStrip({ clusters, timeFormat }: {
  clusters: readonly Reminder[][]
  timeFormat: TimeFormat
}) {
  if (!clusters.length) return null
  const overflow = clusters.slice(3).flat()
  return (
    <div className={styles.strip} role="group" aria-label="Timeline reminders" data-timeline-reminders>
      {clusters.slice(0, 3).map(cluster => <ReminderPopover key={cluster[0].id} reminders={cluster} timeFormat={timeFormat} />)}
      {overflow.length > 0 && <ReminderPopover reminders={overflow} timeFormat={timeFormat} overflow />}
    </div>
  )
}

export function TimelineReminderPin({ reminders, timeFormat }: { reminders?: readonly Reminder[]; timeFormat: TimeFormat }) {
  return reminders?.length ? <ReminderPopover reminders={reminders} timeFormat={timeFormat} pin /> : null
}

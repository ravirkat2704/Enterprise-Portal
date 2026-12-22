import { useMemo, useState } from 'react'
import { CalendarClock } from 'lucide-react'
import type { ActivityItem } from '../../services/workspaceService'
import { CommandCard, CommandEmptyBlock } from './CommandPrimitives'

function formatActionLabel(action?: string): string {
  if (!action) return ''
  return action
    .replace(/[._]+/g, ' ')
    .replace(/\b\w/g, (ch) => ch.toUpperCase())
}

function toLocalDateKey(value: string): string {
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return ''
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export function ActivityLedgerPanel({
  activity,
  title,
  subtitle,
  emptyText = 'No activity recorded yet.',
}: {
  activity: ActivityItem[]
  title: string
  subtitle: string
  emptyText?: string
}) {
  const [selectedDate, setSelectedDate] = useState('')
  const [page, setPage] = useState(1)
  const [prevDate, setPrevDate] = useState(selectedDate)
  const pageSize = 10

  if (prevDate !== selectedDate) {
    setPrevDate(selectedDate)
    setPage(1)
  }

  const filtered = useMemo(() => {
    if (!selectedDate) return activity
    return activity.filter((ev) => toLocalDateKey(ev.createdAt) === selectedDate)
  }, [activity, selectedDate])

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize))
  const currentPage = Math.min(page, totalPages)
  const paged = useMemo(() => {
    const start = (currentPage - 1) * pageSize
    return filtered.slice(start, start + pageSize)
  }, [filtered, currentPage])

  const rangeStart = filtered.length === 0 ? 0 : (currentPage - 1) * pageSize + 1
  const rangeEnd = Math.min(currentPage * pageSize, filtered.length)

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-2 rounded-xl border border-border bg-surface px-3 py-1.5 text-xs font-semibold text-text">
            <span className="text-muted">Date</span>
            <input
              type="date"
              aria-label="Filter activity by date"
              value={selectedDate}
              onChange={(event) => setSelectedDate(event.target.value)}
              className="bg-transparent text-xs font-semibold text-text outline-none"
            />
          </label>
          {selectedDate && (
            <button
              type="button"
              onClick={() => setSelectedDate('')}
              className="sr-btn-glass rounded-xl px-3 py-1.5 text-xs font-semibold text-text"
            >
              Show all dates
            </button>
          )}
        </div>
        <span className="rounded-xl border border-border bg-surface px-3 py-1.5 text-xs font-medium text-muted tabular-nums">
          {filtered.length === 0
            ? '0 events'
            : `${rangeStart}–${rangeEnd} of ${filtered.length} events`}
        </span>
      </div>

      <CommandCard
        title={title}
        subtitle={
          selectedDate
            ? `Showing activity for ${new Date(`${selectedDate}T00:00:00`).toLocaleDateString(undefined, { dateStyle: 'medium' })}`
            : `${subtitle} · All dates`
        }
      >
        <div className="divide-y divide-border px-4 sm:px-6">
          {paged.map((event) => {
            const actionLabel = formatActionLabel(event.action)
            return (
              <div
                key={event.id}
                className="flex flex-col gap-2.5 py-4 sm:flex-row sm:items-center sm:justify-between sm:gap-4"
              >
                <div className="flex min-w-0 flex-1 items-start gap-3.5">
                  <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary-soft text-primary">
                    <CalendarClock className="size-4.5" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <b className="block truncate text-sm font-semibold text-text">
                      {event.summary}
                    </b>
                    {(actionLabel || event.actorName) && (
                      <p className="mt-1 truncate text-xs text-muted">
                        {actionLabel}
                        {actionLabel && event.actorName ? ' · ' : ''}
                        {event.actorName ? `by ${event.actorName}` : ''}
                      </p>
                    )}
                  </div>
                </div>
                <time className="pl-13 text-xs font-medium text-muted sm:shrink-0 sm:pl-0 tabular-nums">
                  {new Date(event.createdAt).toLocaleString(undefined, {
                    dateStyle: 'medium',
                    timeStyle: 'short',
                  })}
                </time>
              </div>
            )
          })}
          {paged.length === 0 && (
            <CommandEmptyBlock
              text={selectedDate ? 'No activity recorded on this date.' : emptyText}
            />
          )}
        </div>

        {filtered.length > pageSize && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border bg-slate-50/60 px-4 py-3 sm:px-6">
            <span className="text-xs font-medium text-muted tabular-nums">
              Page {currentPage} of {totalPages}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={currentPage <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="sr-btn-glass rounded-xl px-3.5 py-1.5 text-xs font-semibold text-text disabled:opacity-45"
              >
                Previous
              </button>
              <button
                type="button"
                disabled={currentPage >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="sr-btn-glass rounded-xl px-3.5 py-1.5 text-xs font-semibold text-text disabled:opacity-45"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </CommandCard>
    </div>
  )
}

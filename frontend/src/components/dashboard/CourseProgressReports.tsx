import { useMemo, useState } from 'react'
import { displayCourseDate } from '../../lib/courseDates'
import type { CourseRequestRecord } from '../../types/courses'
import { CommandCard } from './CommandPrimitives'

type Period = 'all' | 'monthly' | 'yearly' | 'custom'

export function CourseProgressReports({ requests, scope }: { requests: CourseRequestRecord[]; scope: string }) {
  const [period, setPeriod] = useState<Period>('all')
  const [month, setMonth] = useState('')
  const [year, setYear] = useState(String(new Date().getFullYear()))
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState('all')
  const range = useMemo(() => {
    if (period === 'monthly') {
      if (!month) return null
      const [y, m] = month.split('-').map(Number)
      return [month + '-01', new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10)]
    }
    if (period === 'yearly') return /^\d{4}$/.test(year) ? [`${year}-01-01`, `${year}-12-31`] : null
    if (period === 'custom') return from && to && from <= to ? [from, to] : null
    return ['', '']
  }, [period, month, year, from, to])
  const rows = useMemo(() => requests.filter((r) => {
    if (r.status !== 'approved' || !range) return false
    if (period !== 'all' && (!r.dates || r.dates.endDate < range[0] || r.dates.startDate > range[1])) return false
    if (status !== 'all' && r.dates?.status !== status) return false
    const q = search.trim().toLowerCase()
    return !q || [r.employee.fullName, r.employee.email, r.course?.name, r.organization?.name, r.manager?.fullName]
      .some((v) => v?.toLowerCase().includes(q))
  }), [requests, range, period, status, search])

  function download() {
    const values = [
      ['Employee', 'Employee ID', 'Email', 'Organization', 'Manager', 'Course', 'Months', 'Start', 'End', 'Total days', 'Days left', 'Progress %', 'Status'],
      ...rows.map((r) => [r.employee.fullName, r.employee.membershipId ?? r.employee.userId, r.employee.email, r.organization?.name ?? '', r.manager?.fullName ?? '', r.course?.name ?? '', r.durationMonths,
        r.dates?.startDate ?? '', r.dates?.endDate ?? '', r.dates?.totalDays ?? '', r.dates?.daysLeft ?? '', r.dates?.progressPercent ?? '', r.dates?.status ?? 'Dates pending']),
    ]
    const csv = values.map((row) => row.map((v) => `"${String(v).replaceAll('"', '""')}"`).join(',')).join('\r\n')
    const url = URL.createObjectURL(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' }))
    const link = document.createElement('a')
    link.href = url
    link.download = 'course-progress-report.csv'
    link.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  const field = 'rounded-xl border border-border bg-white px-3 py-2 text-xs text-text'
  return (
    <CommandCard title="Course progress reports" subtitle={scope} padded>
      <div className="space-y-4">
        <div className="flex flex-wrap gap-2">
          <select className={field} aria-label="Report period" value={period} onChange={(e) => setPeriod(e.target.value as Period)}>
            <option value="all">All dates</option><option value="monthly">Monthly</option><option value="yearly">Yearly</option><option value="custom">Custom</option>
          </select>
          {period === 'monthly' && <input className={field} aria-label="Report month" type="month" value={month} onChange={(e) => setMonth(e.target.value)} />}
          {period === 'yearly' && <input className={field} aria-label="Report year" type="number" min="1900" max="9999" value={year} onChange={(e) => setYear(e.target.value)} />}
          {period === 'custom' && <>
            <input className={field} aria-label="Start date" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
            <input className={field} aria-label="End date" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          </>}
          <select className={field} aria-label="Course status" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="all">All statuses</option><option value="upcoming">Upcoming</option><option value="active">Active</option><option value="completed">Completed</option>
          </select>
          <input className={field} aria-label="Search course reports" placeholder="Employee, course, organization or manager" value={search} onChange={(e) => setSearch(e.target.value)} />
          <button type="button" className="sr-btn-primary rounded-xl px-4 py-2 text-xs font-semibold disabled:opacity-50" disabled={!rows.length || !range} onClick={download}>Download CSV</button>
        </div>
        {!range && <p className="text-xs text-rose-700">Select a valid period. The start date must be on or before the end date.</p>}
        <div className="flex flex-wrap gap-2 text-xs">
          <span className="apple-glass-pill">Assignments: {rows.length}</span>
          <span className="apple-glass-pill">Employees: {new Set(rows.map((r) => r.employee.userId)).size}</span>
          {(['upcoming', 'active', 'completed'] as const).map((s) => <span key={s} className="apple-glass-pill capitalize">{s}: {rows.filter((r) => r.dates?.status === s).length}</span>)}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs text-text">
            <thead className="border-b border-border text-muted"><tr>{['Employee', 'Organization / Manager', 'Course', 'Duration', 'Start / End', 'Total / Left', 'Progress', 'Status'].map((h) => <th key={h} className="whitespace-nowrap px-3 py-2">{h}</th>)}</tr></thead>
            <tbody>{rows.map((r) => <tr key={r.id} className="border-b border-border/60 align-top">
              <td className="px-3 py-3"><b>{r.employee.fullName || 'Unavailable'}</b><div className="text-muted">{r.employee.email}</div><div className="text-muted">ID: {r.employee.membershipId ?? r.employee.userId}</div></td>
              <td className="px-3 py-3">{r.organization?.name ?? 'Unassigned'}<div className="text-muted">{r.manager?.fullName ?? 'Unassigned'}</div></td>
              <td className="px-3 py-3">{r.course?.name ?? 'Unavailable'}</td><td className="whitespace-nowrap px-3 py-3">{r.durationMonths} months</td>
              <td className="whitespace-nowrap px-3 py-3">{displayCourseDate(r.dates?.startDate)}<div className="text-muted">{displayCourseDate(r.dates?.endDate)}</div></td>
              <td className="px-3 py-3">{r.dates ? `${r.dates.totalDays} / ${r.dates.daysLeft}` : 'Pending'}</td>
              <td className="px-3 py-3">{r.dates ? `${r.dates.progressPercent}%` : '—'}</td>
              <td className="px-3 py-3 capitalize">{r.dates?.status ?? 'Dates pending'}{r.dates?.source === 'login_estimate' && <div className="text-muted">Estimated dates</div>}</td>
            </tr>)}</tbody>
          </table>
          {!rows.length && <p className="py-4 text-xs text-muted">No approved course assignments match these filters.</p>}
        </div>
        <p className="text-[11px] text-muted">Date filters include assignments overlapping the selected period. Progress and days left are as of today.</p>
      </div>
    </CommandCard>
  )
}

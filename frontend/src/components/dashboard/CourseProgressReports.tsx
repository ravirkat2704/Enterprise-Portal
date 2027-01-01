import { useMemo, useState } from 'react'
import { displayCourseDate } from '../../lib/courseDates'
import type { CourseReportFilters, CourseRequestRecord } from '../../types/courses'
import { CourseTimeBar } from './CourseTimeBar'

export type CourseExportFormat = 'PDF' | 'CSV' | 'Excel' | 'Word' | 'TXT'

export function CourseReportControls({ requests, showOrganizations = false, busy, onExport }: {
  requests: CourseRequestRecord[]
  showOrganizations?: boolean
  busy: boolean
  onExport: (format: CourseExportFormat, filters: CourseReportFilters) => void
}) {
  const [period, setPeriod] = useState<'all' | 'monthly' | 'yearly' | 'custom'>('all')
  const [month, setMonth] = useState('')
  const [year, setYear] = useState(String(new Date().getFullYear()))
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [employeeId, setEmployeeId] = useState('')
  const [courseId, setCourseId] = useState('')
  const [managerId, setManagerId] = useState('')
  const [organizationId, setOrganizationId] = useState('')
  const [courseStatus, setCourseStatus] = useState<NonNullable<CourseReportFilters['courseStatus']> | ''>('')
  const approved = useMemo(() => requests.filter((r) => r.status === 'approved'), [requests])
  const filters = useMemo<CourseReportFilters | null>(() => {
    let range: { from?: string; to?: string } = {}
    if (period === 'monthly') {
      if (!/^\d{4}-\d{2}$/.test(month)) return null
      const [y = 0, m = 0] = month.split('-').map(Number)
      range = { from: `${month}-01`, to: new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10) }
    }
    if (period === 'yearly') {
      if (!/^\d{4}$/.test(year)) return null
      range = { from: `${year}-01-01`, to: `${year}-12-31` }
    }
    if (period === 'custom') {
      if (!from || !to || from > to) return null
      range = { from, to }
    }
    return { ...range, ...(employeeId ? { employeeId } : {}), ...(courseId ? { courseId } : {}),
      ...(managerId ? { managerId } : {}), ...(organizationId ? { organizationId } : {}), ...(courseStatus ? { courseStatus } : {}) }
  }, [period, month, year, from, to, employeeId, courseId, managerId, organizationId, courseStatus])
  const rows = approved.filter((r) => filters && (!filters.employeeId || r.employee.userId === filters.employeeId) &&
    (!filters.courseId || r.course?.id === filters.courseId) && (!filters.managerId || r.manager?.membershipId === filters.managerId) &&
    (!filters.organizationId || r.organization?.id === filters.organizationId) && (!filters.courseStatus || r.dates?.status === filters.courseStatus) &&
    (!filters.from || (r.dates && r.dates.endDate >= filters.from)) && (!filters.to || (r.dates && r.dates.startDate <= filters.to)))
  const employees = [...new Map(approved.map((r) => [r.employee.userId, r.employee.fullName])).entries()]
  const courses = [...new Map(approved.flatMap((r) => r.course ? [[r.course.id, r.course.name] as const] : [])).entries()]
  const managers = [...new Map(approved.flatMap((r) => r.manager ? [[r.manager.membershipId, r.manager.fullName] as const] : [])).entries()]
  const organizations = [...new Map(approved.flatMap((r) => r.organization ? [[r.organization.id, r.organization.name] as const] : [])).entries()]
  const choices: Array<[string, string, (value: string) => void, Array<readonly [string, string]>]> = [
    ['Employee', employeeId, setEmployeeId, employees], ['Course', courseId, setCourseId, courses],
    ['Manager', managerId, setManagerId, managers],
    ...(showOrganizations ? [['Organization', organizationId, setOrganizationId, organizations] as [string, string, (value: string) => void, Array<readonly [string, string]>]] : []),
  ]
  const field = 'rounded-xl border border-border bg-white px-3 py-2 text-xs text-text'
  return <div className="space-y-4">
    <div className="flex flex-wrap gap-2">
      <select className={field} aria-label="Course report period" value={period} onChange={(e) => setPeriod(e.target.value as typeof period)}>
        <option value="all">All dates</option><option value="monthly">Monthly</option><option value="yearly">Yearly</option><option value="custom">Custom</option>
      </select>
      {period === 'monthly' && <input className={field} type="month" aria-label="Report month" value={month} onChange={(e) => setMonth(e.target.value)} />}
      {period === 'yearly' && <input className={field} type="number" min="1900" max="9999" aria-label="Report year" value={year} onChange={(e) => setYear(e.target.value)} />}
      {period === 'custom' && <><input className={field} type="date" aria-label="Start date" value={from} onChange={(e) => setFrom(e.target.value)} /><input className={field} type="date" aria-label="End date" value={to} onChange={(e) => setTo(e.target.value)} /></>}
      {choices.map(([label, value, setter, options]) =>
        <select key={label} className={field} aria-label={label} value={value} onChange={(e) => setter(e.target.value)}>
          <option value="">All {label === 'Employee' ? 'employees' : label === 'Course' ? 'courses' : label === 'Manager' ? 'managers' : 'organizations'}</option>
          {options.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select>)}
      <select className={field} aria-label="Course status" value={courseStatus} onChange={(e) => setCourseStatus(e.target.value as typeof courseStatus)}>
        <option value="">All statuses</option><option value="upcoming">Upcoming</option><option value="active">Active</option><option value="completed">Completed</option>
      </select>
    </div>
    {!filters && <p className="text-xs text-rose-700">Select a valid date range.</p>}
    <div className="overflow-x-auto"><table className="w-full text-left text-xs text-text">
      <thead><tr>{['Employee', 'Organization / Manager', 'Course', 'Duration', 'Registration / Start / End', 'Total / Left', 'Time elapsed', 'Status'].map((s) => <th key={s} className="whitespace-nowrap border-b border-border px-2 py-2">{s}</th>)}</tr></thead>
      <tbody>{rows.map((r) => <tr key={r.id} className="border-b border-border/60 align-top">
        <td className="px-2 py-2"><b>{r.employee.fullName}</b><div>{r.employee.email}</div><div>ID: {r.employee.membershipId ?? r.employee.userId}</div></td>
        <td className="px-2 py-2">{r.organization?.name ?? 'Unassigned'}<div>{r.manager?.fullName ?? 'Unassigned'}</div></td>
        <td className="px-2 py-2">{r.course?.name ?? 'Unavailable'}</td><td className="px-2 py-2">{r.durationMonths} months</td>
        <td className="whitespace-nowrap px-2 py-2">{displayCourseDate(r.registrationDate)}<div>{displayCourseDate(r.dates?.startDate)}</div><div>{displayCourseDate(r.dates?.endDate)}</div></td>
        <td className="px-2 py-2">{r.dates ? `${r.dates.totalDays} / ${r.dates.daysLeft}` : 'Pending'}</td>
        <td className="min-w-44 px-2 py-2">{r.dates ? <CourseTimeBar {...r.dates} /> : '—'}</td><td className="px-2 py-2 capitalize">{r.dates?.status ?? 'Dates pending'}</td>
      </tr>)}</tbody>
    </table></div>
    {!rows.length && <p className="text-xs text-muted">No matching approved course assignments.</p>}
    <p className="text-[11px] text-muted">Reports include courses overlapping the selected period. Time and days left are calculated as of today.</p>
    <div className="flex flex-wrap gap-2">{(['PDF', 'CSV', 'Excel', 'Word', 'TXT'] as const).map((format) =>
      <button key={format} type="button" className="sr-btn-glass rounded-xl px-3 py-2 text-xs font-semibold disabled:opacity-50" disabled={busy || !filters || !rows.length}
        onClick={() => filters && onExport(format, filters)}>Export {format}</button>)}</div>
  </div>
}

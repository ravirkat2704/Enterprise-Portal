import type { CourseRequestRecord } from '../../types/courses'
import { CommandCard } from './CommandPrimitives'

export function CourseApprovalHistory({ requests, employeeView = false }: {
  requests: CourseRequestRecord[]
  employeeView?: boolean
}) {
  const decisions = requests.filter((request) => request.status === 'approved' || request.status === 'rejected')
    .sort((a, b) => new Date(b.decidedAt ?? b.requestedAt).getTime() - new Date(a.decidedAt ?? a.requestedAt).getTime())
  const latest = decisions.find((request) => request.status === 'approved')

  if (employeeView) {
    if (!latest) return null
    const firstName = latest.employee.fullName.split(' ')[0] || 'there'
    const courseTitle = latest.course?.name
    return (
      <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-emerald-950">
        <p className="text-sm font-bold">Hey {firstName}, you are now {courseTitle ? `a ${courseTitle} Intern` : 'a course intern'}!</p>
        <p className="mt-1 text-xs">Organization: {latest.organization?.name ?? 'Unavailable'}</p>
        <p className="mt-1 text-xs">Manager: {latest.manager?.fullName || 'Unavailable'}</p>
      </div>
    )
  }

  return (
    <CommandCard title="Course decision history" subtitle="Previous and recent decisions from the course records" padded>
      {decisions.length === 0 ? <p className="text-xs text-muted">No course decisions yet.</p> : (
        <div className="space-y-2">
          {decisions.map((request) => (
            <div key={request.id} className="rounded-xl border border-border bg-white/70 p-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <b className="text-text">{request.course?.name ?? 'Course unavailable'}</b>
                <span className={request.status === 'approved' ? 'font-semibold text-emerald-700' : 'font-semibold text-rose-700'}>{request.status === 'approved' ? 'Approved' : 'Declined'}</span>
              </div>
              <p className="mt-1 text-muted">Employee: {request.employee.fullName || 'Unavailable'}</p>
              <p className="mt-1 text-muted">Organization: {request.organization?.name ?? 'Unavailable'} · Manager: {request.manager?.fullName || 'Unavailable'}</p>
              <p className="mt-1 text-muted">Decision date: {request.decidedAt ? new Date(request.decidedAt).toLocaleDateString() : 'Unavailable'}</p>
              {request.status === 'rejected' && request.decisionReason && <p className="mt-1 text-muted">Reason: {request.decisionReason}</p>}
            </div>
          ))}
        </div>
      )}
    </CommandCard>
  )
}

export function CourseTimeBar({ totalDays, daysLeft, progressPercent }: {
  totalDays: number
  daysLeft: number
  progressPercent: number
}) {
  const elapsed = Math.max(0, Math.min(100, progressPercent))
  const remaining = 100 - elapsed
  return (
    <div className="space-y-1.5 text-xs">
      <div className="flex flex-wrap justify-between gap-2 font-semibold">
        <span>Elapsed {elapsed}%</span><span>Remaining {remaining}%</span>
      </div>
      <div className="flex h-3 overflow-hidden rounded-full bg-slate-200" role="img"
        aria-label={`${elapsed}% elapsed, ${remaining}% remaining`}>
        <div className="h-full bg-emerald-600" style={{ width: `${elapsed}%` }} />
        <div className="h-full bg-blue-400" style={{ width: `${remaining}%` }} />
      </div>
      <p>{totalDays - daysLeft} days elapsed · {daysLeft} days left · {totalDays} total days</p>
    </div>
  )
}

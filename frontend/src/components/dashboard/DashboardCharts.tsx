import { useId, useState } from 'react'

const CHART_PALETTE = ['#2563eb', '#0d9488', '#38bdf8', '#6366f1', '#64748b'] as const

export function KpiSparkline({
  values,
  color = 'var(--primary)',
}: {
  values: number[]
  color?: string
}) {
  const gradId = useId()
  const pts = values.length >= 2 ? values : [2, 4, 3, 5, 4, 6]
  const min = Math.min(...pts)
  const max = Math.max(...pts)
  const span = Math.max(1, max - min)
  const w = 88
  const h = 28
  const coords = pts.map((v, i) => {
    const x = (i / (pts.length - 1)) * w
    const y = h - 4 - ((v - min) / span) * (h - 8)
    return [x, y] as const
  })
  const d = coords.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ')
  const area = `${d} L${w},${h} L0,${h} Z`
  const last = coords[coords.length - 1]

  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="h-7 w-22 shrink-0 overflow-visible" aria-hidden="true">
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.22" />
          <stop offset="100%" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={area} fill={`url(#${gradId})`} />
      <path d={d} fill="none" stroke={color} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx={last[0]} cy={last[1]} r="2.5" fill={color} />
    </svg>
  )
}

export function GlassAreaChart({
  data,
  height = 204,
  accentColor = '#2563eb',
}: {
  data: Array<{ label: string; value: number }>
  height?: number
  accentColor?: string
  secondaryColor?: string
}) {
  const gradId = useId()
  const [hoverIdx, setHoverIdx] = useState<number | null>(null)

  if (data.length === 0) {
    return <p className="py-10 text-center text-xs text-muted">No trend data available yet.</p>
  }

  const isSingle = data.length === 1
  const total = data.reduce((s, d) => s + d.value, 0)
  const peak = Math.max(...data.map((d) => d.value))
  const avg = Math.round(total / data.length)
  const rawMax = Math.max(1, peak)
  const max = Math.ceil(rawMax / 4) * 4
  const w = 540
  const padLeft = 36
  const padRight = 16
  const padY = 18
  const innerW = w - padLeft - padRight
  const innerH = height - padY * 2
  const yTicks = [max, Math.round(max * 0.66), Math.round(max * 0.33), 0]

  if (isSingle) {
    const item = data[0]
    const barH = Math.max(8, (item.value / max) * innerH)
    const cx = padLeft + innerW / 2
    const barW = 72
    const barY = padY + innerH - barH

    return (
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2 border-b border-border pb-3 text-xs">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-2.5 py-1">
            <span className="text-muted">Total</span>
            <b className="font-bold text-text tabular-nums">{total}</b>
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-[#eff6ff] px-2.5 py-1">
            <span className="text-[#1d4ed8]">Peak</span>
            <b className="font-bold text-[#1d4ed8] tabular-nums">{peak}</b>
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-2.5 py-1">
            <span className="text-muted">Avg</span>
            <b className="font-bold text-text tabular-nums">{avg}</b>
          </span>
        </div>

        <svg viewBox={`0 0 ${w} ${height}`} className="w-full overflow-visible">
          <defs>
            <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={accentColor} stopOpacity="0.95" />
              <stop offset="100%" stopColor="#38bdf8" stopOpacity="0.45" />
            </linearGradient>
          </defs>
          {yTicks.map((tickVal, idx) => {
            const y = padY + (innerH * idx) / 3
            return (
              <g key={`${tickVal}-${idx}`}>
                <text x={padLeft - 8} y={y + 3.5} textAnchor="end" fill="var(--muted)" fontSize="10" className="tabular-nums">
                  {tickVal}
                </text>
                <line x1={padLeft} x2={w - padRight} y1={y} y2={y} stroke="var(--border)" strokeDasharray="4 4" />
              </g>
            )
          })}
          <rect x={cx - barW / 2} y={barY} width={barW} height={barH} rx="12" fill={`url(#${gradId})`} />
          <text x={cx} y={barY - 8} textAnchor="middle" fill={accentColor} fontSize="12" fontWeight="700" className="tabular-nums">
            {item.value}
          </text>
        </svg>

        <div className="flex justify-center pl-9 pr-4 text-[11px] font-semibold text-text">
          <span>{item.label}</span>
        </div>
      </div>
    )
  }

  const pts = data
  const coords = pts.map((item, idx) => {
    const x = padLeft + (idx / (pts.length - 1)) * innerW
    const y = padY + innerH - (item.value / max) * innerH
    return { x, y, ...item }
  })

  const linePath = coords.reduce((acc, pt, idx) => {
    if (idx === 0) return `M${pt.x.toFixed(1)},${pt.y.toFixed(1)}`
    const prev = coords[idx - 1]
    const cx = ((prev.x + pt.x) / 2).toFixed(1)
    return `${acc} C${cx},${prev.y.toFixed(1)} ${cx},${pt.y.toFixed(1)} ${pt.x.toFixed(1)},${pt.y.toFixed(1)}`
  }, '')

  const areaPath = `${linePath} L${coords[coords.length - 1].x.toFixed(1)},${(padY + innerH).toFixed(1)} L${coords[0].x.toFixed(1)},${(padY + innerH).toFixed(1)} Z`
  const hovered = hoverIdx !== null ? coords[hoverIdx] : null

  return (
    <div className="space-y-3">
      {/* Mini Summary Strip */}
      <div className="flex flex-wrap items-center gap-2 border-b border-border pb-3 text-xs">
        <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-2.5 py-1">
          <span className="text-muted">Total</span>
          <b className="font-bold text-text tabular-nums">{total}</b>
        </span>
        <span className="inline-flex items-center gap-1.5 rounded-full bg-[#eff6ff] px-2.5 py-1">
          <span className="text-[#1d4ed8]">Peak</span>
          <b className="font-bold text-[#1d4ed8] tabular-nums">{peak}</b>
        </span>
        <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-2.5 py-1">
          <span className="text-muted">Avg</span>
          <b className="font-bold text-text tabular-nums">{avg}</b>
        </span>
      </div>

      <div className="relative min-w-0 overflow-hidden">
        <svg viewBox={`0 0 ${w} ${height}`} className="block h-auto w-full">
          <defs>
            <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={accentColor} stopOpacity="0.22" />
              <stop offset="100%" stopColor={accentColor} stopOpacity="0.0" />
            </linearGradient>
          </defs>

          {yTicks.map((tickVal, idx) => {
            const y = padY + (innerH * idx) / 3
            return (
              <g key={`${tickVal}-${idx}`}>
                <text
                  x={padLeft - 8}
                  y={y + 3.5}
                  textAnchor="end"
                  fill="var(--muted)"
                  fontSize="10"
                  className="tabular-nums"
                >
                  {tickVal}
                </text>
                <line
                  x1={padLeft}
                  x2={w - padRight}
                  y1={y}
                  y2={y}
                  stroke="var(--border)"
                  strokeDasharray="4 4"
                />
              </g>
            )
          })}

          {hovered && (
            <line
              x1={hovered.x}
              x2={hovered.x}
              y1={padY}
              y2={padY + innerH}
              stroke={accentColor}
              strokeOpacity="0.35"
              strokeDasharray="3 3"
            />
          )}

          <path d={areaPath} fill={`url(#${gradId})`} />
          <path d={linePath} fill="none" stroke={accentColor} strokeWidth="2.3" strokeLinecap="round" />

          {coords.map((pt, idx) => {
            const active = hoverIdx === idx
            return (
              <g key={`${pt.label}-${idx}`}>
                {active && <circle cx={pt.x} cy={pt.y} r="9" fill={accentColor} fillOpacity="0.16" />}
                <circle
                  cx={pt.x}
                  cy={pt.y}
                  r={active ? 5 : 3.5}
                  fill={active ? 'var(--surface)' : accentColor}
                  stroke={accentColor}
                  strokeWidth={active ? '2.5' : '1.5'}
                  className="transition-all duration-150"
                />
                <rect
                  x={pt.x - 24}
                  y={0}
                  width={48}
                  height={height}
                  fill="transparent"
                  className="cursor-pointer"
                  onMouseEnter={() => setHoverIdx(idx)}
                  onMouseLeave={() => setHoverIdx(null)}
                />
              </g>
            )
          })}
        </svg>

        <div
          className="mt-1 grid gap-1.5 pl-7 pr-2 text-center text-[10px] text-muted sm:text-[11px]"
          style={{ gridTemplateColumns: `repeat(${pts.length}, minmax(0, 1fr))` }}
        >
          {pts.map((d, i) => (
            <span
              key={`${d.label}-${i}`}
              title={d.label}
              className={'min-w-0 truncate tabular-nums ' + (hoverIdx === i ? 'font-semibold text-primary' : '')}
            >
              {d.label}
            </span>
          ))}
        </div>

        {hovered && (
          <div className="pointer-events-none absolute right-2 top-1 rounded-lg border border-border bg-surface px-2.5 py-1.5 text-xs font-medium text-text shadow-md">
            <span className="text-muted">{hovered.label}:</span>{' '}
            <span className="font-semibold text-primary tabular-nums">{hovered.value}</span>
          </div>
        )}
      </div>
    </div>
  )
}

export function GlassBarChart({
  items,
}: {
  items: Array<{ label: string; value: number; colorClass?: string }>
}) {
  const max = Math.max(1, ...items.map((item) => item.value))
  if (items.length === 0) {
    return <p className="py-8 text-center text-xs text-muted">No bar metrics yet.</p>
  }

  return (
    <div className="space-y-3.5">
      {items.map((item, idx) => {
        const pct = Math.round((item.value / max) * 100)
        const fallbackColor = CHART_PALETTE[idx % CHART_PALETTE.length]
        return (
          <div
            key={item.label}
            className="group rounded-lg border border-transparent px-2 py-1.5 transition hover:border-border hover:bg-bg/60"
          >
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="min-w-0 truncate font-medium text-text">{item.label}</span>
              <span className="shrink-0 rounded-full bg-bg px-2 py-0.5 text-[11px] font-semibold text-text tabular-nums">
                {item.value}
              </span>
            </div>
            <div className="mt-2 h-2.5 overflow-hidden rounded-full bg-bg">
              <div
                className={'h-full rounded-full transition-all duration-300 ' + (item.colorClass ?? '')}
                style={{
                  width: `${Math.max(4, pct)}%`,
                  ...(item.colorClass ? {} : { backgroundColor: fallbackColor }),
                }}
              />
            </div>
          </div>
        )
      })}
    </div>
  )
}

export function GlassDonutChart({
  segments,
  centerValue,
  centerLabel,
}: {
  segments: Array<{ label: string; value: number; color: string }>
  centerValue: string | number
  centerLabel: string
}) {
  const [activeSeg, setActiveSeg] = useState<string | null>(null)
  const total = Math.max(1, segments.reduce((sum, s) => sum + s.value, 0))
  const radius = 52
  const circumference = 2 * Math.PI * radius

  const arcs = segments.reduce<Array<{ label: string; value: number; color: string; length: number; offset: number; pct: number }>>(
    (acc, seg) => {
      const pct = Math.round((seg.value / total) * 100)
      const length = (seg.value / total) * circumference
      const prevOffset = acc.length > 0 ? acc[acc.length - 1].offset + acc[acc.length - 1].length : 0
      acc.push({ ...seg, length, offset: prevOffset, pct })
      return acc
    },
    [],
  )

  const highlighted = arcs.find((a) => a.label === activeSeg)

  return (
    <div className="flex flex-col items-center justify-center gap-5 sm:flex-row lg:flex-col 2xl:flex-row">
      <div className="relative grid size-36 shrink-0 place-items-center">
        <svg viewBox="0 0 132 132" className="size-36 -rotate-90">
          <circle
            cx="66"
            cy="66"
            r={radius}
            fill="none"
            stroke="var(--bg)"
            strokeWidth="14"
          />
          {arcs.map(
            (arc) =>
              arc.value > 0 && (
                <circle
                  key={arc.label}
                  cx="66"
                  cy="66"
                  r={radius}
                  fill="none"
                  stroke={arc.color}
                  strokeWidth={activeSeg === arc.label ? '17' : '14'}
                  strokeDasharray={`${Math.max(0, arc.length - 3)} ${circumference}`}
                  strokeDashoffset={-arc.offset}
                  strokeLinecap="round"
                  className="cursor-pointer transition-all duration-200"
                  opacity={activeSeg && activeSeg !== arc.label ? 0.45 : 1}
                  onMouseEnter={() => setActiveSeg(arc.label)}
                  onMouseLeave={() => setActiveSeg(null)}
                />
              ),
          )}
        </svg>
        <div className="pointer-events-none absolute text-center">
          <b className="block text-2xl font-bold text-text tabular-nums">
            {highlighted ? highlighted.value : centerValue}
          </b>
          <small className="text-[10px] font-medium uppercase tracking-wider text-muted">
            {highlighted ? highlighted.label : centerLabel}
          </small>
        </div>
      </div>

      <div className="w-full max-w-[220px] space-y-2 text-xs">
        {arcs.map((seg) => (
          <div
            key={seg.label}
            onMouseEnter={() => setActiveSeg(seg.label)}
            onMouseLeave={() => setActiveSeg(null)}
            className={
              'cursor-pointer rounded-lg px-2 py-1.5 transition ' +
              (activeSeg === seg.label ? 'bg-bg' : '')
            }
          >
            <div className="flex items-center justify-between text-xs">
              <span className="flex items-center gap-2 font-medium text-text">
                <i className="size-2.5 rounded-full" style={{ backgroundColor: seg.color }} />
                {seg.label}
              </span>
              <span className="font-semibold text-text tabular-nums">
                {seg.value} <small className="font-normal text-muted">({seg.pct}%)</small>
              </span>
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

export function GlassActivityTimeline({
  items,
  emptyText = 'No recent activity recorded.',
}: {
  items: Array<{ id: string; title: string; subtitle?: string; timestamp: string }>
  emptyText?: string
}) {
  if (items.length === 0) {
    return <p className="py-8 text-center text-xs text-muted">{emptyText}</p>
  }

  return (
    <ol className="relative space-y-4 border-l border-border pl-4">
      {items.map((item, idx) => (
        <li key={item.id} className="relative">
          <span
            className={
              'absolute -left-[20.5px] top-1.5 size-2 rounded-full ring-4 ring-surface ' +
              (idx === 0 ? 'bg-primary' : 'bg-muted/50')
            }
          />
          <p className="text-xs font-medium text-text">{item.title}</p>
          {item.subtitle && <p className="mt-0.5 text-xs text-muted">{item.subtitle}</p>}
          <p className="mt-1 text-[11px] text-muted tabular-nums">
            {new Date(item.timestamp).toLocaleString()}
          </p>
        </li>
      ))}
    </ol>
  )
}

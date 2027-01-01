export function courseToday(timezone = 'UTC', now = new Date()): string {
  try {
    return dateInZone(timezone, now)
  } catch {
    return now.toISOString().slice(0, 10)
  }
}

function dateInZone(timezone: string, now: Date): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now)
  const get = (type: string) => parts.find((part) => part.type === type)?.value
  return `${get('year')}-${get('month')}-${get('day')}`
}

export function courseEndDate(start: string, months: number): string {
  const [year = 1970, month = 1, day = 1] = start.split('-').map(Number)
  const target = new Date(Date.UTC(year, month - 1 + months, 1))
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate()
  target.setUTCDate(Math.min(day, last))
  target.setUTCDate(target.getUTCDate() - 1)
  return target.toISOString().slice(0, 10)
}

export function courseProgress(start: string, end: string, today: string) {
  const dayNumber = (date: string) => Date.parse(`${date}T00:00:00Z`) / 86400000
  const totalDays = Math.max(1, dayNumber(end) - dayNumber(start) + 1)
  const elapsedDays = Math.max(0, Math.min(totalDays, dayNumber(today) - dayNumber(start)))
  const daysLeft = Math.max(0, Math.min(totalDays, dayNumber(end) - dayNumber(today) + 1))
  const status = today < start ? 'upcoming' : today > end ? 'completed' : 'active'
  return { totalDays, daysLeft, progressPercent: Math.round(elapsedDays / totalDays * 100), status }
}

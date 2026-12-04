const DAY_MS = 86_400_000
const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']
const FULL_WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

// Days are local YYYY-MM-DD strings. `tz` is Date#getTimezoneOffset's minutes
// (UTC minus local), taken from the host since the module's clock may be UTC.
export const dayOf = (ms: number, tz: number) => new Date(ms - tz * 60_000).toISOString().slice(0, 10)

export const addDays = (day: string, n: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10)

export const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS)

export function dayLabel(day: string, today: string) {
  const diff = daysBetween(today, day)
  if (diff === 0) return 'today'
  if (diff === 1) return 'tomorrow'
  if (diff === -1) return 'yesterday'
  if (diff < -1 && diff > -14) return `${-diff}d late`
  const d = new Date(`${day}T00:00:00Z`)
  const weekday = WEEKDAYS[d.getUTCDay()] ?? ''
  const name = weekday.charAt(0).toUpperCase() + weekday.slice(1)
  return `${name} ${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}`
}

export const timeOf = (iso: string, tz: number) =>
  new Date(Date.parse(iso) - tz * 60_000).toISOString().slice(11, 16)

/** Short enough for a dense row: now, 4m, 3h, 2d, Nov 12. */
export function ago(at: number | undefined, now = Date.now()): string {
  if (!at) return 'never'
  const s = Math.max(0, Math.round((now - at) / 1000))
  if (s < 60) return 'now'
  if (s < 3600) return `${Math.floor(s / 60)}m`
  if (s < 86_400) return `${Math.floor(s / 3600)}h`
  const d = Math.floor(s / 86_400)
  if (d < 14) return `${d}d`
  const date = new Date(at)
  return `${MONTHS[date.getMonth()]} ${date.getDate()}`
}

// "today", "tmr", "fri", "+3", "2026-12-01" → a day; undefined when unreadable.
export function parseWhen(when: string | undefined, today: string): string | undefined {
  const w = (when ?? '').trim().toLowerCase()
  if (w === '' || w === 'today' || w === 'tod') return today
  if (['tomorrow', 'tmr', 'tmrw', 'tom'].includes(w)) return addDays(today, 1)
  if (w === 'next week' || w === 'nextweek') return addDays(today, 7)
  const plus = /^\+(\d{1,3})d?$/.exec(w)
  if (plus) return addDays(today, Number(plus[1]))
  if (/^\d{4}-\d{2}-\d{2}$/.test(w) && !Number.isNaN(Date.parse(w))) return w
  const weekday = WEEKDAYS.findIndex((d, i) => w === d || w === FULL_WEEKDAYS[i])
  if (weekday !== -1) {
    const current = new Date(`${today}T00:00:00Z`).getUTCDay()
    const ahead = (weekday - current + 7) % 7 || 7
    return addDays(today, ahead)
  }
  return undefined
}

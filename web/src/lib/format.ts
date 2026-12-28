// Formatting helpers. No React, no DOM (except Intl/Date).

export function startOfLocalDay(tsSeconds: number): number {
  const d = new Date(tsSeconds * 1000)
  d.setHours(0, 0, 0, 0)
  return Math.floor(d.getTime() / 1000)
}

export function dayKey(tsSeconds: number): string {
  const d = new Date(tsSeconds * 1000)
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
]
const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const WEEKDAYS_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

export function daysBetweenLocalDays(aSeconds: number, bSeconds: number): number {
  const a = new Date(startOfLocalDay(aSeconds) * 1000)
  const b = new Date(startOfLocalDay(bSeconds) * 1000)
  const ua = Date.UTC(a.getFullYear(), a.getMonth(), a.getDate())
  const ub = Date.UTC(b.getFullYear(), b.getMonth(), b.getDate())
  return Math.round((ub - ua) / 86400000)
}

/** Label for a day separator in a thread. `now` is unix seconds. */
export function formatDayLabel(tsSeconds: number, nowSeconds: number): string {
  const diff = daysBetweenLocalDays(tsSeconds, nowSeconds)
  if (diff === 0) return 'Today'
  if (diff === 1) return 'Yesterday'
  const d = new Date(tsSeconds * 1000)
  const sameYear = d.getFullYear() === new Date(nowSeconds * 1000).getFullYear()
  const diffDays = Math.abs(diff)
  if (diff > 1 && diffDays <= 6) {
    return `${WEEKDAYS[d.getDay()]}`
  }
  return sameYear
    ? `${WEEKDAYS_SHORT[d.getDay()]}, ${MONTHS_SHORT[d.getMonth()]} ${d.getDate()}`
    : `${MONTHS_SHORT[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`
}

/** Group header label for a list (chats by recency). */
export function recencyBucket(tsSeconds: number, nowSeconds: number): string {
  const diff = daysBetweenLocalDays(tsSeconds, nowSeconds)
  if (diff <= 0) return 'Today'
  if (diff === 1) return 'Yesterday'
  if (diff <= 7) return 'Previous 7 days'
  if (diff <= 30) return 'Previous 30 days'
  return 'Older'
}

export const RECENCY_ORDER = ['Today', 'Yesterday', 'Previous 7 days', 'Previous 30 days', 'Older']

export function formatTime(tsSeconds: number): string {
  const d = new Date(tsSeconds * 1000)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

export function formatDate(tsSeconds: number): string {
  const d = new Date(tsSeconds * 1000)
  return `${MONTHS_SHORT[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`
}

export function formatDateTime(tsSeconds: number): string {
  const d = new Date(tsSeconds * 1000)
  return `${MONTHS_SHORT[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}, ${formatTime(tsSeconds)}`
}

export function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds))
  if (s < 60) return `${s}s`
  if (s < 3600) return `${Math.floor(s / 60)}m`
  if (s < 86400) return `${Math.floor(s / 3600)}h`
  return `${Math.floor(s / 86400)}d`
}

export function formatRelative(tsSeconds: number, nowSeconds: number): string {
  const diff = nowSeconds - tsSeconds
  if (diff < 60) return 'just now'
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`
  if (diff < 86400 && daysBetweenLocalDays(tsSeconds, nowSeconds) === 0) return `${Math.floor(diff / 3600)}h ago`
  const days = daysBetweenLocalDays(tsSeconds, nowSeconds)
  if (days === 1) return 'yesterday'
  if (days > 1 && days < 7) return `${days}d ago`
  return formatDate(tsSeconds)
}

export function formatBytes(n: number): string {
  if (!Number.isFinite(n) || n < 0) return '—'
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB`
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(n < 10 * 1024 * 1024 ? 1 : 0)} MB`
  return `${(n / 1024 / 1024 / 1024).toFixed(1)} GB`
}

export function monthKeyFromDate(dateStr: string): string {
  return dateStr.slice(0, 7)
}

export function monthLabel(key: string): string {
  const [y, m] = key.split('-')
  const mi = Number(m) - 1
  if (!y || !m || !Number.isInteger(mi) || mi < 0 || mi > 11) return key
  return `${MONTHS[mi]} ${y}`
}

export function formatDateString(dateStr: string): string {
  // YYYY-MM-DD -> "Dec 27" or "Dec 27, 2025" when not this year
  const parts = dateStr.split('-')
  if (parts.length !== 3) return dateStr
  const y = Number(parts[0])
  const m = Number(parts[1])
  const d = Number(parts[2])
  if (!y || !m || !d) return dateStr
  const thisYear = new Date().getFullYear()
  return y === thisYear ? `${MONTHS_SHORT[m - 1]} ${d}` : `${MONTHS_SHORT[m - 1]} ${d}, ${y}`
}

export function formatLongDateString(dateStr: string): string {
  const parts = dateStr.split('-')
  if (parts.length !== 3) return dateStr
  const y = Number(parts[0])
  const m = Number(parts[1])
  const d = Number(parts[2])
  if (!y || !m || !d) return dateStr
  const dt = new Date(y, m - 1, d)
  return `${WEEKDAYS_SHORT[dt.getDay()]}, ${MONTHS[m - 1]} ${d}, ${y}`
}

export function formatUnix(tsSeconds: number): string {
  return `${tsSeconds} (${new Date(tsSeconds * 1000).toISOString()})`
}

export function truncate(s: string, n: number): string {
  if (s.length <= n) return s
  return s.slice(0, Math.max(0, n - 1)).trimEnd() + '…'
}

export function initials(name: string): string {
  const cleaned = name.replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, ' ').trim()
  if (!cleaned) return '?'
  const words = cleaned.split(/\s+/).filter(Boolean)
  if (words.length === 1) {
    return Array.from(words[0]!).slice(0, 2).join('').toUpperCase()
  }
  return (Array.from(words[0]!)[0]! + Array.from(words[words.length - 1]!)[0]!).toUpperCase()
}

/** Stable hue from a string for avatars and tags. */
export function hueFor(id: string): number {
  let h = 0
  for (let i = 0; i < id.length; i++) {
    h = (h * 31 + id.charCodeAt(i)) >>> 0
  }
  return h % 360
}

export function displayName(name: string | null | undefined, fallback: string): string {
  const n = (name ?? '').trim()
  return n || fallback
}

export function pluralize(n: number, one: string, many = one + 's'): string {
  return `${n} ${n === 1 ? one : many}`
}

export function kindLabel(kind: string): string {
  switch (kind) {
    case 'text':
      return 'Text'
    case 'image':
      return 'Image'
    case 'video':
      return 'Video'
    case 'audio':
      return 'Audio'
    case 'document':
      return 'Document'
    case 'sticker':
      return 'Sticker'
    case 'reaction':
      return 'Reaction'
    case 'edit':
      return 'Edit'
    case 'revoke':
      return 'Revoke'
    case 'other':
      return 'Other'
    default:
      return kind || 'Unknown'
  }
}

/** `582` -> `9:42`, `3725` -> `1:02:05`. */
export function formatDuration(totalSeconds: number | null | undefined): string {
  const s = Math.max(0, Math.round(totalSeconds ?? 0))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = s % 60
  const pad = (n: number) => String(n).padStart(2, '0')
  return h > 0 ? `${h}:${pad(m)}:${pad(sec)}` : `${m}:${pad(sec)}`
}

/** `7800` -> `2h 10m`, `1860` -> `31 min`, `0` -> `0 min`. */
export function formatLength(totalSeconds: number | null | undefined): string {
  const s = Math.max(0, Math.round(totalSeconds ?? 0))
  const h = Math.floor(s / 3600)
  const m = Math.round((s % 3600) / 60)
  if (h === 0) return `${m} min`
  return m === 0 ? `${h}h` : `${h}h ${m}m`
}

function toDate(value: Date | number | string): Date {
  return value instanceof Date ? value : new Date(value)
}

/**
 * "just now", "9 minutes ago", "1 hour ago", "yesterday", "3 days ago",
 * "2 weeks ago", then a date.
 */
export function formatRelativeTime(value: Date | number | string, now: Date | number = Date.now()): string {
  const diffMs = toDate(now).getTime() - toDate(value).getTime()
  const minutes = Math.floor(diffMs / 60_000)
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes} ${minutes === 1 ? 'minute' : 'minutes'} ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours} ${hours === 1 ? 'hour' : 'hours'} ago`
  const days = Math.floor(hours / 24)
  if (days === 1) return 'yesterday'
  if (days < 7) return `${days} days ago`
  const weeks = Math.floor(days / 7)
  if (weeks < 5) return `${weeks} ${weeks === 1 ? 'week' : 'weeks'} ago`
  return formatDate(value)
}

/** "Today", "Yesterday", "3 days ago", ... for "last active" columns. */
export function formatLastActive(
  value: Date | number | string | null | undefined,
  now: Date | number = Date.now(),
): string {
  if (value === null || value === undefined) return 'Never'
  const d = toDate(value)
  const startOfDay = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime()
  const days = Math.round((startOfDay(toDate(now)) - startOfDay(d)) / 86_400_000)
  if (days <= 0) return 'Today'
  if (days === 1) return 'Yesterday'
  return formatRelativeTime(d, now).replace(/^./, (c) => c.toUpperCase())
}

/**
 * `22 Dec` within the current year, `4 Aug 2027` otherwise.
 * Pass `{ year: true }` to always include the year.
 */
export function formatDate(value: Date | number | string, opts: { year?: boolean; now?: Date | number } = {}): string {
  const d = toDate(value)
  const sameYear = d.getFullYear() === toDate(opts.now ?? Date.now()).getFullYear()
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    ...(opts.year || !sameYear ? { year: 'numeric' } : {}),
  }).format(d)
}

/** `19 Nov 2026, 14:05`. */
export function formatDateTime(value: Date | number | string): string {
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(toDate(value))
}

/** `4 KB`, `1.2 MB`. */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  const units = ['KB', 'MB', 'GB', 'TB']
  let v = bytes / 1024
  let i = 0
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024
    i++
  }
  return `${v < 10 && !Number.isInteger(v) ? v.toFixed(1) : Math.round(v)} ${units[i]}`
}

/** "Priya Nair" -> "PN", "jamie@example.com" -> "JA". */
export function initials(nameOrEmail: string): string {
  const base = nameOrEmail.includes('@') ? nameOrEmail.split('@')[0]! : nameOrEmail
  const parts = base
    .trim()
    .split(/[\s._-]+/)
    .filter(Boolean)
  if (parts.length >= 2) return (parts[0]![0]! + parts[1]![0]!).toUpperCase()
  return base.slice(0, 2).toUpperCase()
}

/** `1204` -> `1,204`. */
export function formatNumber(value: number): string {
  return value.toLocaleString('en-GB')
}

/** `1 lesson`, `12 lessons`. */
export function plural(count: number, singular: string, pluralForm = `${singular}s`) {
  return `${formatNumber(count)} ${count === 1 ? singular : pluralForm}`
}

import type { BadgeTone } from '#/components/ui'
import { toCsv } from '#/lib/csv'
import type { StudentRow } from '#/server/payments/students-data'

/** Also the CSV's Access column. */
export function accessBadge(s: StudentRow): { tone: BadgeTone; label: string } {
  switch (s.access) {
    case 'payment_failing':
      return { tone: 'warning', label: 'Payment failing' }
    case 'all_access':
      return { tone: 'accent', label: 'All access' }
    case 'bought':
      return { tone: 'success', label: `Bought ${s.boughtCount} ${s.boughtCount === 1 ? 'course' : 'courses'}` }
    case 'granted':
      return { tone: 'accent', label: 'Granted by you' }
    case 'free':
      return { tone: 'neutral', label: 'Free' }
    case 'refunded':
      return { tone: 'danger', label: 'Refunded' }
    case 'cancelled':
      return { tone: 'neutral', label: 'Cancelled' }
    default:
      return { tone: 'neutral', label: 'No access' }
  }
}

export function studentsCsv(rows: StudentRow[]): string {
  return toCsv([
    ['Name', 'Email', 'Access', 'Courses', 'Progress %', 'Last active'],
    ...rows.map((s) => [
      s.name,
      s.email,
      accessBadge(s).label,
      s.coursesLabel,
      s.progressPct,
      s.lastActive ? new Date(s.lastActive).toISOString() : '',
    ]),
  ])
}

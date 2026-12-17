import { TableBody, TableHeader, Table, TableCell, TableHead, TableRow } from '#/components/ui'
import { formatDateTime, formatRelativeTime } from '#/lib/format'
import type { ActivityItem } from '#/server/payments/dashboard-data'

export function ActivityTable({ items, when = 'relative' }: { items: ActivityItem[]; when?: 'relative' | 'exact' }) {
  return (
    <Table minWidth={520}>
      <TableHeader>
        <TableRow>
          <TableHead>Activity</TableHead>
          <TableHead>Detail</TableHead>
          <TableHead className="w-[200px]">When</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {items.map((a) => (
          <TableRow key={a.id}>
            <TableCell className="font-medium text-ink">{a.title}</TableCell>
            <TableCell className="text-muted-foreground">{a.detail ?? ''}</TableCell>
            <TableCell className="whitespace-nowrap text-muted-foreground">
              <time dateTime={new Date(a.createdAt).toISOString()}>
                {when === 'exact' ? formatDateTime(a.createdAt) : formatRelativeTime(a.createdAt)}
              </time>
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  )
}

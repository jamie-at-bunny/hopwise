import { Link, createFileRoute, useNavigate } from '@tanstack/react-router'
import { ChevronLeft } from 'lucide-react'
import { ActivityTable } from '#/components/payments/activity-table'
import { Card, EmptyState, FilterChip, PageHeader, Pagination } from '#/components/ui'
import { ACTIVITY_FILTERS, type ActivityFilter } from '#/server/payments/dashboard-data'
import { fetchActivity, type ActivitySearch } from '#/server/payments/dashboard'

/** `?filter=&page=`; anything malformed is dropped. */
function parseSearch(search: Record<string, unknown>): ActivitySearch {
  const out: ActivitySearch = {}
  if (typeof search.filter === 'string' && (ACTIVITY_FILTERS as readonly string[]).includes(search.filter)) {
    if (search.filter !== 'all') out.filter = search.filter as ActivityFilter
  }
  const page = Number(search.page)
  if (Number.isInteger(page) && page > 1 && page <= 100_000) out.page = page

  return out
}

export const Route = createFileRoute('/admin/activity')({
  head: () => ({ meta: [{ title: 'Activity · Hopwise' }] }),
  validateSearch: parseSearch,
  loaderDeps: ({ search }) => search,
  loader: ({ deps }) => fetchActivity({ data: deps }),
  component: Page,
})

const FILTER_LABELS: Record<ActivityFilter, string> = {
  all: 'All',
  sales: 'Sales',
  subscriptions: 'Subscriptions',
  students: 'Students',
  courses: 'Courses',
  other: 'Other',
}

function Page() {
  const data = Route.useLoaderData()
  const navigate = useNavigate({ from: Route.fullPath })

  return (
    <div className="flex flex-col gap-7">
      <PageHeader
        eyebrow={
          <Link
            to="/admin"
            className="inline-flex items-center gap-1 text-muted-foreground no-underline hover:text-accent-strong"
          >
            <ChevronLeft className="size-4" aria-hidden="true" />
            Overview
          </Link>
        }
        title="Activity"
        description="Sales, refunds, subscriptions, sign-ups and changes to your school, newest first."
      />

      <div role="group" aria-label="Filter activity" className="flex flex-wrap gap-2">
        {ACTIVITY_FILTERS.map((key) => (
          <FilterChip
            key={key}
            selected={data.filter === key}
            onClick={() => void navigate({ search: { filter: key === 'all' ? undefined : key }, replace: true })}
          >
            {FILTER_LABELS[key]}
          </FilterChip>
        ))}
      </div>

      {data.total === 0 ? (
        <EmptyState
          title={data.filter === 'all' ? 'No activity yet' : 'Nothing here yet'}
          description={
            data.filter === 'all'
              ? 'Sales, sign-ups and refunds will show up here as they happen.'
              : `No ${FILTER_LABELS[data.filter].toLowerCase()} activity so far. Try another filter.`
          }
        />
      ) : (
        <Card aria-label="Activity">
          <ActivityTable items={data.items} when="exact" />
          <Pagination label="Activity pages" page={data.page} pageSize={data.pageSize} total={data.total} />
        </Card>
      )}
    </div>
  )
}

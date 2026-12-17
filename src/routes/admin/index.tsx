import { Link, createFileRoute } from '@tanstack/react-router'
import { CoursesTable } from '#/components/courses/courses-table'
import { NewCourseDialog } from '#/components/courses/new-course-dialog'
import { ActivityTable } from '#/components/payments/activity-table'
import { StripeBanner } from '#/components/payments/stripe-banner'
import { Card, CardAction, CardHeader, CardTitle, EmptyState, PageHeader, Stat, StatGrid } from '#/components/ui'
import { formatNumber } from '#/lib/format'
import { formatMoney } from '#/lib/money'
import { fetchOverview } from '#/server/payments/dashboard'

export const Route = createFileRoute('/admin/')({
  head: () => ({ meta: [{ title: 'Overview · Hopwise' }] }),
  loader: () => fetchOverview(),
  component: Page,
})

function revenueChange(current: number, previous: number): { text: string; tone: 'success' | 'danger' | 'muted' } {
  if (previous <= 0) return { text: current > 0 ? 'Course sales only' : 'No sales yet this month', tone: 'muted' }
  const pct = Math.round(((current - previous) / previous) * 100)
  if (pct === 0) return { text: 'Same as last month', tone: 'muted' }

  return pct > 0
    ? { text: `+${pct}% on last month`, tone: 'success' }
    : { text: `${pct}% on last month`, tone: 'danger' }
}

function hoursLabel(seconds: number): string {
  const hours = seconds / 3600

  return formatNumber(hours >= 10 ? Math.round(hours) : Math.round(hours * 10) / 10)
}

function Page() {
  const { stats, courses, stripe } = Route.useLoaderData()
  const change = revenueChange(stats.courseRevenueThisMonth, stats.courseRevenueLastMonth)

  return (
    <div className="flex flex-col gap-7">
      <PageHeader title="Overview" actions={<NewCourseDialog />} />

      <StripeBanner {...stripe} />

      <StatGrid aria-label="This month">
        <Stat
          label="Course revenue this month"
          value={formatMoney(stats.courseRevenueThisMonth, stats.currency)}
          note={change.text}
          noteTone={change.tone}
        />
        <Stat
          label="All access subscribers"
          value={formatNumber(stats.subscribers)}
          note={
            stats.monthlyPlan
              ? `${formatMoney(stats.monthlyPlan.amount, stats.monthlyPlan.currency)} a month each`
              : 'No monthly plan yet'
          }
        />
        <Stat
          label="Course sales"
          value={formatNumber(stats.courseSalesThisMonth)}
          note="One-off purchases this month"
        />
        <Stat label="Hours watched" value={hoursLabel(stats.secondsWatched)} note="From lesson progress" />
      </StatGrid>

      <Card aria-label="Courses">
        <CardHeader>
          <CardTitle>Courses</CardTitle>
          <CardAction>
            <Link to="/admin/courses" className="text-accent-strong underline">
              See all
            </Link>
          </CardAction>
        </CardHeader>
        {courses.length === 0 ? (
          <EmptyState
            className="border-0"
            title="No courses yet"
            description="Create your first course, then publish it to your site."
            action={<NewCourseDialog />}
          />
        ) : (
          <CoursesTable courses={courses} />
        )}
      </Card>

      <Card aria-label="Recent activity">
        <CardHeader>
          <CardTitle>Recent activity</CardTitle>
          {stats.recentActivity.length > 0 ? (
            <CardAction>
              <Link to="/admin/activity" className="text-accent-strong underline">
                View all
              </Link>
            </CardAction>
          ) : null}
        </CardHeader>
        {stats.recentActivity.length === 0 ? (
          <p className="m-0 px-5 py-5 text-sm text-muted-foreground">Sales, sign-ups and refunds will show up here.</p>
        ) : (
          <ActivityTable items={stats.recentActivity} />
        )}
      </Card>
    </div>
  )
}

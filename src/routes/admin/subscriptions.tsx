import { createFileRoute, useRouter } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { useState, type FormEvent } from 'react'
import { PersonButton } from '#/components/payments/person-button'
import { StudentDialog, subscriptionBadge } from '#/components/payments/student-dialogs'
import {
  Badge,
  Button,
  Card,
  CardHeader,
  CardTitle,
  Checkbox,
  CheckboxRow,
  Field,
  InlineError,
  Input,
  Notice,
  PageHeader,
  NativeSelect,
  Stat,
  StatGrid,
  TableBody,
  TableHeader,
  Table,
  TableCell,
  TableHead,
  TableRow,
} from '#/components/ui'
import { formatDate, formatNumber } from '#/lib/format'
import { currencySymbol, formatMoney, moneyInputValue } from '#/lib/money'
import { fetchSubscriptions, saveAllAccessPlan } from '#/server/payments/dashboard'

export const Route = createFileRoute('/admin/subscriptions')({
  head: () => ({ meta: [{ title: 'Subscriptions · Hopwise' }] }),
  loader: () => fetchSubscriptions(),
  component: Page,
})

const GRACE_OPTIONS = [0, 3, 7, 14]

function Page() {
  const data = Route.useLoaderData()
  const save = useServerFn(saveAllAccessPlan)
  const router = useRouter()
  const month = data.plans.month?.active ? data.plans.month : null
  const year = data.plans.year?.active ? data.plans.year : null
  const [monthly, setMonthly] = useState(month ? moneyInputValue(month.amount, data.currency) : '')
  const [yearly, setYearly] = useState(year ? moneyInputValue(year.amount, data.currency) : '')
  const [included, setIncluded] = useState<Set<string>>(
    () => new Set(data.courses.filter((c) => c.included).map((c) => c.id)),
  )
  const [autoInclude, setAutoInclude] = useState(data.autoInclude)
  const [grace, setGrace] = useState(data.gracePeriodDays)
  const [errors, setErrors] = useState<Partial<Record<string, string>>>({})
  const [saved, setSaved] = useState(false)
  const [pending, setPending] = useState(false)
  const [openStudent, setOpenStudent] = useState<string | null>(null)

  const live = Boolean((month || year) && data.stripe.configured)
  const symbol = currencySymbol(data.currency)

  async function onSubmit(event: FormEvent) {
    event.preventDefault()
    setPending(true)
    setSaved(false)
    try {
      const result = await save({
        data: {
          monthly,
          yearly,
          includedCourseIds: [...included],
          autoInclude,
          gracePeriodDays: grace,
        },
      })
      if (result.ok) {
        setErrors({})
        setSaved(true)
        await router.invalidate()
      } else setErrors(result.errors)
    } catch {
      setErrors({ form: 'We could not save the plan. Try again.' })
    } finally {
      setPending(false)
    }
  }

  return (
    <div className="flex flex-col gap-7">
      <PageHeader
        title="Subscriptions"
        actions={
          <Button type="submit" form="plan-form" loading={pending}>
            Save plan
          </Button>
        }
      />

      <StatGrid>
        <Stat
          label="Monthly recurring revenue"
          value={formatMoney(data.mrr, data.currency)}
          note="At current plan prices, yearly counted monthly"
        />
        <Stat
          label="Active subscribers"
          value={formatNumber(data.activeSubscribers)}
          note={`${data.monthlySubscribers} monthly · ${data.yearlySubscribers} yearly`}
        />
        <Stat
          label="Cancelled this month"
          value={formatNumber(data.cancelledThisMonth)}
          note={data.cancelledThisMonth === 0 ? 'None so far' : `${data.cancelledYearlyThisMonth} of them on yearly`}
        />
      </StatGrid>

      <div className="grid items-start gap-6 lg:grid-cols-[420px_minmax(0,1fr)]">
        <Card aria-labelledby="plan-heading">
          <form id="plan-form" onSubmit={onSubmit} noValidate className="flex flex-col gap-4 px-5 py-[18px]">
            <div className="flex items-center justify-between gap-3">
              <CardTitle id="plan-heading">All access plan</CardTitle>
              {live ? <Badge tone="success">Live</Badge> : <Badge tone="neutral">Not on sale</Badge>}
            </div>
            {!data.stripe.configured ? (
              <Notice tone="warning" title="Stripe is not configured">
                You can set prices now. Students can subscribe once payments are set up.
              </Notice>
            ) : null}
            <div className="grid grid-cols-2 gap-3">
              <Field label="Monthly" error={errors.monthly}>
                <Input
                  prefix={symbol}
                  inputMode="decimal"
                  name="monthly"
                  placeholder="Off"
                  value={monthly}
                  onChange={(e) => setMonthly(e.target.value)}
                />
              </Field>
              <Field label="Yearly" error={errors.yearly}>
                <Input
                  prefix={symbol}
                  inputMode="decimal"
                  name="yearly"
                  placeholder="Off"
                  value={yearly}
                  onChange={(e) => setYearly(e.target.value)}
                />
              </Field>
            </div>
            <span className="-mt-2 text-[13px] text-muted-foreground">
              Leave a price empty to stop selling that option.
            </span>

            <fieldset className="m-0 flex flex-col gap-2 border-0 p-0">
              <legend className="mb-1.5 p-0 text-sm font-medium">Courses included</legend>
              {data.courses.length === 0 ? (
                <p className="m-0 text-sm text-muted-foreground">No courses yet.</p>
              ) : (
                data.courses.map((c) => (
                  <label
                    key={c.id}
                    className="flex min-h-11 cursor-pointer items-center justify-between gap-3 rounded-md border border-line px-3.5"
                  >
                    <span>
                      {c.title}
                      {c.status === 'draft' ? <span className="text-muted-foreground"> (draft)</span> : null}
                    </span>
                    <Checkbox
                      checked={included.has(c.id)}
                      onCheckedChange={(checked) => {
                        const next = new Set(included)
                        if (checked === true) next.add(c.id)
                        else next.delete(c.id)
                        setIncluded(next)
                      }}
                    />
                  </label>
                ))
              )}
            </fieldset>

            <CheckboxRow
              label="Add new courses automatically"
              hint="Subscribers get every course you publish"
              checked={autoInclude}
              onCheckedChange={(checked) => setAutoInclude(checked === true)}
            />

            <Field label="Grace period when a payment fails" error={errors.gracePeriodDays}>
              <NativeSelect value={grace} onChange={(e) => setGrace(Number(e.target.value))}>
                {GRACE_OPTIONS.map((d) => (
                  <option key={d} value={d}>
                    {d === 0 ? 'No grace period' : `${d} days`}
                  </option>
                ))}
              </NativeSelect>
            </Field>

            <p className="m-0 text-[13px] text-muted-foreground">
              Price changes apply to new subscribers. Existing subscribers keep their price.
            </p>
            {errors.form ? <InlineError>{errors.form}</InlineError> : null}
            {saved ? <Notice tone="success" title="Plan saved" /> : null}
            <div className="flex justify-end lg:hidden">
              <Button type="submit" loading={pending}>
                Save plan
              </Button>
            </div>
          </form>
        </Card>

        <Card aria-labelledby="subscribers-heading">
          <CardHeader>
            <CardTitle id="subscribers-heading">Subscribers</CardTitle>
          </CardHeader>
          {data.subscribers.length === 0 ? (
            <p className="m-0 px-5 py-8 text-center text-muted-foreground">
              No subscribers yet. They appear here as soon as someone subscribes.
            </p>
          ) : (
            <Table minWidth={600}>
              <TableHeader>
                <TableRow>
                  <TableHead>Subscriber</TableHead>
                  <TableHead>Plan</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Next invoice</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.subscribers.map((s) => {
                  const badge = subscriptionBadge(s)
                  const next =
                    s.status === 'past_due'
                      ? s.graceEndsAt
                        ? `Retrying · access to ${formatDate(s.graceEndsAt)}`
                        : 'Retrying'
                      : s.cancelAtPeriodEnd || !s.currentPeriodEnd
                        ? 'None'
                        : formatDate(s.currentPeriodEnd)

                  return (
                    <TableRow key={s.id}>
                      <TableCell className="py-2.5">
                        <PersonButton name={s.name} email={s.email} onClick={() => setOpenStudent(s.userId)} />
                      </TableCell>
                      <TableCell>
                        {s.interval === 'year' ? 'Yearly' : 'Monthly'}
                        {s.planAmount !== null && s.planCurrency
                          ? ` · ${formatMoney(s.planAmount, s.planCurrency)}`
                          : ''}
                      </TableCell>
                      <TableCell>
                        <Badge tone={badge.tone}>{badge.label}</Badge>
                      </TableCell>
                      <TableCell>{next}</TableCell>
                    </TableRow>
                  )
                })}
              </TableBody>
            </Table>
          )}
        </Card>
      </div>
      <StudentDialog userId={openStudent} onOpenChange={(o) => !o && setOpenStudent(null)} />
    </div>
  )
}

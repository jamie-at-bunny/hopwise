import { Link } from '@tanstack/react-router'
import { PlayCircle } from 'lucide-react'
import { Button, buttonVariants } from '#/components/ui/button'
import { InlineError } from '#/components/ui/form'
import { cn } from 'cn'
import { formatDate, formatLength, plural } from '#/lib/format'
import type { CourseCard, PlanSummary, SubscriptionSummary } from '#/server/storefront/types'
import { intentKey, useBillingPortal, type PurchaseIntent } from './use-purchase'

/** `12 lessons · 2h 10m` */
export function courseTotals(lessonCount: number, durationSeconds: number): string {
  const parts = [plural(lessonCount, 'lesson')]
  if (durationSeconds > 0) parts.push(formatLength(durationSeconds))

  return parts.join(' · ')
}

/** `£12 a month` */
export function planPrice(plan: PlanSummary): string {
  return `${plan.priceLabel} a ${plan.interval}`
}

/** Sentences of a plan description, as bullet points. */
export function planBullets(plan: PlanSummary | undefined): string[] {
  const text = plan?.description?.trim()
  if (!text) return ['Every course in this school', 'Cancel any time']

  return text
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.replace(/[.!]$/, '').trim())
    .filter(Boolean)
}

/** Course image, or a brand-tinted placeholder with the title. */
export function CourseThumb({
  title,
  url,
  className,
  showTitle = true,
}: {
  title: string
  url: string | null
  className?: string
  showTitle?: boolean
}) {
  if (url) {
    return <img src={url} alt="" className={cn('block aspect-video w-full bg-surface object-cover', className)} />
  }

  return (
    <span
      aria-hidden="true"
      className={cn('flex aspect-video w-full items-end p-4', className)}
      style={{
        background: 'linear-gradient(135deg, var(--brand) 0%, color-mix(in oklab, var(--brand) 45%, #16181D) 100%)',
      }}
    >
      {showTitle ? (
        <span className="font-display text-xl leading-tight font-bold text-white">{title}</span>
      ) : (
        <PlayCircle className="m-auto size-12 text-white/70" strokeWidth={1.5} />
      )}
    </span>
  )
}

export function CourseCardLink({ course }: { course: CourseCard }) {
  return (
    <Link
      to="/courses/$courseSlug"
      params={{ courseSlug: course.slug }}
      className="group flex flex-col overflow-hidden rounded-[16px] border border-line bg-white text-ink no-underline transition-colors hover:border-line-strong hover:text-ink"
    >
      <CourseThumb title={course.title} url={course.thumbnailUrl} showTitle={false} />
      <span className="flex flex-1 flex-col gap-2.5 p-5">
        <span className="font-display text-xl leading-snug font-bold group-hover:underline">{course.title}</span>
        {course.summary ? <span className="line-clamp-3 leading-normal text-ink-soft">{course.summary}</span> : null}
        <span className="mt-auto flex items-center justify-between gap-3 pt-2 text-sm">
          <span className="text-muted-foreground">{courseTotals(course.lessonCount, course.durationSeconds)}</span>
          <span className={cn('font-semibold', course.hasAccess ? 'text-success' : 'text-brand')}>
            {course.hasAccess ? 'You own this' : course.priceLabel}
          </span>
        </span>
      </span>
    </Link>
  )
}

/** Shared state for the purchase buttons on a page (see `usePurchase`). */
export interface PurchaseControls {
  run: (intent: PurchaseIntent) => Promise<void>
  /** The `intentKey` of the purchase in flight. */
  pending: string | null
  errorFor: (intent: PurchaseIntent) => string | null
}

export function AllAccessCard({
  plans,
  subscribed,
  subscription,
  stripeReady,
  purchase,
  eyebrow = 'All access',
  className,
}: {
  plans: PlanSummary[]
  subscribed: boolean
  subscription: SubscriptionSummary | null
  stripeReady: boolean
  purchase: PurchaseControls
  eyebrow?: string
  className?: string
}) {
  const monthly = plans.find((p) => p.interval === 'month') ?? plans[0]
  const yearly = plans.find((p) => p.interval === 'year' && p !== monthly)
  if (!monthly) return null
  const intent: PurchaseIntent = { kind: 'subscribe', planId: monthly.id }
  const yearlyIntent: PurchaseIntent | null = yearly ? { kind: 'subscribe', planId: yearly.id } : null
  const error = purchase.errorFor(intent) ?? (yearlyIntent ? purchase.errorFor(yearlyIntent) : null)

  return (
    <div className={cn('flex flex-col gap-4 rounded-xl border-2 border-brand bg-white p-7', className)}>
      <span className="font-semibold text-brand">{eyebrow}</span>
      <span className="font-display text-[44px] leading-none font-bold">
        {monthly.priceLabel}
        <span className="font-sans text-base font-medium text-muted-foreground"> a {monthly.interval}</span>
      </span>
      {yearly ? <span className="-mt-1 text-muted-foreground">or {planPrice(yearly)}</span> : null}
      <ul className="m-0 flex flex-col gap-2 pl-5 text-ink-soft">
        {planBullets(monthly).map((b) => (
          <li key={b}>{b}</li>
        ))}
      </ul>
      <div className="mt-auto flex flex-col gap-2.5 pt-2">
        {subscribed ? (
          <SubscribedActions subscription={subscription} />
        ) : !stripeReady ? (
          <Button size="lg" block disabled>
            Not on sale yet
          </Button>
        ) : (
          <>
            <Button
              size="lg"
              block
              loading={purchase.pending === intentKey(intent)}
              disabled={purchase.pending !== null}
              onClick={() => void purchase.run(intent)}
            >
              Subscribe
            </Button>
            {yearly && yearlyIntent ? (
              <Button
                size="lg"
                variant="secondary"
                block
                loading={purchase.pending === intentKey(yearlyIntent)}
                disabled={purchase.pending !== null}
                onClick={() => void purchase.run(yearlyIntent)}
              >
                Subscribe yearly for {yearly.priceLabel}
              </Button>
            ) : null}
          </>
        )}
        {error ? <InlineError>{error}</InlineError> : null}
      </div>
    </div>
  )
}

function SubscribedActions({ subscription }: { subscription: SubscriptionSummary | null }) {
  return (
    <>
      <p className="m-0 font-semibold text-success">You have All access</p>
      <Link to="/library" className={buttonVariants({ size: 'lg', block: true })}>
        Go to my courses
      </Link>
      {subscription ? <ManageBillingButton block /> : null}
    </>
  )
}

export function ManageBillingButton({ block }: { block?: boolean }) {
  const billing = useBillingPortal()

  return (
    <>
      <Button variant="secondary" block={block} loading={billing.pending} onClick={() => void billing.start()}>
        Manage billing
      </Button>
      {billing.error ? <InlineError>{billing.error}</InlineError> : null}
    </>
  )
}

/** `Renews 22 Dec`, `Cancels on 22 Dec`, `Payment failed ...`. */
export function subscriptionStatusLine(sub: SubscriptionSummary): string {
  if (sub.pastDue) return 'Your last payment failed. Update your card to keep watching.'
  if (!sub.periodEnd) return sub.status === 'trialing' ? 'Free trial' : 'Active'
  const date = formatDate(sub.periodEnd)
  if (sub.cancelAtPeriodEnd) return `Cancels on ${date}. You keep access until then.`

  return sub.status === 'trialing' ? `Trial ends ${date}` : `Renews ${date}`
}

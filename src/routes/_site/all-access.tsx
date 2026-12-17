import { Link, createFileRoute, useNavigate } from '@tanstack/react-router'
import { Check, Layers } from 'lucide-react'
import { useCallback, useState } from 'react'
import { DiscountCodeField, useDiscountPreview } from '#/components/storefront/discount-code'
import { ManageBillingButton, courseTotals, planBullets, subscriptionStatusLine } from '#/components/storefront/parts'
import { storefrontHead } from '#/components/storefront/seo'
import {
  intentKey,
  purchaseSearch,
  usePurchase,
  useResumeIntent,
  type PurchaseIntent,
  type PurchaseSearch,
} from '#/components/storefront/use-purchase'
import { Button, ButtonLink } from '#/components/ui/button'
import { EmptyState } from '#/components/ui/empty-state'
import { InlineError } from '#/components/ui/form'
import { Notice } from '#/components/ui/notice'
import { cn } from 'cn'
import { getStorefrontHome } from '#/server/storefront/functions'
import type { PlanSummary } from '#/server/storefront/types'

export const Route = createFileRoute('/_site/all-access')({
  validateSearch: purchaseSearch,
  loader: () => getStorefrontHome(),
  head: ({ loaderData }) =>
    loaderData
      ? storefrontHead({
          title: `All access · ${loaderData.school.name}`,
          description:
            loaderData.plans[0]?.description ?? `Every course on ${loaderData.school.name} with one subscription.`,
          canonicalUrl: `${loaderData.canonicalUrl.replace(/\/$/, '')}/all-access`,
          siteName: loaderData.school.name,
        })
      : {},
  component: AllAccessPage,
})

function AllAccessPage() {
  const home = Route.useLoaderData()
  const search = Route.useSearch()
  const { site } = Route.useRouteContext()
  const signedIn = Boolean(site.user)
  const navigate = useNavigate({ from: Route.fullPath })
  const { plans, school } = home
  const included = home.courses.filter((c) => c.includedInAllAccess)

  const [chosenId, setChosenId] = useState(() => plans.find((p) => p.id === search.plan)?.id ?? plans[0]?.id ?? null)
  const chosen = plans.find((p) => p.id === chosenId) ?? plans[0]
  const canSubscribe = Boolean(chosen) && !home.subscribed && home.stripeReady
  const discount = useDiscountPreview(search.code, canSubscribe && chosen ? { planId: chosen.id } : null)
  // Only a code that works here goes to checkout; a bad one is shown, not sent.
  const purchase = usePurchase({ signedIn, code: discount.applied?.code })
  const setCode = useCallback(
    (code: string | undefined) =>
      void navigate({ search: (prev) => ({ ...prev, code }), replace: true, resetScroll: false }),
    [navigate],
  )

  const resolve = useCallback(
    (s: PurchaseSearch) =>
      !home.subscribed && s.intent === 'subscribe' && s.plan && plans.some((p) => p.id === s.plan)
        ? { kind: 'subscribe' as const, planId: s.plan }
        : null,
    [home.subscribed, plans],
  )
  useResumeIntent(search, signedIn, resolve, purchase.run, !discount.checking)

  if (!chosen) {
    return (
      <div className="mx-auto flex w-full max-w-site flex-col gap-8 px-6 py-16">
        <h1 className="m-0 text-[40px] leading-tight font-bold">All access</h1>
        <EmptyState
          icon={<Layers className="size-5" />}
          title="No subscription on offer"
          description={`${school.name} sells each course on its own for now.`}
          action={
            <ButtonLink to="/" activeOptions={{ exact: true }}>
              Browse the courses
            </ButtonLink>
          }
        />
      </div>
    )
  }

  const intent: PurchaseIntent = { kind: 'subscribe', planId: chosen.id }
  const error = purchase.errorFor(intent)

  return (
    <div className="mx-auto flex w-full max-w-site flex-wrap items-start gap-12 px-6 py-12 sm:py-16">
      <div className="flex min-w-0 flex-[1_1_420px] flex-col gap-5">
        <span className="text-sm font-semibold tracking-[0.06em] text-brand uppercase">All access · {school.name}</span>
        <h1 className="m-0 text-[40px] leading-[1.05] font-bold sm:text-[56px]">Every course, one subscription</h1>
        <ul className="m-0 flex list-none flex-col gap-2.5 p-0 text-[17px] text-ink-soft">
          {planBullets(chosen).map((b) => (
            <li key={b} className="flex items-start gap-2.5">
              <Check className="mt-1 size-[18px] shrink-0 text-brand" aria-hidden="true" />
              {b}
            </li>
          ))}
        </ul>

        <section aria-labelledby="included-heading" className="flex flex-col gap-3 pt-4">
          <h2 id="included-heading" className="m-0 text-xl font-bold">
            What's included
          </h2>
          {included.length === 0 ? (
            <p className="m-0 text-muted-foreground">Courses will appear here as they are published.</p>
          ) : (
            <ul className="m-0 flex list-none flex-col overflow-hidden rounded-lg border border-line p-0">
              {included.map((c) => (
                <li key={c.id} className="border-b border-line-soft last:border-b-0">
                  <Link
                    to="/courses/$courseSlug"
                    params={{ courseSlug: c.slug }}
                    className="flex min-h-14 flex-wrap items-center justify-between gap-x-4 gap-y-1 px-5 py-3 text-ink no-underline hover:bg-surface-raised hover:text-ink"
                  >
                    <span className="font-semibold">{c.title}</span>
                    <span className="text-sm text-muted-foreground">
                      {courseTotals(c.lessonCount, c.durationSeconds)}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <div className="flex min-w-0 flex-[1_1_340px] flex-col gap-4 rounded-xl border-2 border-brand p-7">
        {home.subscribed ? (
          <>
            <Notice tone="success" title="You have All access">
              {home.subscription
                ? `${home.subscription.priceLabel}. ${subscriptionStatusLine(home.subscription)}`
                : 'Every included course is in your library.'}
            </Notice>
            <ButtonLink size="lg" block to="/library">
              Go to my courses
            </ButtonLink>
            {home.subscription ? <ManageBillingButton block /> : null}
          </>
        ) : (
          <>
            {plans.length > 1 ? (
              <fieldset className="m-0 flex flex-col gap-2.5 border-0 p-0">
                <legend className="mb-2.5 font-semibold">Choose how to pay</legend>
                {plans.map((p) => (
                  <PlanOption
                    key={p.id}
                    plan={p}
                    monthly={plans.find((x) => x.interval === 'month')}
                    checked={p.id === chosen.id}
                    onChange={() => setChosenId(p.id)}
                  />
                ))}
              </fieldset>
            ) : (
              <span className="font-display text-[44px] leading-none font-bold">
                {chosen.priceLabel}
                <span className="font-sans text-base font-medium text-muted-foreground"> a {chosen.interval}</span>
              </span>
            )}
            {home.stripeReady ? (
              <Button
                size="lg"
                block
                loading={purchase.pending === intentKey(intent)}
                disabled={purchase.pending !== null}
                onClick={() => void purchase.run(intent)}
              >
                Subscribe
              </Button>
            ) : (
              <Button size="lg" block disabled>
                Not on sale yet
              </Button>
            )}
            {error ? <InlineError>{error}</InlineError> : null}
            {canSubscribe ? <DiscountCodeField state={discount} onChange={setCode} /> : null}
            <p className="m-0 text-sm text-muted-foreground">
              {home.stripeReady
                ? 'Secure checkout by Stripe. Cancel any time from Manage billing.'
                : `${school.name} is not taking payments yet.`}
            </p>
          </>
        )}
      </div>
    </div>
  )
}

function PlanOption({
  plan,
  monthly,
  checked,
  onChange,
}: {
  plan: PlanSummary
  monthly: PlanSummary | undefined
  checked: boolean
  onChange: () => void
}) {
  const saving =
    plan.interval === 'year' && monthly && monthly.currency === plan.currency
      ? Math.round((1 - plan.amount / (monthly.amount * 12)) * 100)
      : 0

  return (
    <label
      className={cn(
        'flex min-h-16 cursor-pointer items-center gap-3 rounded-md border px-4 py-3',
        checked ? 'border-brand bg-brand-tint' : 'border-line-strong bg-white',
      )}
    >
      <input
        type="radio"
        name="plan"
        value={plan.id}
        checked={checked}
        onChange={onChange}
        className="size-[18px] accent-[var(--brand)]"
      />
      <span className="flex flex-1 flex-col">
        <span className="font-semibold">{plan.interval === 'month' ? 'Monthly' : 'Yearly'}</span>
        {saving > 0 ? <span className="text-sm text-muted-foreground">Save {saving}%</span> : null}
      </span>
      <span className="font-display text-2xl font-bold">
        {plan.priceLabel}
        <span className="font-sans text-sm font-medium text-muted-foreground"> a {plan.interval}</span>
      </span>
    </label>
  )
}

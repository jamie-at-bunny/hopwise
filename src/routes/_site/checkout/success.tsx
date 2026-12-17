import { Link, createFileRoute, useNavigate } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { CircleCheck, Clock } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { ButtonLink, Notice } from '#/components/ui'
import { requireSignedIn } from '#/lib/route-guards'
import type { CheckoutStatus } from '#/server/payments/checkout-status'
import { fetchCheckoutStatus } from '#/server/payments/success'

/**
 * Stripe's success_url. Polls until the webhook has recorded the purchase or
 * subscription. Never grants anything.
 */
export const Route = createFileRoute('/_site/checkout/success')({
  validateSearch: (search: Record<string, unknown>): { session_id?: string } =>
    typeof search.session_id === 'string' ? { session_id: search.session_id } : {},
  beforeLoad: ({ context, location }) => requireSignedIn(context.site, location),
  head: () => ({ meta: [{ title: 'Confirming your purchase' }] }),
  component: Page,
})

const POLL_MS = 2000
const GIVE_UP_MS = 60_000

function Page() {
  const { session_id: sessionId } = Route.useSearch()
  const check = useServerFn(fetchCheckoutStatus)
  const navigate = useNavigate()
  const [status, setStatus] = useState<CheckoutStatus | null>(null)
  const [timedOut, setTimedOut] = useState(false)

  useEffect(() => {
    if (!sessionId) return
    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const started = Date.now()
    const tick = async () => {
      let next: CheckoutStatus | null = null
      try {
        next = await check({ data: { sessionId } })
      } catch {
        next = null
      }
      if (cancelled) return
      if (next) setStatus(next)
      if (next?.status === 'ready') {
        void navigate({
          to: '/library',
          search: next.kind === 'course' ? { welcome: '1', course: next.course.slug } : { welcome: '1' },
          replace: true,
        })
        return
      }
      if (next && (next.status === 'not_found' || next.status === 'unpaid' || next.status === 'processing')) {
        return
      }
      if (Date.now() - started > GIVE_UP_MS) {
        setTimedOut(true)
        return
      }
      timer = setTimeout(() => void tick(), POLL_MS)
    }
    void tick()
    return () => {
      cancelled = true
      if (timer) clearTimeout(timer)
    }
  }, [sessionId, check, navigate])

  const library = (
    <ButtonLink to="/library" size="lg">
      Go to My courses
    </ButtonLink>
  )

  let content: ReactNode
  if (!sessionId || status?.status === 'not_found') {
    content = (
      <>
        <Title>We couldn&apos;t find that purchase</Title>
        <Lead>
          This link doesn&apos;t match a checkout on this account. If you paid, your course will appear in My courses
          shortly.
        </Lead>
        <div>{library}</div>
      </>
    )
  } else if (status?.status === 'ready') {
    content = (
      <>
        <Notice tone="success" title="Payment confirmed">
          Taking you to your courses…
        </Notice>
        <div>{library}</div>
      </>
    )
  } else if (status?.status === 'unpaid') {
    content = (
      <>
        <Title>Your payment didn&apos;t go through</Title>
        <Lead>Nothing was charged. You can go back and try again.</Lead>
        <div className="flex flex-wrap gap-3">
          <ButtonLink to="/" activeOptions={{ exact: true }} size="lg" variant="secondary">
            Back to the courses
          </ButtonLink>
        </div>
      </>
    )
  } else if (status?.status === 'processing' || timedOut) {
    content = (
      <>
        <Title>{timedOut ? 'Still confirming your purchase' : 'Your payment is processing'}</Title>
        <Notice
          tone="mail"
          title={timedOut ? 'This is taking longer than usual.' : 'Some payment methods take a little while.'}
        >
          We&apos;ll email you when it&apos;s ready. You don&apos;t need to pay again.
        </Notice>
        <div>{library}</div>
      </>
    )
  } else {
    content = (
      <>
        <div className="flex items-center gap-3 text-muted-foreground" role="status" aria-live="polite">
          <Spinner />
          <span>Waiting for Stripe to confirm your payment. This takes a few seconds.</span>
        </div>
        <p className="m-0 text-sm text-muted-foreground">
          You can leave this page. Your course will be in{' '}
          <Link to="/library" className="text-brand underline">
            My courses
          </Link>{' '}
          as soon as the payment is confirmed.
        </p>
      </>
    )
  }

  return (
    <div className="mx-auto flex w-full max-w-[640px] flex-col gap-6 px-6 py-16">
      <span className="flex text-brand [&>svg]:size-8" aria-hidden="true">
        {status?.status === 'ready' ? <CircleCheck className="size-6" /> : <Clock className="size-6" />}
      </span>
      {status?.status === 'ready' || (!timedOut && (!status || status.status === 'pending') && sessionId) ? (
        <Title>Confirming your purchase</Title>
      ) : null}
      {content}
    </div>
  )
}

function Title({ children }: { children: ReactNode }) {
  return <h1 className="m-0 text-[32px] leading-tight font-bold sm:text-[40px]">{children}</h1>
}

function Lead({ children }: { children: ReactNode }) {
  return <p className="m-0 text-[17px] leading-relaxed text-ink-soft">{children}</p>
}

function Spinner() {
  return (
    <svg className="size-5 animate-spin text-brand" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity="0.25" strokeWidth="3" />
      <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  )
}

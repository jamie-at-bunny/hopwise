import { useLocation, useNavigate, useRouter } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { useCallback, useEffect, useRef, useState } from 'react'
import { z } from 'zod'
import { publicPathOf } from '#/lib/hosts'
import { enrolInFreeCourse, openBillingPortal, startCourseCheckout, startSubscriptionCheckout } from '#/server/checkout'

/**
 * Signed-out visitors go to `/sign-in?redirect=<this page>?intent=...` first;
 * the page then resumes the intent after sign-in with `useResumeIntent`.
 * Checkout redirects the browser to Stripe; access is granted by the
 * webhook, never here.
 */

export const purchaseSearch = z.object({
  intent: z.enum(['buy', 'subscribe', 'enrol']).optional(),
  plan: z.string().optional(),
  /**
   * A discount code (see ./discount-code). The router reads `?code=2024` as
   * a number, so numbers are accepted and turned back into text; anything
   * else unreadable is dropped rather than breaking the page.
   */
  code: z
    .union([z.string(), z.number()])
    .transform((v) => String(v).trim().slice(0, 64) || undefined)
    .optional()
    .catch(undefined),
})
export type PurchaseSearch = z.infer<typeof purchaseSearch>

export type PurchaseIntent =
  | { kind: 'buy'; courseId: string }
  | { kind: 'subscribe'; planId: string }
  | { kind: 'enrol'; courseId: string; courseSlug: string; lessonId: string | null }

export function intentKey(intent: PurchaseIntent): string {
  return intent.kind === 'subscribe' ? `subscribe:${intent.planId}` : `${intent.kind}:${intent.courseId}`
}

function withIntent(path: string, intent: PurchaseIntent): string {
  const url = new URL(path, 'http://public.invalid')
  url.searchParams.set('intent', intent.kind)
  if (intent.kind === 'subscribe') url.searchParams.set('plan', intent.planId)
  else url.searchParams.delete('plan')

  return url.pathname + url.search
}

/** Server errors are shown as they are unless they look internal. */
function purchaseErrorMessage(error: unknown, action: 'checkout' | 'billing' | 'enrol') {
  const message = error instanceof Error ? error.message.trim() : ''
  const fallback =
    action === 'billing'
      ? 'We could not open billing right now. Try again in a minute.'
      : action === 'enrol'
        ? 'We could not enrol you right now. Try again in a minute.'
        : 'Checkout is not available right now. Try again in a minute.'
  if (!message || message.length > 200 || /not implemented|internal|fetch failed/i.test(message)) {
    return fallback
  }

  return message
}

export function usePurchase({
  signedIn,
  code,
}: {
  signedIn: boolean
  /** Discount code to send with Buy and Subscribe (not checked here; the server does). */
  code?: string | null
}) {
  const router = useRouter()
  const navigate = useNavigate()
  const location = useLocation()
  const buy = useServerFn(startCourseCheckout)
  const subscribe = useServerFn(startSubscriptionCheckout)
  const enrol = useServerFn(enrolInFreeCourse)
  const [pending, setPending] = useState<string | null>(null)
  const [error, setError] = useState<{ key: string; message: string } | null>(null)

  const run = useCallback(
    async (intent: PurchaseIntent) => {
      const key = intentKey(intent)
      setError(null)
      if (!signedIn) {
        await navigate({
          to: '/sign-in',
          search: { redirect: withIntent(publicPathOf(location), intent) },
        })
        return
      }
      setPending(key)
      try {
        if (intent.kind === 'enrol') {
          await enrol({ data: { courseId: intent.courseId } })
          await router.invalidate()
          if (intent.lessonId) {
            await navigate({
              to: '/learn/$courseSlug/$lessonId',
              params: { courseSlug: intent.courseSlug, lessonId: intent.lessonId },
            })
          }
          setPending(null)
          return
        }
        const { url } =
          intent.kind === 'buy'
            ? await buy({ data: { courseId: intent.courseId, code: code || null } })
            : await subscribe({ data: { planId: intent.planId, code: code || null } })
        // Leave pending on: the browser is on its way to Stripe.
        window.location.assign(url)
      } catch (err) {
        setPending(null)
        setError({
          key,
          message: purchaseErrorMessage(err, intent.kind === 'enrol' ? 'enrol' : 'checkout'),
        })
      }
    },
    [signedIn, code, navigate, location, router, buy, subscribe, enrol],
  )

  return {
    run,
    pending,
    errorFor: (intent: PurchaseIntent) => (error && error.key === intentKey(intent) ? error.message : null),
  }
}

/**
 * After sign-in the visitor lands back on the page with `?intent=`. Run it
 * once, and drop it from the URL so a reload does not repeat it.
 */
export function useResumeIntent(
  search: PurchaseSearch,
  signedIn: boolean,
  resolve: (search: PurchaseSearch) => PurchaseIntent | null,
  run: (intent: PurchaseIntent) => Promise<void>,
  /** False while something `run` depends on is still loading (a discount code being checked). */
  ready = true,
) {
  const navigate = useNavigate()
  const done = useRef(false)
  useEffect(() => {
    if (done.current || !signedIn || !search.intent || !ready) return
    done.current = true
    const intent = resolve(search)
    void navigate({
      to: '.',
      search: (prev: Record<string, unknown>) => ({ ...prev, intent: undefined, plan: undefined }),
      replace: true,
    }).then(() => (intent ? run(intent) : undefined))
  }, [search, signedIn, resolve, run, navigate, ready])
}

export function useBillingPortal() {
  const open = useServerFn(openBillingPortal)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const start = useCallback(async () => {
    setError(null)
    setPending(true)
    try {
      const { url } = await open()
      window.location.assign(url)
    } catch (err) {
      setPending(false)
      setError(purchaseErrorMessage(err, 'billing'))
    }
  }, [open])

  return { start, pending, error }
}

import { useRouter } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { useEffect, useState, type ReactNode } from 'react'
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Notice,
  type BadgeTone,
} from '#/components/ui'
import { formatDate } from '#/lib/format'
import { formatMoney } from '#/lib/money'
import {
  cancelSubscriptionFn,
  fetchStudentDetail,
  refundOrderFn,
  revokeAccessFn,
  type StudentDetailData,
} from '#/server/payments/dashboard'

const SOURCE_LABEL: Record<string, string> = {
  purchase: 'Bought',
  subscription: 'Subscription',
  grant: 'Granted by you',
  free: 'Free enrolment',
}

const PAID: { tone: BadgeTone; label: string } = { tone: 'success', label: 'Paid' }
const REFUND_REQUESTED: { tone: BadgeTone; label: string } = { tone: 'warning', label: 'Refund requested' }
const ORDER_BADGES: Record<string, { tone: BadgeTone; label: string }> = {
  refunded: { tone: 'danger', label: 'Refunded' },
  disputed: { tone: 'danger', label: 'Disputed' },
}

export function subscriptionBadge(s: { status: string; cancelAtPeriodEnd: boolean; currentPeriodEnd: Date | null }): {
  tone: BadgeTone
  label: string
} {
  if (s.status === 'past_due') return { tone: 'warning', label: 'Past due' }
  if (s.status === 'canceled') return { tone: 'neutral', label: 'Cancelled' }
  if (s.cancelAtPeriodEnd && s.currentPeriodEnd) {
    return { tone: 'neutral', label: `Cancels ${formatDate(s.currentPeriodEnd)}` }
  }
  if (s.status === 'active') return { tone: 'success', label: 'Active' }
  if (s.status === 'trialing') return { tone: 'accent', label: 'Trial' }
  return { tone: 'neutral', label: s.status.replace(/_/g, ' ') }
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2.5">
      <h3 className="m-0 text-sm font-semibold tracking-wide text-muted-foreground uppercase">{title}</h3>
      {children}
    </section>
  )
}

function Row({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-line px-3.5 py-3">
      <div className="flex min-w-0 flex-col gap-0.5">{children}</div>
      {action ? <div className="flex flex-wrap gap-2">{action}</div> : null}
    </li>
  )
}

/** A destructive button that asks once before it acts. */
function ConfirmAction({
  ask,
  confirm,
  confirming,
  loading,
  onAsk,
  onKeep,
  onConfirm,
}: {
  ask: string
  confirm: string
  confirming: boolean
  loading: boolean
  onAsk: () => void
  onKeep: () => void
  onConfirm: () => void
}) {
  if (!confirming) {
    return (
      <Button size="sm" variant="secondary" onClick={onAsk}>
        {ask}
      </Button>
    )
  }

  return (
    <>
      <Button size="sm" variant="ghost" onClick={onKeep}>
        Keep
      </Button>
      <Button size="sm" variant="danger" loading={loading} onClick={onConfirm}>
        {confirm}
      </Button>
    </>
  )
}

export function StudentDialog({
  userId,
  onOpenChange,
}: {
  userId: string | null
  onOpenChange: (open: boolean) => void
}) {
  const load = useServerFn(fetchStudentDetail)
  const refund = useServerFn(refundOrderFn)
  const cancel = useServerFn(cancelSubscriptionFn)
  const revoke = useServerFn(revokeAccessFn)
  const router = useRouter()
  const [data, setData] = useState<StudentDetailData | null>(null)
  const [loadError, setLoadError] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [message, setMessage] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null)
  const [confirm, setConfirm] = useState<string | null>(null)

  async function reload(id: string) {
    try {
      setData(await load({ data: { userId: id } }))
      setLoadError(false)
    } catch {
      setLoadError(true)
    }
  }

  // biome-ignore lint/correctness/useExhaustiveDependencies: reload only when the student changes, not when `reload` is recreated
  useEffect(() => {
    setData(null)
    setMessage(null)
    setConfirm(null)
    if (userId) void reload(userId)
  }, [userId])

  async function run(
    key: string,
    action: () => Promise<{ ok: true; message?: string } | { ok: false; error: string }>,
  ) {
    if (!userId) return
    setBusy(key)
    setMessage(null)
    try {
      const result = await action()
      setMessage(
        result.ok ? { tone: 'success', text: result.message ?? 'Done.' } : { tone: 'danger', text: result.error },
      )
      setConfirm(null)
      await reload(userId)
      await router.invalidate()
    } catch {
      setMessage({ tone: 'danger', text: 'Something went wrong. Try again.' })
    } finally {
      setBusy(null)
    }
  }

  const student = data?.found ? data.student : null

  return (
    <Dialog open={userId !== null} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl" {...(student ? {} : { 'aria-describedby': undefined })}>
        <DialogHeader>
          <DialogTitle>{student ? student.name || student.email : 'Student'}</DialogTitle>
          {student ? (
            <DialogDescription>
              {student.email} · joined {formatDate(student.joinedAt)}
            </DialogDescription>
          ) : null}
        </DialogHeader>
        {loadError ? (
          <Notice tone="danger" title="We could not load this student." />
        ) : !data ? (
          <p className="m-0 text-muted-foreground" role="status">
            Loading…
          </p>
        ) : !data.found || !student ? (
          <Notice tone="warning" title="This person is not a student of your school." />
        ) : (
          <div className="flex flex-col gap-6">
            {message ? <Notice tone={message.tone} title={message.text} urgent={message.tone === 'danger'} /> : null}

            <Section title="Access">
              {student.entitlements.length === 0 ? (
                <p className="m-0 text-sm text-muted-foreground">No access yet.</p>
              ) : (
                <ul className="m-0 flex list-none flex-col gap-2 p-0">
                  {student.entitlements.map((e) => {
                    const canRevoke = e.live && (e.source === 'grant' || e.source === 'free')
                    return (
                      <Row
                        key={e.id}
                        action={
                          canRevoke ? (
                            <ConfirmAction
                              ask="Revoke access"
                              confirm="Remove access"
                              confirming={confirm === e.id}
                              loading={busy === e.id}
                              onAsk={() => setConfirm(e.id)}
                              onKeep={() => setConfirm(null)}
                              onConfirm={() => void run(e.id, () => revoke({ data: { entitlementId: e.id } }))}
                            />
                          ) : null
                        }
                      >
                        <span className="font-medium">
                          {e.scope === 'all_access' ? 'All access' : (e.courseTitle ?? 'Course')}
                        </span>
                        <span className="flex flex-wrap items-center gap-2 text-[13px] text-muted-foreground">
                          {SOURCE_LABEL[e.source]}
                          {e.live ? (
                            <Badge tone="success">Active</Badge>
                          ) : (
                            <Badge tone="neutral">
                              {e.status === 'revoked'
                                ? `Removed${e.revokedReason ? ` · ${e.revokedReason.replace(/_/g, ' ')}` : ''}`
                                : 'Expired'}
                            </Badge>
                          )}
                          {e.live && e.expiresAt ? `until ${formatDate(e.expiresAt)}` : null}
                        </span>
                      </Row>
                    )
                  })}
                </ul>
              )}
            </Section>

            <Section title="Orders">
              {student.orders.length === 0 ? (
                <p className="m-0 text-sm text-muted-foreground">No course purchases.</p>
              ) : (
                <ul className="m-0 flex list-none flex-col gap-2 p-0">
                  {student.orders.map((o) => {
                    const requested = data.refundRequested.includes(o.id)
                    const badge = ORDER_BADGES[o.status] ?? (requested ? REFUND_REQUESTED : PAID)
                    return (
                      <Row
                        key={o.id}
                        action={
                          o.status === 'paid' && !requested && data.stripeReady ? (
                            <ConfirmAction
                              ask="Refund order"
                              confirm={`Refund ${formatMoney(o.amount, o.currency)}`}
                              confirming={confirm === o.id}
                              loading={busy === o.id}
                              onAsk={() => setConfirm(o.id)}
                              onKeep={() => setConfirm(null)}
                              onConfirm={() => void run(o.id, () => refund({ data: { orderId: o.id } }))}
                            />
                          ) : null
                        }
                      >
                        <span className="font-medium">{o.courseTitle}</span>
                        <span className="flex flex-wrap items-center gap-2 text-[13px] text-muted-foreground">
                          {formatMoney(o.amount, o.currency)} · {formatDate(o.createdAt)}
                          <Badge tone={badge.tone}>{badge.label}</Badge>
                        </span>
                      </Row>
                    )
                  })}
                </ul>
              )}
              {confirm && student.orders.some((o) => o.id === confirm) ? (
                <p className="m-0 text-[13px] text-muted-foreground">
                  Refunds the full amount from your Stripe balance. Access is removed when Stripe confirms the refund.
                </p>
              ) : null}
            </Section>

            <Section title="Subscription">
              {student.subscriptions.length === 0 ? (
                <p className="m-0 text-sm text-muted-foreground">No All access subscription.</p>
              ) : (
                <ul className="m-0 flex list-none flex-col gap-2 p-0">
                  {student.subscriptions.map((s) => {
                    const badge = subscriptionBadge(s)
                    const cancellable = s.status !== 'canceled' && s.status !== 'incomplete_expired'
                    return (
                      <Row
                        key={s.id}
                        action={
                          cancellable && data.stripeReady ? (
                            confirm === s.id ? (
                              <>
                                {!s.cancelAtPeriodEnd ? (
                                  <Button
                                    size="sm"
                                    variant="secondary"
                                    loading={busy === `${s.id}:end`}
                                    onClick={() =>
                                      void run(`${s.id}:end`, () =>
                                        cancel({ data: { subscriptionId: s.id, when: 'period_end' } }),
                                      )
                                    }
                                  >
                                    At period end
                                  </Button>
                                ) : null}
                                <Button
                                  size="sm"
                                  variant="danger"
                                  loading={busy === `${s.id}:now`}
                                  onClick={() =>
                                    void run(`${s.id}:now`, () =>
                                      cancel({ data: { subscriptionId: s.id, when: 'now' } }),
                                    )
                                  }
                                >
                                  Cancel now
                                </Button>
                              </>
                            ) : (
                              <Button size="sm" variant="secondary" onClick={() => setConfirm(s.id)}>
                                Cancel subscription
                              </Button>
                            )
                          ) : null
                        }
                      >
                        <span className="font-medium">
                          All access
                          {s.plan ? ` · ${formatMoney(s.plan.amount, s.plan.currency)} a ${s.plan.interval}` : ''}
                        </span>
                        <span className="flex flex-wrap items-center gap-2 text-[13px] text-muted-foreground">
                          <Badge tone={badge.tone}>{badge.label}</Badge>
                          {s.currentPeriodEnd && s.status !== 'canceled'
                            ? `Period ends ${formatDate(s.currentPeriodEnd)}`
                            : `Since ${formatDate(s.createdAt)}`}
                        </span>
                      </Row>
                    )
                  })}
                </ul>
              )}
              {!data.stripeReady && (student.orders.length > 0 || student.subscriptions.length > 0) ? (
                <p className="m-0 text-[13px] text-muted-foreground">
                  Refunds and cancellations need Stripe to be connected.
                </p>
              ) : null}
            </Section>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}

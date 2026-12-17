import { useRouter } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { CircleAlert, PlugZap } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { Button } from '#/components/ui/button'
import { cn } from 'cn'
import { setUpStripeWebhook } from '#/server/payments/dashboard'

interface StripeBannerProps {
  /** STRIPE_SECRET_KEY is set. */
  configured: boolean
  /** A webhook signing secret is known too. */
  webhooks: boolean
}

function BannerFrame({
  tone,
  icon,
  title,
  action,
  children,
}: {
  tone: 'warning' | 'neutral'
  icon: ReactNode
  title: ReactNode
  action?: ReactNode
  children: ReactNode
}) {
  return (
    <section
      role="status"
      aria-label="Stripe status"
      className="flex items-center gap-4 rounded-lg border border-line bg-white px-5 py-[18px]"
    >
      <span
        aria-hidden="true"
        className={cn('flex shrink-0 [&>svg]:size-6', tone === 'warning' ? 'text-warning' : 'text-muted-foreground')}
      >
        {icon}
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="font-semibold">{title}</span>
        <span className="text-sm text-muted-foreground">{children}</span>
      </span>
      {action}
    </section>
  )
}

/** Shows while a Stripe key is missing, and nothing once both are set. */
export function StripeBanner(props: StripeBannerProps) {
  if (!props.configured) {
    return (
      <BannerFrame tone="neutral" icon={<PlugZap />} title="Payments are not set up yet">
        Set STRIPE_SECRET_KEY on the server to sell courses and All access. You can build courses in the meantime.
      </BannerFrame>
    )
  }
  if (!props.webhooks) return <WebhookBanner />

  return null
}

function WebhookBanner() {
  const router = useRouter()
  const setUp = useServerFn(setUpStripeWebhook)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function onClick() {
    setPending(true)
    setError(null)
    try {
      const result = await setUp()
      if (result.ok) await router.invalidate()
      else setError(result.error)
    } catch {
      setError('Could not reach the server. Try again.')
    } finally {
      setPending(false)
    }
  }

  return (
    <BannerFrame
      tone="warning"
      icon={<CircleAlert />}
      title="Stripe webhooks are not set up"
      action={
        <Button variant="secondary" loading={pending} onClick={() => void onClick()} className="shrink-0">
          Set up webhook
        </Button>
      }
    >
      {error ??
        'Without a webhook, payments go through but students do not get access. We can create it on your Stripe account for you.'}
    </BannerFrame>
  )
}

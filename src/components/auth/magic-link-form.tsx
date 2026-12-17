import { useHydrated } from '@tanstack/react-router'
import { useState, type FormEvent, type ReactNode } from 'react'
import { Button } from '#/components/ui/button'
import { Field, InlineError } from '#/components/ui/form'
import { Input } from '#/components/ui/input'
import { Notice } from '#/components/ui/notice'
import { authClient } from '#/lib/auth-client'

export function MagicLinkForm({
  heading,
  intro,
  callbackURL,
  newUserCallbackURL,
  errorCallbackURL,
  askName = false,
  submitLabel = 'Email me a sign-in link',
  footer,
  initialError,
}: {
  heading: ReactNode
  intro: ReactNode
  /** A path on this site, such as `/library`. */
  callbackURL: string
  newUserCallbackURL?: string
  errorCallbackURL?: string
  askName?: boolean
  submitLabel?: string
  footer?: ReactNode
  /** e.g. an expired-link message from `?error=`. */
  initialError?: string
}) {
  const [email, setEmail] = useState('')
  const [name, setName] = useState('')
  const [sentTo, setSentTo] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(initialError ?? null)
  const [fieldError, setFieldError] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  // Until hydration the form would submit natively (GET with the email in the URL).
  const hydrated = useHydrated()

  async function send(address: string) {
    setPending(true)
    setError(null)
    try {
      const { error: err } = await authClient.signIn.magicLink({
        email: address,
        ...(askName && name.trim() ? { name: name.trim() } : {}),
        callbackURL,
        ...(newUserCallbackURL ? { newUserCallbackURL } : {}),
        ...(errorCallbackURL ? { errorCallbackURL } : {}),
      })
      if (err) {
        setError(
          err.status === 429
            ? 'Too many links requested. Wait a minute and try again.'
            : 'We could not send the link. Check the address and try again.',
        )
        return
      }
      setSentTo(address)
    } catch {
      setError('We could not send the link. Check your connection and try again.')
    } finally {
      setPending(false)
    }
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const address = email.trim().toLowerCase()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) {
      setFieldError('Enter an email address like you@example.com.')
      return
    }
    setFieldError(null)
    void send(address)
  }

  return (
    <div className="flex w-full max-w-[420px] flex-col gap-5">
      <form onSubmit={onSubmit} noValidate className="flex flex-col gap-5 rounded-xl border border-line bg-white p-8">
        <div className="flex flex-col gap-2">
          <h1 className="m-0 text-[28px] leading-tight font-bold">{heading}</h1>
          <p className="m-0 leading-normal text-ink-soft">{intro}</p>
        </div>
        {askName ? (
          <Field label="Your name">
            <Input
              name="name"
              autoComplete="name"
              inputSize="lg"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Jamie Barton"
            />
          </Field>
        ) : null}
        <Field label="Email" error={fieldError}>
          <Input
            name="email"
            type="email"
            autoComplete="email"
            inputSize="lg"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@example.com"
          />
        </Field>
        <Button type="submit" size="lg" loading={pending} disabled={!hydrated}>
          {submitLabel}
        </Button>
        {error ? <InlineError>{error}</InlineError> : null}
      </form>
      {sentTo ? (
        <Notice tone="mail" title="Check your inbox">
          We sent a link to <strong className="font-semibold text-ink">{sentTo}</strong>. It works once and expires in
          15 minutes.{' '}
          <button
            type="button"
            disabled={pending}
            onClick={() => void send(sentTo)}
            className="inline border-0 bg-transparent p-0 font-sans text-sm text-accent-strong underline hover:text-accent-foreground"
          >
            Send it again
          </button>
        </Notice>
      ) : null}
      {footer ? <div className="text-center text-sm text-muted-foreground">{footer}</div> : null}
    </div>
  )
}

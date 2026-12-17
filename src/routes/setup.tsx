import { createFileRoute, redirect, useHydrated } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { useState, type FormEvent } from 'react'
import { Button, Field, InlineError, Input, Notice } from '#/components/ui'
import { completeSetup, fetchSetupState, startSetup } from '#/server/platform/setup'
import { z } from 'zod'

const ERRORS = {
  done: 'This site has already been set up. Refresh the page to continue.',
  taken: 'This site has already been set up by someone else.',
  code: 'That setup code is not right. Open the setup link from the server log again.',
  send: 'We could not send the link. Check the address and try again.',
  signed_out: 'Your sign-in has expired. Enter your email to get a new link.',
  link: 'That link has expired or was already used. Send a new one.',
} as const

type SetupError = keyof typeof ERRORS

/**
 * First-run setup, shown instead of every other page until the site has an
 * admin. It opens with `?code=` from the setup link in the server log. The
 * link in the email comes back here with `?code=`, `?school=` and `?name=`,
 * signed in, and the loader finishes the claim.
 */
export const Route = createFileRoute('/setup')({
  validateSearch: z.object({
    code: z.string().optional(),
    school: z.string().optional(),
    name: z.string().optional(),
    error: z.string().optional(),
  }),
  loaderDeps: ({ search }) => ({ code: search.code, school: search.school, name: search.name, error: search.error }),
  loader: async ({ deps }) => {
    const state = await fetchSetupState({ data: { code: deps.code } })
    if (state.done) throw redirect({ href: state.isAdmin ? '/admin' : '/' })

    let error: SetupError | null = deps.error === 'link' ? 'link' : null
    if (state.signedInAs && deps.school) {
      const { result } = await completeSetup({ data: { code: deps.code, schoolName: deps.school, name: deps.name } })
      if (result === 'claimed') throw redirect({ href: '/admin' })
      error = result
    }

    return { state, error, code: deps.code ?? '', schoolName: deps.school ?? state.schoolName, name: deps.name ?? '' }
  },
  head: () => ({ meta: [{ title: 'Set up your course site' }] }),
  component: SetupPage,
})

function SetupPage() {
  const { state, error: initialError, code, schoolName: initialSchool, name: initialName } = Route.useLoaderData()
  const start = useServerFn(startSetup)
  const hydrated = useHydrated()
  const [schoolName, setSchoolName] = useState(initialSchool)
  const [name, setName] = useState(initialName)
  const [email, setEmail] = useState(state.signedInAs ?? '')
  const [sentTo, setSentTo] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(initialError ? ERRORS[initialError] : null)
  const [pending, setPending] = useState(false)

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const address = email.trim().toLowerCase()
    if (schoolName.trim().length < 2) return setError('Give your school a name.')
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) return setError('Enter an email address like you@example.com.')

    setPending(true)
    setError(null)
    try {
      const result = await start({ data: { code, email: address, schoolName, name } })
      if (result.ok) setSentTo(address)
      else setError(ERRORS[result.error])
    } catch {
      setError(ERRORS.send)
    } finally {
      setPending(false)
    }
  }

  if (!state.codeOk) return <NeedsSetupCode />

  return (
    <main id="main" className="flex min-h-page items-center justify-center bg-surface px-6 py-16 text-ink">
      <div className="flex w-full max-w-[440px] flex-col gap-5">
        <form onSubmit={onSubmit} noValidate className="flex flex-col gap-5 rounded-xl border border-line bg-white p-8">
          <div className="flex flex-col gap-2">
            <h1 className="m-0 text-[28px] leading-tight font-bold">Set up your course site</h1>
            <p className="m-0 leading-normal text-ink-soft">
              Name your school and enter your email. We'll send you a link, and following it makes you the admin of this
              site.
            </p>
          </div>
          <Field label="School name" hint="Shown on your storefront. You can change it later.">
            <Input
              name="schoolName"
              inputSize="lg"
              required
              maxLength={80}
              value={schoolName}
              onChange={(e) => setSchoolName(e.target.value)}
              placeholder="Learn with Jamie"
            />
          </Field>
          <Field label="Your name">
            <Input
              name="name"
              autoComplete="name"
              inputSize="lg"
              maxLength={200}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Jamie Barton"
            />
          </Field>
          <Field label="Your email" hint="You'll sign in with this address to manage the site.">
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
            Email me a setup link
          </Button>
          {error ? <InlineError>{error}</InlineError> : null}
        </form>
        {sentTo ? (
          <Notice tone="mail" title="Check your inbox">
            We sent a link to <strong className="font-semibold text-ink">{sentTo}</strong>. It works once and expires in
            15 minutes.
          </Notice>
        ) : null}
      </div>
    </main>
  )
}

/** Without the right code the form stays closed, so a stranger cannot claim a fresh site. */
function NeedsSetupCode() {
  return (
    <main id="main" className="flex min-h-page items-center justify-center bg-surface px-6 py-16 text-ink">
      <div className="flex w-full max-w-[440px] flex-col gap-2 rounded-xl border border-line bg-white p-8">
        <h1 className="m-0 text-[28px] leading-tight font-bold">This site is not set up yet</h1>
        <p className="m-0 leading-normal text-ink-soft">
          To set it up, open the setup link the server printed in its log when it started. It looks like{' '}
          <code className="text-ink">/setup?code=…</code>. On bunny.net, find it in your app’s logs.
        </p>
      </div>
    </main>
  )
}

import { createFileRoute, useHydrated, useRouter } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { useEffect, useState, type FormEvent } from 'react'
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Field,
  Input,
  PageHeader,
  NativeSelect,
} from '#/components/ui'
import { useSignOut } from '#/lib/use-sign-out'
import { fetchSettingsPage, updateAccountName, updateSchoolCurrency } from '#/server/platform/settings'

export const Route = createFileRoute('/admin/settings')({
  loader: () => fetchSettingsPage(),
  head: () => ({ meta: [{ title: 'Settings · Hopwise' }] }),
  component: SettingsPage,
})

function SettingsPage() {
  const data = Route.useLoaderData()

  return (
    <>
      <PageHeader title="Settings" />
      <div className="flex max-w-3xl flex-col gap-5">
        <AccountCard name={data.user.name} email={data.user.email} />
        <SchoolCard currency={data.school.currency} currencies={data.currencies} lock={data.currencyLock} />
      </div>
    </>
  )
}

function AccountCard({ name: initialName, email }: { name: string; email: string }) {
  const router = useRouter()
  const hydrated = useHydrated()
  const save = useServerFn(updateAccountName)
  const { signOut, pending: signingOut } = useSignOut()
  const [name, setName] = useState(initialName)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  useEffect(() => setName(initialName), [initialName])

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setSaving(true)
    setError(null)
    setSaved(false)
    try {
      const result = await save({ data: { name } })
      if (!result.ok) setError(result.error)
      else {
        setSaved(true)
        await router.invalidate()
      }
    } catch {
      setError('We could not save your name. Try again.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Card aria-labelledby="account-heading">
      <CardHeader>
        <CardTitle id="account-heading">Account</CardTitle>
      </CardHeader>
      <CardContent>
        <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
          <Field label="Your name" error={error ?? undefined}>
            <Input
              name="name"
              autoComplete="name"
              value={name}
              onChange={(e) => {
                setName(e.target.value)
                setSaved(false)
              }}
            />
          </Field>
          <Field label="Email" hint="You sign in with a link sent to this address.">
            <Input value={email} readOnly className="bg-surface-raised text-muted-foreground" />
          </Field>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <Button type="submit" loading={saving} disabled={!hydrated || name.trim() === initialName}>
                Save
              </Button>
              {saved ? (
                <span role="status" className="text-sm font-medium text-success">
                  Saved
                </span>
              ) : null}
            </div>
            <Button variant="secondary" loading={signingOut} onClick={() => void signOut()}>
              Sign out
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  )
}

function SchoolCard({
  currency: initialCurrency,
  currencies,
  lock,
}: {
  currency: string
  currencies: ReadonlyArray<{ code: string; label: string }>
  lock: { locked: boolean; paidCourses: number; plans: number }
}) {
  const router = useRouter()
  const hydrated = useHydrated()
  const save = useServerFn(updateSchoolCurrency)
  const [currency, setCurrency] = useState(initialCurrency)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  useEffect(() => setCurrency(initialCurrency), [initialCurrency])

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setSaving(true)
    setError(null)
    try {
      const result = await save({ data: { currency } })
      if (!result.ok) setError(result.error)
      else {
        setSaved(true)
        await router.invalidate()
      }
    } catch {
      setError('We could not change the currency. Try again.')
    } finally {
      setSaving(false)
    }
  }

  const reasons: string[] = []
  if (lock.paidCourses > 0) {
    reasons.push(`${lock.paidCourses} course${lock.paidCourses === 1 ? ' has' : 's have'} a price`)
  }
  if (lock.plans > 0) reasons.push('your All access plan has a price')

  return (
    <Card aria-labelledby="school-heading">
      <CardHeader>
        <CardTitle id="school-heading">School defaults</CardTitle>
      </CardHeader>
      <CardContent>
        <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
          <Field
            label="Currency"
            error={error ?? undefined}
            hint={
              lock.locked
                ? `Locked because ${reasons.join(' and ')}. Prices are stored in this currency, so it cannot change once something is for sale.`
                : 'Prices for courses and your All access plan use this currency.'
            }
          >
            <NativeSelect
              name="currency"
              value={currency}
              disabled={lock.locked}
              onChange={(e) => {
                setCurrency(e.target.value)
                setSaved(false)
              }}
              className="max-w-sm"
            >
              {currencies.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.label}
                </option>
              ))}
            </NativeSelect>
          </Field>
          {lock.locked ? null : (
            <div className="flex items-center gap-3">
              <Button type="submit" loading={saving} disabled={!hydrated || currency === initialCurrency}>
                Save
              </Button>
              {saved ? (
                <span role="status" className="text-sm font-medium text-success">
                  Saved
                </span>
              ) : null}
            </div>
          )}
        </form>
      </CardContent>
    </Card>
  )
}

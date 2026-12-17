import { createFileRoute, useRouter } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { Check, Copy, Tag } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import {
  Badge,
  Button,
  Card,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  EmptyState,
  Field,
  InlineError,
  Input,
  Notice,
  PageHeader,
  NativeSelect,
  TableBody,
  TableHeader,
  Table,
  TableCell,
  TableHead,
  TableRow,
  type BadgeTone,
} from '#/components/ui'
import { formatDate, formatNumber } from '#/lib/format'
import { currencySymbol, formatMoney, parseMoneyInput } from '#/lib/money'
import {
  createDiscountFn,
  deleteDiscountFn,
  fetchDiscounts,
  setDiscountActiveFn,
  type DiscountsData,
} from '#/server/payments/dashboard'
import type { DiscountCodeRow, DiscountFormErrors, DiscountStatus } from '#/server/payments/discounts'

export const Route = createFileRoute('/admin/discounts')({
  head: () => ({ meta: [{ title: 'Discounts · Hopwise' }] }),
  loader: () => fetchDiscounts(),
  component: Page,
})

const STATUS: Record<DiscountStatus, { label: string; tone: BadgeTone }> = {
  active: { label: 'Active', tone: 'success' },
  off: { label: 'Off', tone: 'neutral' },
  expired: { label: 'Expired', tone: 'warning' },
  used_up: { label: 'Used up', tone: 'warning' },
}

function Page() {
  const data = Route.useLoaderData()
  const router = useRouter()
  const setActive = useServerFn(setDiscountActiveFn)
  const remove = useServerFn(deleteDiscountFn)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [deleting, setDeleting] = useState<DiscountCodeRow | null>(null)

  async function act(id: string, run: () => Promise<{ ok: true } | { ok: false; error: string }>) {
    setBusy(id)
    setError(null)
    try {
      const r = await run()
      if (!r.ok) setError(r.error)
      await router.invalidate()
    } catch {
      setError('That did not work. Try again in a moment.')
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="flex flex-col gap-7">
      <PageHeader
        title="Discounts"
        description="Codes your students enter before they pay. The saving shows on the Stripe checkout page."
        actions={<NewDiscountDialog data={data} />}
      />
      {error ? <Notice tone="warning">{error}</Notice> : null}

      {data.codes.length === 0 ? (
        <EmptyState
          icon={<Tag className="size-5" />}
          title="No discount codes yet"
          description="Make a code for a launch, a newsletter or a friend. You choose what it works on, how often and until when."
          action={<NewDiscountDialog data={data} />}
        />
      ) : (
        <Card aria-label="Discount codes">
          <Table minWidth={880}>
            <TableHeader>
              <TableRow>
                <TableHead>Code</TableHead>
                <TableHead>Discount</TableHead>
                <TableHead>Works on</TableHead>
                <TableHead>Used</TableHead>
                <TableHead>Expires</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.codes.map((c) => (
                <TableRow key={c.id}>
                  <TableCell>
                    <span className="flex items-center gap-1">
                      <span className="font-semibold tracking-[0.02em] text-ink">{c.code}</span>
                      <CopyButton
                        text={c.sharePath ? `${data.storefrontUrl}${c.sharePath}` : c.code}
                        label={c.sharePath ? `Copy a link that applies ${c.code}` : `Copy ${c.code}`}
                      />
                    </span>
                  </TableCell>
                  <TableCell>{c.label}</TableCell>
                  <TableCell>{c.appliesToLabel}</TableCell>
                  <TableCell className="tabular-nums">
                    {formatNumber(c.redemptions)}
                    {c.maxRedemptions != null ? ` of ${formatNumber(c.maxRedemptions)}` : ''}
                    {c.amountDiscounted > 0 ? (
                      <span className="block text-[13px] text-muted-foreground">
                        {formatMoney(c.amountDiscounted, c.currency)} off in total
                      </span>
                    ) : null}
                  </TableCell>
                  <TableCell>{c.expiresAt ? formatDate(c.expiresAt) : 'Never'}</TableCell>
                  <TableCell>
                    <Badge tone={STATUS[c.status].tone}>{STATUS[c.status].label}</Badge>
                  </TableCell>
                  <TableCell>
                    <span className="flex justify-end gap-2">
                      <Button
                        variant="secondary"
                        size="sm"
                        loading={busy === c.id}
                        disabled={busy !== null}
                        onClick={() => void act(c.id, () => setActive({ data: { id: c.id, active: !c.active } }))}
                      >
                        {c.active ? 'Turn off' : 'Turn on'}
                      </Button>
                      <Button variant="secondary" size="sm" disabled={busy !== null} onClick={() => setDeleting(c)}>
                        Delete
                      </Button>
                    </span>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Card>
      )}

      <Dialog open={deleting !== null} onOpenChange={(o) => !o && setDeleting(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete {deleting?.code ?? 'code'}?</DialogTitle>
            <DialogDescription>
              Nobody will be able to use it again. Sales already made with it are not affected.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="secondary" onClick={() => setDeleting(null)}>
              Keep it
            </Button>
            <Button
              variant="danger"
              onClick={() => {
                const target = deleting
                setDeleting(null)
                if (target) void act(target.id, () => remove({ data: { id: target.id } }))
              }}
            >
              Delete code
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

function CopyButton({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false)

  return (
    <button
      type="button"
      aria-label={copied ? 'Copied' : label}
      title={copied ? 'Copied' : label}
      onClick={() => {
        void navigator.clipboard.writeText(text).then(() => {
          setCopied(true)
          setTimeout(() => setCopied(false), 1500)
        })
      }}
      className="flex size-9 items-center justify-center rounded-md border-0 bg-transparent text-muted-foreground hover:bg-surface hover:text-ink"
    >
      {copied ? (
        <Check className="size-4 text-success" aria-hidden="true" />
      ) : (
        <Copy className="size-4" aria-hidden="true" />
      )}
    </button>
  )
}

function wholeNumber(input: string): number | null {
  const text = input.trim()

  return /^\d+$/.test(text) ? Number(text) : null
}

function NewDiscountDialog({ data }: { data: DiscountsData }) {
  const router = useRouter()
  const create = useServerFn(createDiscountFn)
  const [open, setOpen] = useState(false)
  const [code, setCode] = useState('')
  const [kind, setKind] = useState<'percent' | 'amount'>('percent')
  const [value, setValue] = useState('')
  const [appliesTo, setAppliesTo] = useState('all')
  const [limit, setLimit] = useState('')
  const [expires, setExpires] = useState('')
  const [errors, setErrors] = useState<DiscountFormErrors>({})
  const [busy, setBusy] = useState(false)

  function reset() {
    setCode('')
    setKind('percent')
    setValue('')
    setAppliesTo('all')
    setLimit('')
    setExpires('')
    setErrors({})
  }

  async function submit(e: FormEvent) {
    e.preventDefault()
    const next: DiscountFormErrors = {}
    const amount = kind === 'percent' ? wholeNumber(value) : parseMoneyInput(value, data.currency)
    if (amount === null) {
      next.value = kind === 'percent' ? 'Use a whole number from 1 to 99.' : 'Enter an amount, such as 10 or 7.50.'
    }
    const max = wholeNumber(limit)
    if (limit.trim() !== '' && max === null) {
      next.maxRedemptions = 'Use a whole number, or leave it empty for no limit.'
    }
    // The code works until the end of the chosen day, in the creator's own time zone.
    const expiresAt = expires ? new Date(`${expires}T23:59:59`).getTime() : null
    if (expiresAt !== null && Number.isNaN(expiresAt)) next.expiresAt = 'Pick a date.'
    if (Object.keys(next).length > 0) {
      setErrors(next)
      return
    }
    setBusy(true)
    setErrors({})
    try {
      const r = await create({ data: { code, kind, value: amount, appliesTo, maxRedemptions: max, expiresAt } })
      if (!r.ok) {
        setErrors(r.errors)
        return
      }
      setOpen(false)
      await router.invalidate()
    } catch {
      setErrors({ form: 'Could not create the code. Try again.' })
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o)
        if (o) reset()
      }}
    >
      <DialogTrigger asChild>
        <Button>New code</Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>New discount code</DialogTitle>
          <DialogDescription>
            A code cannot be changed once it is made. You can turn it off or delete it at any time.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="flex flex-col gap-5" noValidate>
          <Field label="Code" hint="What students type. Letters and numbers, no spaces." error={errors.code}>
            <Input
              name="code"
              value={code}
              maxLength={32}
              autoFocus
              autoCapitalize="characters"
              autoComplete="off"
              spellCheck={false}
              placeholder="SPRING20"
              className="uppercase placeholder:normal-case"
              onChange={(e) => setCode(e.target.value.toUpperCase())}
            />
          </Field>
          <div className="grid gap-5 sm:grid-cols-2">
            <Field label="Type">
              <NativeSelect
                value={kind}
                onChange={(e) => {
                  setKind(e.target.value === 'amount' ? 'amount' : 'percent')
                  setValue('')
                }}
              >
                <option value="percent">Percentage off</option>
                <option value="amount">Fixed amount off</option>
              </NativeSelect>
            </Field>
            <Field label={kind === 'percent' ? 'Percent off' : 'Amount off'} error={errors.value}>
              <Input
                name="value"
                inputMode={kind === 'percent' ? 'numeric' : 'decimal'}
                value={value}
                maxLength={12}
                placeholder={kind === 'percent' ? '20' : '10'}
                {...(kind === 'amount' ? { prefix: currencySymbol(data.currency) } : {})}
                onChange={(e) => setValue(e.target.value)}
              />
            </Field>
          </div>
          <Field
            label="Works on"
            hint="On All access, the code comes off the first payment only."
            error={errors.appliesTo}
          >
            <NativeSelect value={appliesTo} onChange={(e) => setAppliesTo(e.target.value)}>
              <option value="all">Everything</option>
              {data.hasPlans ? <option value="all_access">All access only</option> : null}
              {data.courses.map((c) => (
                <option key={c.id} value={c.id}>
                  Only “{c.title}”
                </option>
              ))}
            </NativeSelect>
          </Field>
          <div className="grid gap-5 sm:grid-cols-2">
            <Field label="Number of uses" hint="Leave empty for no limit." error={errors.maxRedemptions}>
              <Input
                name="limit"
                inputMode="numeric"
                value={limit}
                maxLength={7}
                placeholder="No limit"
                onChange={(e) => setLimit(e.target.value)}
              />
            </Field>
            <Field label="Last day it works" hint="Leave empty for no end date." error={errors.expiresAt}>
              <Input name="expires" type="date" value={expires} onChange={(e) => setExpires(e.target.value)} />
            </Field>
          </div>
          {errors.form ? <InlineError>{errors.form}</InlineError> : null}
          <DialogFooter>
            <Button variant="secondary" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={busy}>
              Create code
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

import { useQuery } from '@tanstack/react-query'
import { Tag } from 'lucide-react'
import { useEffect, useId, useState, type FormEvent } from 'react'
import { Button } from '#/components/ui/button'
import { Input } from '#/components/ui/input'
import { previewDiscount, type DiscountPreview } from '#/server/checkout'

/**
 * The code lives in the page URL (`?code=SPRING20`), so it survives the trip
 * through sign-in and a creator can share a link with it already applied.
 * `usePurchase` sends it along at checkout, where the server checks it again.
 */

export type DiscountTarget = { courseId: string } | { planId: string }

export interface DiscountState {
  code: string | undefined
  checking: boolean
  /** Set when the code works for this course or plan. */
  applied: DiscountPreview | null
  /** Why the code in the URL cannot be used here. */
  error: string | null
}

export function useDiscountPreview(code: string | undefined, target: DiscountTarget | null): DiscountState {
  const trimmed = code?.trim() || undefined
  const query = useQuery({
    queryKey: ['discount-preview', trimmed, target],
    queryFn: () => previewDiscount({ data: { code: trimmed!, ...target! } }),
    enabled: Boolean(trimmed && target),
    staleTime: 60_000,
    retry: false,
    refetchOnWindowFocus: false,
  })
  if (!trimmed || !target) return { code: trimmed, checking: false, applied: null, error: null }

  return {
    code: trimmed,
    checking: query.isPending,
    applied: query.data?.ok ? query.data.discount : null,
    error:
      query.data && !query.data.ok
        ? query.data.error
        : query.isError
          ? 'We could not check that code. Try again in a moment.'
          : null,
  }
}

export function DiscountCodeField({
  state,
  onChange,
}: {
  state: DiscountState
  /** Put the code in the URL, or take it out (undefined). */
  onChange: (code: string | undefined) => void
}) {
  const inputId = useId()
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState('')

  // A code that failed stays in the box so it can be corrected.
  useEffect(() => {
    if (state.error && state.code) {
      setDraft(state.code)
      setOpen(true)
    }
  }, [state.error, state.code])

  if (state.applied) {
    return (
      <p role="status" className="m-0 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-ink-soft">
        <Tag className="size-4 shrink-0 text-brand" aria-hidden="true" />
        <span>
          <strong className="font-semibold text-ink">{state.applied.code}</strong> applied: {state.applied.label}.{' '}
          {state.applied.firstPaymentOnly
            ? `Your first payment is ${state.applied.priceLabel}.`
            : `You pay ${state.applied.priceLabel}.`}
        </span>
        <button
          type="button"
          onClick={() => {
            setDraft('')
            setOpen(false)
            onChange(undefined)
          }}
          className="min-h-9 border-0 bg-transparent p-0 font-sans text-sm font-medium text-brand underline hover:text-brand-hover"
        >
          Remove
        </button>
      </p>
    )
  }

  if (state.checking) {
    return (
      <p role="status" className="m-0 text-sm text-muted-foreground">
        Checking {state.code}…
      </p>
    )
  }

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="min-h-9 self-start border-0 bg-transparent p-0 font-sans text-sm font-medium text-brand underline hover:text-brand-hover"
      >
        Have a discount code?
      </button>
    )
  }

  function apply(e: FormEvent) {
    e.preventDefault()
    const code = draft.trim().toUpperCase()
    if (code) onChange(code)
  }

  return (
    <form onSubmit={apply} className="flex flex-col gap-1.5" noValidate>
      <label htmlFor={inputId} className="text-sm font-medium text-ink">
        Discount code
      </label>
      <div className="flex flex-wrap gap-2">
        <Input
          id={inputId}
          name="code"
          value={draft}
          maxLength={32}
          autoFocus={!state.error}
          autoCapitalize="characters"
          autoComplete="off"
          spellCheck={false}
          aria-invalid={state.error ? true : undefined}
          aria-describedby={state.error ? `${inputId}-error` : undefined}
          onChange={(e) => setDraft(e.target.value.toUpperCase())}
          className="max-w-[220px] min-w-[140px] flex-1 uppercase"
        />
        <Button type="submit" variant="secondary" disabled={!draft.trim()}>
          Apply
        </Button>
      </div>
      {state.error ? (
        <span id={`${inputId}-error`} role="alert" className="text-[13px] font-medium text-danger">
          {state.error}
        </span>
      ) : null}
    </form>
  )
}

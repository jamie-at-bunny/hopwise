import { ErrorComponent, useRouter, type ErrorComponentProps } from '@tanstack/react-router'
import type { ReactNode } from 'react'
import { buttonVariants } from '#/components/ui/button'

function Frame({ code, title, children }: { code: string; title: string; children: ReactNode }) {
  return (
    <div className="flex min-h-page items-center justify-center bg-surface px-6 py-16 text-ink">
      <div className="flex w-full max-w-[460px] flex-col gap-5 rounded-xl border border-line bg-white p-8">
        <span className="text-sm font-semibold text-muted-foreground">{code}</span>
        <h1 className="m-0 text-[28px] leading-tight font-bold">{title}</h1>
        {children}
      </div>
    </div>
  )
}

export function NotFound() {
  return (
    <Frame code="404" title="Page not found">
      <p className="m-0 leading-relaxed text-ink-soft">The page you asked for does not exist here, or it has moved.</p>
      <div className="flex flex-wrap gap-2.5">
        <a href="/" className={buttonVariants()}>
          Go to the home page
        </a>
      </div>
    </Frame>
  )
}

export function DefaultCatchBoundary({ error }: ErrorComponentProps) {
  const router = useRouter()
  if (import.meta.env.DEV) console.error(error)
  return (
    <Frame code="Error" title="Something went wrong">
      <p className="m-0 leading-relaxed text-ink-soft">
        We could not load this page. Try again, and if it keeps happening, come back in a few minutes.
      </p>
      {import.meta.env.DEV ? (
        <div className="max-h-48 overflow-auto rounded-md bg-surface p-3 text-sm">
          <ErrorComponent error={error} />
        </div>
      ) : null}
      <div className="flex flex-wrap gap-2.5">
        <button type="button" className={buttonVariants()} onClick={() => void router.invalidate()}>
          Try again
        </button>
        <a href="/" className={buttonVariants({ variant: 'secondary' })}>
          Go to the home page
        </a>
      </div>
    </Frame>
  )
}

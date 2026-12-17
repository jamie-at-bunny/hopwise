import type { ComponentProps } from 'react'
import { cn } from 'cn'

/** A `<section>`: name it with `aria-labelledby` (pointing at its CardTitle) or `aria-label`. */
function Card({ className, ...props }: ComponentProps<'section'>) {
  return (
    <section
      data-slot="card"
      className={cn('min-w-0 overflow-hidden rounded-lg border bg-card text-card-foreground', className)}
      {...props}
    />
  )
}

function CardHeader({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      data-slot="card-header"
      className={cn('flex flex-wrap items-center justify-between gap-3 border-b px-5 py-[18px]', className)}
      {...props}
    />
  )
}

function CardTitle({ className, ...props }: ComponentProps<'h2'>) {
  return <h2 data-slot="card-title" className={cn('m-0 text-lg font-semibold', className)} {...props} />
}

/** Links or buttons on the right of a CardHeader. */
function CardAction({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div data-slot="card-action" className={cn('flex items-center gap-2 text-sm font-medium', className)} {...props} />
  )
}

function CardContent({ className, ...props }: ComponentProps<'div'>) {
  return <div data-slot="card-content" className={cn('flex flex-col gap-4 px-5 py-[18px]', className)} {...props} />
}

export { Card, CardAction, CardContent, CardHeader, CardTitle }

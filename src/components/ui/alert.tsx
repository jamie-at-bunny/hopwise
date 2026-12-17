import { cva, type VariantProps } from 'class-variance-authority'
import type { ComponentProps } from 'react'
import { cn } from 'cn'

const alertVariants = cva(
  'group/alert flex flex-wrap items-start justify-between gap-x-4 gap-y-3 rounded-lg border px-5 py-[18px]',
  {
    variants: {
      tone: {
        info: 'border-border bg-card **:data-[slot=alert-icon]:text-accent-strong',
        mail: 'border-border bg-card **:data-[slot=alert-icon]:text-success',
        success: 'border-transparent bg-success-tint text-success-strong **:data-[slot=alert-icon]:text-success',
        warning: 'border-warning-line bg-warning-soft text-warning-strong **:data-[slot=alert-icon]:text-warning',
        danger: 'border-transparent bg-danger-tint text-danger **:data-[slot=alert-icon]:text-danger',
      },
    },
    defaultVariants: { tone: 'info' },
  },
)

type AlertTone = NonNullable<VariantProps<typeof alertVariants>['tone']>

/** `role` defaults to `status` (announced politely); pass `role="alert"` for errors that block the user. */
function Alert({
  className,
  tone,
  role = 'status',
  ...props
}: ComponentProps<'div'> & VariantProps<typeof alertVariants>) {
  return (
    <div data-slot="alert" data-tone={tone} role={role} className={cn(alertVariants({ tone }), className)} {...props} />
  )
}

/** Wraps the title and description next to the icon. */
function AlertBody({ className, ...props }: ComponentProps<'div'>) {
  return <div data-slot="alert-body" className={cn('flex min-w-0 flex-1 flex-col gap-1', className)} {...props} />
}

function AlertTitle({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      data-slot="alert-title"
      className={cn(
        'font-semibold group-data-[tone=info]/alert:text-foreground group-data-[tone=mail]/alert:text-foreground',
        className,
      )}
      {...props}
    />
  )
}

function AlertDescription({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      data-slot="alert-description"
      className={cn(
        'text-sm group-data-[tone=info]/alert:text-muted-foreground group-data-[tone=mail]/alert:text-muted-foreground',
        className,
      )}
      {...props}
    />
  )
}

function AlertAction({ className, ...props }: ComponentProps<'div'>) {
  return <div data-slot="alert-action" className={cn('flex shrink-0 items-center gap-2', className)} {...props} />
}

export { Alert, AlertAction, AlertBody, AlertDescription, AlertTitle, type AlertTone }

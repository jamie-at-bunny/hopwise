import { createLink } from '@tanstack/react-router'
import { cva, type VariantProps } from 'class-variance-authority'
import { Slot } from 'radix-ui'
import type { ComponentProps } from 'react'
import { cn } from 'cn'

/**
 * Class names for a button-looking element that is not a `<button>` or a
 * router link, such as a plain `<a href>`. `primary` uses the brand colour:
 * the school's inside the storefront, the app accent in the dashboard.
 */
const buttonClasses = cva(
  'inline-flex items-center justify-center gap-2 font-sans font-semibold no-underline transition-colors select-none ' +
    'disabled:cursor-not-allowed disabled:opacity-55 aria-disabled:pointer-events-none aria-disabled:opacity-55',
  {
    variants: {
      variant: {
        primary: 'bg-primary text-primary-foreground hover:bg-brand-hover hover:text-primary-foreground',
        secondary:
          'border border-input bg-background font-medium text-foreground hover:border-subtle hover:bg-surface-raised hover:text-foreground',
        outline: 'border border-foreground bg-transparent text-foreground hover:bg-foreground hover:text-background',
        ghost: 'bg-transparent font-medium text-foreground hover:bg-muted hover:text-foreground',
        danger: 'border border-destructive bg-destructive text-white hover:bg-[#861f15] hover:text-white',
      },
      size: {
        sm: 'min-h-10 rounded-md px-3.5 text-sm',
        md: 'min-h-11 rounded-md px-[18px] text-[15px]',
        lg: 'min-h-[52px] rounded-cta px-[26px] text-[17px]',
      },
      block: {
        true: 'w-full',
      },
    },
    defaultVariants: {
      variant: 'primary',
      size: 'md',
    },
  },
)

/** Merged with `cn`, so a variant's font weight wins over the base one. */
function buttonVariants(props?: VariantProps<typeof buttonClasses>): string {
  return cn(buttonClasses(props))
}

type ButtonProps = ComponentProps<'button'> &
  VariantProps<typeof buttonClasses> & {
    /** Render the child element (e.g. a `<Link>`) with button styles. */
    asChild?: boolean
    /** Shows a spinner and disables the button. */
    loading?: boolean
  }

function Button({
  className,
  variant,
  size,
  block,
  asChild = false,
  loading = false,
  disabled,
  children,
  type = 'button',
  ...props
}: ButtonProps) {
  if (asChild) {
    return (
      <Slot.Root data-slot="button" className={cn(buttonVariants({ variant, size, block }), className)} {...props}>
        {children}
      </Slot.Root>
    )
  }

  return (
    <button
      data-slot="button"
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={cn(buttonVariants({ variant, size, block }), className)}
      {...props}
    >
      {loading ? <Spinner /> : null}
      {children}
    </button>
  )
}

function Spinner() {
  return (
    <svg className="size-4 animate-spin" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity="0.3" strokeWidth="3" />
      <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  )
}

function ButtonAnchor({
  className,
  variant,
  size,
  block,
  ...props
}: ComponentProps<'a'> & VariantProps<typeof buttonClasses>) {
  return <a data-slot="button" className={cn(buttonVariants({ variant, size, block }), className)} {...props} />
}

/** A router link styled as a button, typed like `<Link>`. */
const ButtonLink = createLink(ButtonAnchor)

export { Button, ButtonLink, buttonVariants, type ButtonProps }

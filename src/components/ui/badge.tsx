import { cva, type VariantProps } from 'class-variance-authority'
import { Slot } from 'radix-ui'
import type { ComponentProps } from 'react'
import { cn } from 'cn'

const badgeVariants = cva(
  'inline-flex items-center rounded-full px-2.5 py-1 text-[13px] leading-none font-medium whitespace-nowrap',
  {
    variants: {
      tone: {
        neutral: 'bg-line-soft text-avatar',
        success: 'bg-success-tint text-success',
        warning: 'bg-warning-tint text-warning',
        danger: 'bg-danger-tint text-danger',
        accent: 'bg-accent text-accent-foreground',
        brand: 'bg-brand-tint text-brand',
      },
    },
    defaultVariants: { tone: 'neutral' },
  },
)

type BadgeTone = NonNullable<VariantProps<typeof badgeVariants>['tone']>

function Badge({
  className,
  tone,
  asChild = false,
  ...props
}: ComponentProps<'span'> & VariantProps<typeof badgeVariants> & { asChild?: boolean }) {
  const Comp = asChild ? Slot.Root : 'span'

  return <Comp data-slot="badge" className={cn(badgeVariants({ tone }), className)} {...props} />
}

function CourseStatusBadge({ status }: { status: 'draft' | 'published' }) {
  return status === 'published' ? <Badge tone="success">Published</Badge> : <Badge tone="warning">Draft</Badge>
}

export { Badge, type BadgeTone, badgeVariants, CourseStatusBadge }

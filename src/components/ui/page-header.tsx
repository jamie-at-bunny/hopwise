import type { ReactNode } from 'react'
import { cn } from 'cn'

export function PageHeader({
  title,
  description,
  actions,
  eyebrow,
  className,
}: {
  title: ReactNode
  description?: ReactNode
  actions?: ReactNode
  /** Small text above the title, e.g. a breadcrumb or "Step 1 of 4". */
  eyebrow?: ReactNode
  className?: string
}) {
  return (
    <div className={cn('flex flex-wrap items-center justify-between gap-4', className)}>
      <div className="flex min-w-0 flex-col gap-1.5">
        {eyebrow ? <span className="text-sm font-semibold text-muted-foreground">{eyebrow}</span> : null}
        <h1 className="m-0 text-[30px] leading-[1.1]">{title}</h1>
        {description ? <p className="m-0 max-w-2xl text-muted-foreground">{description}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap gap-2.5">{actions}</div> : null}
    </div>
  )
}

import type { ReactNode } from 'react'
import { cn } from 'cn'

export function EmptyState({
  icon,
  title,
  description,
  action,
  className,
}: {
  icon?: ReactNode
  title: ReactNode
  description?: ReactNode
  action?: ReactNode
  className?: string
}) {
  return (
    <div
      className={cn(
        'flex flex-col items-center gap-3 rounded-lg border border-dashed border-line-strong bg-white px-6 py-12 text-center',
        className,
      )}
    >
      {icon ? (
        <span aria-hidden="true" className="flex text-brand [&>svg]:size-7">
          {icon}
        </span>
      ) : null}
      <h2 className="m-0 text-lg font-semibold">{title}</h2>
      {description ? <p className="m-0 max-w-md text-muted-foreground">{description}</p> : null}
      {action ? <div className="flex flex-wrap justify-center gap-2.5 pt-1">{action}</div> : null}
    </div>
  )
}

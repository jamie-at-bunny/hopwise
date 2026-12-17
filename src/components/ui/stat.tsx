import type { ReactNode } from 'react'
import { cn } from 'cn'

export function Stat({
  label,
  value,
  note,
  noteTone = 'muted',
  className,
}: {
  label: ReactNode
  value: ReactNode
  note?: ReactNode
  noteTone?: 'muted' | 'success' | 'warning' | 'danger'
  className?: string
}) {
  return (
    <div className={cn('flex flex-col gap-1.5 rounded-lg border border-line bg-white p-5', className)}>
      <span className="text-sm text-muted-foreground">{label}</span>
      <span className="font-display text-[30px] leading-tight font-semibold">{value}</span>
      {note ? (
        <span
          className={cn(
            'text-[13px]',
            noteTone === 'muted' && 'text-muted-foreground',
            noteTone === 'success' && 'font-medium text-success',
            noteTone === 'warning' && 'font-medium text-warning',
            noteTone === 'danger' && 'font-medium text-danger',
          )}
        >
          {note}
        </span>
      ) : null}
    </div>
  )
}

export function StatGrid({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <section className={cn('grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-4', className)}>{children}</section>
  )
}

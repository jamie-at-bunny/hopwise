import { cn } from 'cn'
import { Progress } from './progress'

const tones = {
  brand: { track: 'bg-line-soft', fill: 'bg-primary' },
  warning: { track: 'bg-warning-line', fill: 'bg-[#C98A00]' },
}

/** A Progress with an accessible name and, optionally, "72%" beside it. `value` is 0-100. */
export function ProgressBar({
  value,
  label,
  size = 'sm',
  tone = 'brand',
  showValue = false,
  className,
}: {
  value: number
  /** Accessible name, e.g. "Course progress". */
  label: string
  /** sm = 6px, md = 8px. */
  size?: 'sm' | 'md'
  tone?: keyof typeof tones
  showValue?: boolean
  className?: string
}) {
  const pct = Math.max(0, Math.min(100, Math.round(value)))

  return (
    <span className={cn('flex items-center gap-2', className)}>
      <Progress
        value={pct}
        aria-label={label}
        className={cn('min-w-0 flex-1', tones[tone].track, size === 'md' && 'h-2')}
        indicatorClassName={tones[tone].fill}
      />
      {showValue ? <span className="text-[13px] text-muted-foreground tabular-nums">{pct}%</span> : null}
    </span>
  )
}

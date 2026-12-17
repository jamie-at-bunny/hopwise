import type { ButtonHTMLAttributes } from 'react'
import { cn } from 'cn'

/** A pill toggle for list filters. Wrap a set of them in a `role="group"`. */
export function FilterChip({
  selected,
  className,
  ...props
}: Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'type'> & { selected: boolean }) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      className={cn(
        'inline-flex min-h-11 items-center rounded-full border px-3.5 font-sans text-[15px] font-medium',
        selected
          ? 'border-accent-strong bg-accent text-accent-foreground'
          : 'border-line-strong bg-white text-ink hover:bg-surface',
        className,
      )}
      {...props}
    />
  )
}

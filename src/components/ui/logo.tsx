import { cn } from 'cn'
import { initials as toInitials } from '#/lib/format'

/** The school's logo and name. Without a logo, a square in the brand colour stands in. */
export function BrandMark({
  name,
  logoUrl,
  size = 'md',
  className,
}: {
  name: string
  logoUrl?: string | null
  size?: 'sm' | 'md'
  className?: string
}) {
  const box = size === 'sm' ? 'size-[26px] rounded-[7px]' : 'size-[30px] rounded-sm'
  return (
    <span className={cn('inline-flex min-w-0 items-center gap-2.5 text-ink', className)}>
      {logoUrl ? (
        <img
          src={logoUrl}
          alt=""
          width={size === 'sm' ? 26 : 30}
          height={size === 'sm' ? 26 : 30}
          className={cn('block shrink-0 object-contain', box)}
        />
      ) : (
        <span aria-hidden="true" className={cn('block shrink-0 bg-brand', box)} />
      )}
      <span className={cn('truncate font-display font-bold', size === 'sm' ? 'text-lg' : 'text-xl')}>{name}</span>
    </span>
  )
}

export function Avatar({ name, size = 32, className }: { name: string; size?: 28 | 32 | 36; className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        'inline-flex shrink-0 items-center justify-center rounded-full bg-line-soft font-semibold text-avatar',
        size === 28 && 'size-7 text-[11px]',
        size === 32 && 'size-8 text-xs',
        size === 36 && 'size-9 text-[13px]',
        className,
      )}
    >
      {toInitials(name)}
    </span>
  )
}

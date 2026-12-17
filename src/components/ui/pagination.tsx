import { Link } from '@tanstack/react-router'
import { formatNumber } from '#/lib/format'
import { Button, buttonVariants } from './button'

/** Footer of a paged table. The page lives in the current route's `?page=`, with page 1 left out of the URL. */
export function Pagination({
  label,
  page,
  pageSize,
  total,
}: {
  label: string
  page: number
  pageSize: number
  total: number
}) {
  const pageCount = Math.max(1, Math.ceil(total / pageSize))
  const first = total === 0 ? 0 : (page - 1) * pageSize + 1
  const last = Math.min(total, page * pageSize)

  return (
    <nav
      aria-label={label}
      className="flex flex-wrap items-center justify-between gap-3 border-t border-line-soft px-5 py-3"
    >
      <span className="text-sm text-muted-foreground" aria-live="polite">
        {formatNumber(first)}–{formatNumber(last)} of {formatNumber(total)}
      </span>
      {pageCount > 1 ? (
        <span className="flex gap-2">
          <PageLink page={page - 1} disabled={page <= 1} label="Previous" />
          <PageLink page={page + 1} disabled={page >= pageCount} label="Next" />
        </span>
      ) : null}
    </nav>
  )
}

function PageLink({ page, disabled, label }: { page: number; disabled: boolean; label: string }) {
  if (disabled) {
    return (
      <Button variant="secondary" disabled>
        {label}
      </Button>
    )
  }

  return (
    <Link
      to="."
      search={(prev: Record<string, unknown>) => ({ ...prev, page: page > 1 ? page : undefined })}
      className={buttonVariants({ variant: 'secondary' })}
    >
      {label}
    </Link>
  )
}

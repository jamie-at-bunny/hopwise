import { Avatar } from '#/components/ui'

export function PersonButton({ name, email, onClick }: { name: string; email: string; onClick: () => void }) {
  const displayName = name || email

  return (
    <button
      type="button"
      onClick={onClick}
      className="flex min-h-11 items-center gap-3 border-0 bg-transparent p-0 text-left font-sans hover:[&_.name]:text-accent-strong"
      aria-label={`Open ${displayName}`}
    >
      <Avatar name={displayName} size={32} />
      <span className="flex flex-col">
        <span className="name font-semibold text-ink">{displayName}</span>
        <span className="text-[13px] text-muted-foreground">{email}</span>
      </span>
    </button>
  )
}

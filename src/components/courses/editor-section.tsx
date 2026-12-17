import { ChevronLeft } from 'lucide-react'
import type { ReactNode, Ref } from 'react'
import { cn } from 'cn'

/** Top of the editor pane. The heading takes focus after selecting an item on a small screen. */
export function EditorHeader({
  eyebrow,
  title,
  meta,
  actions,
  onBack,
  headingRef,
}: {
  eyebrow: ReactNode
  title: ReactNode
  meta?: ReactNode
  actions?: ReactNode
  onBack: () => void
  headingRef?: Ref<HTMLHeadingElement>
}) {
  return (
    <header className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2 min-[900px]:hidden">
        <button
          type="button"
          onClick={onBack}
          className="-ml-2 inline-flex min-h-11 items-center gap-1 rounded-md border-0 bg-transparent px-2 font-sans text-[15px] font-medium text-accent-strong hover:bg-white hover:text-accent-foreground"
        >
          <ChevronLeft className="size-4" aria-hidden="true" />
          Back to curriculum
        </button>
        {actions ? <div className="flex shrink-0 items-center gap-1.5">{actions}</div> : null}
      </div>
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="flex min-w-0 flex-[1_1_320px] flex-col gap-1.5">
          <p className="m-0 text-[13px] font-medium tracking-[0.01em] text-muted-foreground">{eyebrow}</p>
          <h2
            id="editor-heading"
            ref={headingRef}
            tabIndex={-1}
            className="m-0 text-[26px] leading-[1.15] font-semibold tracking-[-0.02em] [overflow-wrap:anywhere] focus:outline-none focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-brand sm:text-[30px]"
          >
            {title}
          </h2>
          {meta ? <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 pt-0.5">{meta}</div> : null}
        </div>
        {actions ? <div className="hidden shrink-0 items-center gap-1.5 min-[900px]:flex">{actions}</div> : null}
      </div>
    </header>
  )
}

export function EditorSection({
  id,
  title,
  description,
  action,
  tone = 'default',
  className,
  children,
}: {
  id: string
  title: ReactNode
  description?: ReactNode
  action?: ReactNode
  tone?: 'default' | 'danger'
  className?: string
  children: ReactNode
}) {
  return (
    <section
      aria-labelledby={id}
      className={cn(
        'min-w-0 rounded-lg border bg-white',
        tone === 'danger' ? 'border-danger/25' : 'border-line',
        className,
      )}
    >
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 px-5 pt-5 sm:px-6">
        <div className="flex min-w-0 flex-col gap-0.5">
          <h3 id={id} className={cn('m-0 text-[17px] leading-snug font-semibold', tone === 'danger' && 'text-danger')}>
            {title}
          </h3>
          {description ? <p className="m-0 text-[13px] text-muted-foreground">{description}</p> : null}
        </div>
        {action ? <div className="flex shrink-0 items-center gap-2">{action}</div> : null}
      </div>
      <div className="flex flex-col gap-5 px-5 pt-4 pb-5 sm:px-6 sm:pb-6">{children}</div>
    </section>
  )
}

import { cloneElement, isValidElement, useId, type ComponentProps, type ReactElement, type ReactNode } from 'react'
import { cn } from 'cn'
import { Checkbox } from './checkbox'
import { Label } from './label'

interface FieldControlProps {
  id: string
  'aria-describedby'?: string
  'aria-invalid'?: true
}

/**
 * Label, control and hint or error. Pass one control as the child (it
 * receives id / aria-describedby / aria-invalid), or a render function for
 * custom markup.
 */
export function Field({
  label,
  hint,
  error,
  id: idProp,
  className,
  children,
}: {
  label: ReactNode
  hint?: ReactNode
  error?: ReactNode
  id?: string
  className?: string
  children: ReactElement<Partial<FieldControlProps>> | ((props: FieldControlProps) => ReactNode)
}) {
  const autoId = useId()
  const id = idProp ?? autoId
  const hintId = hint ? `${id}-hint` : undefined
  const errorId = error ? `${id}-error` : undefined
  const describedBy = [hintId, errorId].filter(Boolean).join(' ') || undefined
  const controlProps: FieldControlProps = {
    id,
    ...(describedBy ? { 'aria-describedby': describedBy } : {}),
    ...(error ? { 'aria-invalid': true as const } : {}),
  }

  return (
    <div data-slot="field" className={cn('flex flex-col gap-1.5', className)}>
      <Label htmlFor={id}>{label}</Label>
      {typeof children === 'function'
        ? children(controlProps)
        : isValidElement(children)
          ? cloneElement(children, controlProps)
          : children}
      {hint ? (
        <span id={hintId} className="text-[13px] text-muted-foreground">
          {hint}
        </span>
      ) : null}
      {error ? (
        <span id={errorId} className="text-[13px] font-medium text-destructive">
          {error}
        </span>
      ) : null}
    </div>
  )
}

/** A label row with the checkbox on the right. */
export function CheckboxRow({
  label,
  hint,
  className,
  ...props
}: ComponentProps<typeof Checkbox> & { label: ReactNode; hint?: ReactNode }) {
  const id = useId()

  return (
    <div className={cn('flex min-h-11 items-center justify-between gap-4', className)}>
      <Label htmlFor={id} className="flex cursor-pointer flex-col items-start gap-0.5 text-[15px]">
        <span>{label}</span>
        {hint ? <span className="text-[13px] font-normal text-muted-foreground">{hint}</span> : null}
      </Label>
      <Checkbox id={id} {...props} />
    </div>
  )
}

/** An error that belongs to a whole form or action, not to one field. */
export function InlineError({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="m-0 text-sm font-medium text-destructive">
      {children}
    </p>
  )
}

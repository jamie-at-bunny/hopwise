import type { ComponentProps } from 'react'
import { cn } from 'cn'

/** Shared by Input, Textarea and NativeSelect. */
const control =
  'w-full min-w-0 rounded-md border border-input bg-background px-3.5 font-sans text-[15px] text-foreground placeholder:text-subtle ' +
  'transition-colors focus:border-ring focus:outline-2 focus:outline-offset-0 focus:outline-ring/25 ' +
  'disabled:cursor-not-allowed disabled:bg-muted aria-invalid:border-destructive'

type InputProps = Omit<ComponentProps<'input'>, 'size' | 'prefix'> & {
  /** md = 44px (dashboard), lg = 48px (auth forms). */
  inputSize?: 'md' | 'lg'
  /** Text shown inside the field before the value, e.g. "£". */
  prefix?: string
}

function Input({ className, inputSize = 'md', prefix, ...props }: InputProps) {
  const input = (
    <input
      data-slot="input"
      className={cn(control, inputSize === 'lg' ? 'min-h-12' : 'min-h-11', prefix && 'pl-8', className)}
      {...props}
    />
  )
  if (!prefix) return input

  return (
    <div className="relative">
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-y-0 left-3.5 flex items-center text-muted-foreground"
      >
        {prefix}
      </span>
      {input}
    </div>
  )
}

export { Input, control as inputControlClass }

import { ChevronDown } from 'lucide-react'
import type { ComponentProps } from 'react'
import { cn } from 'cn'
import { inputControlClass } from './input'

/** `className` goes on the wrapper, so width classes such as `max-w-sm` size the chevron with the field. */
function NativeSelect({ className, ...props }: ComponentProps<'select'>) {
  return (
    <div data-slot="native-select-wrapper" className={cn('relative w-full', className)}>
      <select
        data-slot="native-select"
        className={cn(inputControlClass, 'min-h-11 appearance-none pr-10')}
        {...props}
      />
      <ChevronDown
        aria-hidden="true"
        className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-muted-foreground"
      />
    </div>
  )
}

export { NativeSelect }

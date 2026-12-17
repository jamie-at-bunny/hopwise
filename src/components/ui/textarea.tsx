import type { ComponentProps } from 'react'
import { cn } from 'cn'
import { inputControlClass } from './input'

function Textarea({ className, rows = 4, ...props }: ComponentProps<'textarea'>) {
  return (
    <textarea
      data-slot="textarea"
      rows={rows}
      className={cn(inputControlClass, 'min-h-24 py-2.5 leading-relaxed', className)}
      {...props}
    />
  )
}

export { Textarea }

import type { ComponentProps } from 'react'
import { cn } from 'cn'

/** Scrolls sideways on small screens; below `minWidth` the table keeps its width. */
function Table({ className, minWidth = 560, style, ...props }: ComponentProps<'table'> & { minWidth?: number }) {
  return (
    <div data-slot="table-container" className="overflow-x-auto">
      <table
        data-slot="table"
        className={cn('w-full border-collapse text-sm', className)}
        style={{ minWidth, ...style }}
        {...props}
      />
    </div>
  )
}

function TableHeader({ className, ...props }: ComponentProps<'thead'>) {
  return <thead data-slot="table-header" className={cn('text-left text-muted-foreground', className)} {...props} />
}

function TableBody(props: ComponentProps<'tbody'>) {
  return <tbody data-slot="table-body" {...props} />
}

function TableRow({ className, ...props }: ComponentProps<'tr'>) {
  return (
    <tr data-slot="table-row" className={cn('[tbody_&]:border-t [tbody_&]:border-line-soft', className)} {...props} />
  )
}

function TableHead({ className, ...props }: ComponentProps<'th'>) {
  return (
    <th
      data-slot="table-head"
      scope="col"
      className={cn('px-3 py-3 font-medium first:pl-5 last:pr-5', className)}
      {...props}
    />
  )
}

function TableCell({ className, ...props }: ComponentProps<'td'>) {
  return <td data-slot="table-cell" className={cn('px-3 py-3.5 first:pl-5 last:pr-5', className)} {...props} />
}

export { Table, TableBody, TableCell, TableHead, TableHeader, TableRow }

import type { ComponentProps } from "react"
import { cn } from "cn"

function Table({ className, layout, ...props }: ComponentProps<"table"> & { layout?: "bleed" }) {
  return (
    <div
      data-slot="table-container"
      data-table-layout={layout}
      className="relative overflow-x-auto overscroll-x-contain"
    >
      <table data-slot="table" className={cn("w-full caption-bottom", className)} {...props} />
    </div>
  )
}

function TableHeader(props: ComponentProps<"thead">) {
  return <thead data-slot="table-header" {...props} />
}

function TableBody(props: ComponentProps<"tbody">) {
  return <tbody data-slot="table-body" {...props} />
}

function TableFooter(props: ComponentProps<"tfoot">) {
  return <tfoot data-slot="table-footer" {...props} />
}

function TableRow(props: ComponentProps<"tr">) {
  return <tr data-slot="table-row" {...props} />
}

function TableHead({ className, ...props }: ComponentProps<"th">) {
  return <th data-slot="table-head" className={cn("text-start align-middle whitespace-nowrap", className)} {...props} />
}

function TableCell({ className, ...props }: ComponentProps<"td">) {
  return <td data-slot="table-cell" className={cn("align-middle whitespace-nowrap", className)} {...props} />
}

function TableCaption({ className, ...props }: ComponentProps<"caption">) {
  return <caption data-slot="table-caption" className={cn("mt-4", className)} {...props} />
}

export { Table, TableHeader, TableBody, TableFooter, TableHead, TableRow, TableCell, TableCaption }

import { part } from "../lib/part.js"
import type { ComponentProps } from "react"
import { cn } from "cn"

function Table({ className, layout, ...props }: ComponentProps<"table"> & { layout?: "bleed" }) {
  return (
    <div
      data-slot="table-container"
      data-table-layout={layout}
      className="relative w-full overflow-x-auto overscroll-x-contain"
    >
      <table data-slot="table" className={cn("w-full caption-bottom", className)} {...props} />
    </div>
  )
}

const TableHeader = part("thead", "table-header", "[&.sticky]:bg-(--ui-panel)")
const TableBody = part("tbody", "table-body")
const TableRow = part("tr", "table-row")
const TableHead = part("th", "table-head", "text-start align-middle whitespace-nowrap")
const TableCell = part("td", "table-cell", "group/cell align-middle whitespace-nowrap")

export { Table, TableHeader, TableBody, TableHead, TableRow, TableCell }

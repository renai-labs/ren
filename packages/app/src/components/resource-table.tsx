import { Fragment, type ComponentProps, type ReactNode } from "react"
import type { UseInfiniteQueryResult } from "@tanstack/react-query"
import { TableCell, TableRow } from "@ren/ui/table"
import { Button } from "@ren/ui/button"
import { cn } from "cn"
import { useShown } from "../lib/use-shown.js"
import { RetryLoad } from "./empty-state.js"
import { LoadMore, NextPage } from "./load-more.js"
import { DataTable, SectionLoading, TableCard } from "./page.js"
import { RowCheck, RowSelection, type RowActions } from "./row-selection.js"

export const resourcePages = <Row,>(data: { pages: { total: number; items: Row[] }[] }) => ({
  total: data.pages.at(0)?.total,
  items: data.pages.flatMap((page) => page.items),
})

type Paged = { list: UseInfiniteQueryResult; resource: string; children: ReactNode }

export function PagedResource({ list, ...section }: Paged) {
  return (
    <>
      <SectionLoading {...section} loading={list.isPending} />
      {list.isLoadingError ? <RetryLoad resource={section.resource} query={list} /> : <NextPage list={list} />}
    </>
  )
}

type Cell<Row> = (row: Row) => ReactNode
export const textColumn = <Row,>(cell: (row: Row) => string, width = "w-36") => ({
  width,
  className: "truncate text-muted-foreground",
  title: cell,
  cell,
})

export const actionsColumn = <Row,>(cell: Cell<Row>, width = "w-15") => ({
  width,
  cell,
  onClick: (event: React.MouseEvent) => event.stopPropagation(),
})

export function RowName(props: { name: string; title?: string | undefined }) {
  return (
    <Button
      variant="link"
      className="block h-auto max-w-full truncate rounded-sm p-0 text-left font-normal text-foreground hover:no-underline focus-visible:underline"
      title={props.title}
    >
      {props.name}
    </Button>
  )
}

export function RowLabel(props: {
  children: ReactNode
  detail?: string | null | undefined
  code?: string | undefined
}) {
  const caption = props.code ?? props.detail
  return (
    <span className="flex min-w-0 flex-col">
      {typeof props.children === "string" ? <span className="truncate">{props.children}</span> : props.children}
      {caption ? (
        <span
          className={cn("truncate text-xs text-muted-foreground", props.code && "font-mono")}
          title={props.detail ?? undefined}
        >
          {caption}
        </span>
      ) : null}
    </span>
  )
}

type Column<Row> = {
  width?: string
  hidden?: boolean
  header?: ReactNode
  sort?: "ascending" | "descending"
  className?: string
  title?: (row: Row) => string | undefined
  onClick?: ComponentProps<typeof TableCell>["onClick"]
  cell: Cell<Row>
}

export function ResourceTable<Row extends { id: string }>(props: {
  rows: ReadonlyArray<Row>
  selection?: RowActions<Row>
  columns: Record<string, Column<Row> | Cell<Row> | false>
  tr?: (row: Row) => ComponentProps<typeof TableRow>
  onOpen?: ((row: Row) => void) | undefined
  after?: (row: Row, span: number) => ReactNode
  fixed?: boolean
  className?: string
  headerClassName?: string
  empty?: ReactNode
  stale?: boolean | undefined
  paged?: boolean | undefined
  children?: ReactNode
}) {
  const shown = useShown(props.paged ? props.rows : [])
  const rows = props.paged ? shown.items : props.rows
  const selection = props.selection
  const columns = Object.entries(props.columns).flatMap(([label, spec]) => {
    if (!spec) return []
    const column: Column<Row> = typeof spec === "function" ? { cell: spec } : spec
    const td = { className: column.className, onClick: column.onClick }
    return [{ ...column, label, className: column.width ?? "", td }]
  })
  const table = (
    <>
      <TableCard
        className={cn(props.className, props.stale !== undefined && "transition-opacity", props.stale && "opacity-60")}
      >
        <DataTable
          data-selectable={selection ? "" : undefined}
          className={props.fixed ? "table-fixed" : ""}
          headerClassName={props.headerClassName ?? ""}
          empty={props.empty}
          columns={columns}
        >
          {rows.map((row) => (
            <Fragment key={row.id}>
              <TableRow
                {...(props.onOpen && { className: "cursor-pointer", onClick: () => props.onOpen?.(row) })}
                {...props.tr?.(row)}
              >
                {columns.map((column, index) => (
                  <TableCell key={column.label} {...column.td} title={column.title?.(row)}>
                    {selection && !index ? <RowCheck id={row.id} name={selection.name(row)} /> : null}
                    {column.cell(row)}
                  </TableCell>
                ))}
              </TableRow>
              {props.after?.(row, columns.length)}
            </Fragment>
          ))}
        </DataTable>
        {props.children}
      </TableCard>
      {props.paged ? <LoadMore more={shown.more} onMore={shown.next} /> : null}
    </>
  )
  if (!selection) return table
  return (
    <RowSelection {...selection} rows={rows} id={(row) => row.id}>
      {table}
    </RowSelection>
  )
}

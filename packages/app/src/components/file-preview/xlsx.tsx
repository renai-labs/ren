import { Size } from "@ren/ui/size"
import { useRef, useState, type ReactNode } from "react"
import { Schema } from "effect"
import { Button } from "@ren/ui/button"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@ren/ui/table"
import { cn } from "cn"
import { maxSheetRows, type PreviewProps } from "./preview.js"
import { useDocumentWorker, useRead } from "./worker-call.js"
import { PageLoading, useMatch } from "./page-field.js"

const SheetTabs = Schema.Array(Schema.Struct({ index: Schema.Number, name: Schema.String }))
const Sheet = Schema.Struct({ rows: Schema.Array(Schema.Array(Schema.String)), truncated: Schema.Boolean })
const decodeTabs = Schema.decodeUnknownSync(SheetTabs)
const decodeSheet = Schema.decodeUnknownSync(Sheet)

const rowHeight = 28
const overscan = 12

const columnName = (index: number): string =>
  (index < 26 ? "" : columnName(Math.floor(index / 26) - 1)) + String.fromCharCode(65 + (index % 26))

const findCells = (rows: typeof Sheet.Type.rows, needle: string) =>
  needle
    ? rows.flatMap((row, r) => row.flatMap((cell, c) => (cell.toLowerCase().includes(needle) ? [`${r}:${c}`] : [])))
    : []

function SheetGrid(props: PreviewProps & { sheet: typeof Sheet.Type | undefined; children?: ReactNode }) {
  const [view, setView] = useState({ top: 0, height: 600 })
  const grid = useRef<HTMLDivElement>(null)
  const rows = props.sheet?.rows ?? []
  const width = rows.reduce((most, row) => Math.max(most, row.length), 0)
  const columns = Array.from({ length: width }, (_, index) => columnName(index))
  const zoom = props.zoom === "fit" ? 1 : props.zoom
  const rowPx = rowHeight * zoom
  const hits = findCells(rows, props.query)
  const hitSet = new Set(hits)
  const current = useMatch(props, hits, (key) => {
    grid.current?.scrollTo({ top: Math.max(0, Number(key.split(":")[0]) * rowPx - view.height / 2) })
    setTimeout(
      () => grid.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: "nearest", inline: "center" }),
      50,
    )
  })
  Size.useMeasure(grid, (node) => setView((previous) => ({ ...previous, height: node.clientHeight })), props.sheet)
  const first = Math.max(0, Math.floor(view.top / rowPx) - overscan)
  const last = Math.min(rows.length, Math.ceil((view.top + view.height) / rowPx) + overscan)
  const spacer = (count: number) =>
    count > 0 ? (
      <TableRow aria-hidden className="border-0">
        <TableCell
          colSpan={width + 1}
          className="p-0"
          // oxlint-disable-next-line react/forbid-component-props -- the spacer stands for the rows outside the window
          style={{ height: count * rowHeight }}
        />
      </TableRow>
    ) : null
  const table = (
    <Table className="w-max text-xs">
      <TableHeader className="sticky top-0 z-10 bg-muted">
        <TableRow>
          <TableHead className="sticky left-0 z-20 h-7 w-12 border-r bg-muted" />
          {columns.map((name) => (
            <TableHead key={name} className="h-7 border-r px-2 py-0 font-medium text-muted-foreground">
              {name}
            </TableHead>
          ))}
        </TableRow>
      </TableHeader>
      <TableBody>
        {spacer(first)}
        {rows.slice(first, last).map((row, offset) => {
          const r = first + offset
          return (
            <TableRow key={r} className="h-7">
              <TableHead className="sticky left-0 z-10 h-7 border-r bg-muted px-2 py-0 text-right font-medium text-muted-foreground tabular-nums">
                {r + 1}
              </TableHead>
              {columns.map((name, c) => (
                <TableCell
                  key={name}
                  data-active={current === `${r}:${c}`}
                  className={cn(
                    "h-7 max-w-80 truncate border-r px-2 py-0",
                    hitSet.has(`${r}:${c}`) && "bg-yellow-300/70 dark:bg-yellow-500/40",
                    current === `${r}:${c}` && "bg-orange-400/80",
                  )}
                >
                  {row[c]}
                </TableCell>
              ))}
            </TableRow>
          )
        })}
        {spacer(rows.length - last)}
      </TableBody>
    </Table>
  )
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div
        ref={grid}
        className="min-h-0 flex-1 overflow-auto overscroll-contain bg-background"
        onScroll={(event) => setView({ top: event.currentTarget.scrollTop, height: event.currentTarget.clientHeight })}
      >
        {props.sheet ? (
          <div
            className="w-max [&_[data-slot=table-container]]:overflow-visible"
            // oxlint-disable-next-line react/forbid-dom-props -- the zoom level is a number the user picks
            style={{ zoom }}
          >
            {table}
          </div>
        ) : (
          <PageLoading className="m-6 h-2/3" />
        )}
        {props.sheet?.truncated ? (
          <p className="sticky left-0 p-3 text-xs text-muted-foreground">
            Showing the first 10,000 rows of this sheet.
          </p>
        ) : null}
      </div>
      {props.children}
    </div>
  )
}

export function XlsxView(props: PreviewProps) {
  const client = useDocumentWorker(
    props,
    () => new Worker(new URL("./xlsx.worker.ts", import.meta.url), { type: "module" }),
    decodeTabs,
  )
  const [selection, setSelection] = useState<(typeof SheetTabs.Type)[number]>()
  const tab = selection && client?.data.includes(selection) ? selection : client?.data[0]
  const loaded = useRead(
    [tab],
    async (item, signal) => {
      const data = await client?.call({ type: "sheet", index: item.index })
      signal.throwIfAborted()
      return { tab: item, sheet: decodeSheet(data) }
    },
    props,
  )
  return (
    <SheetGrid {...props} sheet={loaded?.tab === tab ? loaded?.sheet : undefined}>
      <div role="tablist" className="flex gap-1 overflow-x-auto overscroll-contain border-t px-2 py-1.5">
        {client?.data.map((item) => (
          <Button
            key={item.index}
            variant="ghost"
            size="sm"
            role="tab"
            aria-selected={tab === item}
            onClick={() => setSelection(item)}
            className={cn("text-muted-foreground", tab === item && "bg-muted font-medium text-foreground")}
          >
            {item.name}
          </Button>
        ))}
      </div>
    </SheetGrid>
  )
}

const delimiters = [",", "\t", ";"]

const occurrences = (line: string, delimiter: string) => line.split(delimiter).length - 1

const unquote = (cell: string) => (cell.startsWith('"') ? cell.slice(1, -1).replaceAll('""', '"') : cell)

export function parseCsv(text: string): typeof Sheet.Type {
  const body = text.replace(/^\uFEFF/u, "")
  const firstLine = body.split(/\r?\n/u, 1).at(0) ?? ""
  const delimiter = delimiters.reduce((best, each) =>
    occurrences(firstLine, each) > occurrences(firstLine, best) ? each : best,
  )
  const escaped = delimiter === "\t" ? "\\t" : delimiter
  const pattern = new RegExp(`("(?:[^"]|"")*"|[^"${escaped}\\r\\n]*)(${escaped}|\\r?\\n|$)`, "gu")
  const rows: string[][] = [[]]
  for (const match of body.matchAll(pattern)) {
    rows.at(-1)?.push(unquote(match[1] ?? ""))
    if (match[2] === "" || rows.length > maxSheetRows) break
    if (match[2] !== delimiter) rows.push([])
  }
  const filled = rows.filter((row, index) => index < rows.length - 1 || row.some(Boolean))
  return { rows: filled.slice(0, maxSheetRows), truncated: filled.length > maxSheetRows }
}

export function CsvView(props: PreviewProps) {
  return <SheetGrid {...props} sheet={parseCsv(new TextDecoder().decode(props.bytes))} />
}

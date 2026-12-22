import { initWasm, openWorkbook, type WorkbookHandle } from "@betteroffice/xlsx"
import { maxSheetRows } from "./preview.js"
import { DocumentWorker } from "./document-worker.js"

const maxColumns = 200

const bounds = (range: string | null | undefined) => {
  const last = range?.match(/(?:^|:)([A-Z]+)(\d+)$/u)
  if (!last?.[1] || !last[2]) return
  const columns = last[1].split("").reduce((total, letter) => total * 26 + letter.charCodeAt(0) - 64, 0)
  const rows = Number(last[2])
  const end = { row: Math.min(rows, maxSheetRows) - 1, col: Math.min(columns, maxColumns) - 1 }
  return { end, truncated: rows > maxSheetRows }
}

const visibleTabs = (workbook: WorkbookHandle) => {
  const names = workbook.sheetInfo().sheetNames
  const result = workbook.exportStructured({
    includeHiddenSheets: true,
    includeDefinedNames: false,
    scope: names.map((_, sheet) => ({ sheet, range: "A1" })),
  })
  const hidden = new Set(
    (result.ok ? result.content.sheets : [])
      .filter((sheet) => sheet.visibility === "hidden" || sheet.visibility === "veryHidden")
      .flatMap((sheet) => (sheet.anchor.kind === "sheet" ? [sheet.anchor.sheet.index] : [])),
  )
  return names.flatMap((name, index) => (hidden.has(index) ? [] : [{ index, name }]))
}

const sheet = (workbook: WorkbookHandle, index: number) => {
  const info = workbook.sheetInfo()
  const sheetId = info.sheetIds[index]
  if (sheetId === undefined) throw new Error(`Sheet ${index} does not exist`)
  if (info.activeSheet !== index) workbook.setActiveSheet(index)
  const exported = workbook.exportStructured({
    scope: [{ sheet: index, range: "A1:XFD1048576" }],
    maxCells: 1,
    includeDefinedNames: false,
  })
  const size = bounds(exported.ok ? exported.content.sheets[0]?.usedRange : undefined)
  if (!size) return { rows: [], truncated: false }
  const range = { kind: "rowCol", start: { row: 0, col: 0 }, end: size.end } as const
  const read = workbook.readCells({ ranges: [{ sheetId, range }] })
  if (!read.ok) throw new Error("The sheet could not be read")
  return {
    rows: (read.ranges[0]?.cells ?? []).map((row) => row.map((cell) => cell.displayText)),
    truncated: size.truncated,
  }
}

DocumentWorker.serve<DocumentWorker.Sheet>(async (bytes) => {
  await initWasm()
  const workbook = openWorkbook(bytes)
  return { value: visibleTabs(workbook), read: (request) => sheet(workbook, request.index) }
})

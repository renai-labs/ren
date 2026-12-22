import { DocumentKind } from "@ren/util/document-kind"

export type PreviewProps = {
  bytes: ArrayBuffer
  zoom: number | "fit"
  query: string
  active: number
  onCount: (count: number) => void
  onError: () => void
}

export type Kind = DocumentKind.Kind | "csv"

const tables = new Set(["text/csv", "text/tab-separated-values"])

export const kindOf = (file: { readonly name: string; readonly mime: string }): Kind | undefined =>
  DocumentKind.of(file) ?? (tables.has(file.mime) || /\.(csv|tsv)$/i.test(file.name) ? "csv" : undefined)

const maxFitWidth = 880
export const pageScale = (zoom: PreviewProps["zoom"], width: number, room: number) =>
  zoom === "fit" ? Math.max(0.1, Math.min(room, maxFitWidth) / width) : zoom

type Dimensions = { width: number; height: number }
export const pageSize = (size: Dimensions, scale: number, width = Math.floor(size.width * scale)) => ({
  width,
  height: Math.floor(size.height * scale),
})

export const maxPreviewBytes = 50 * 1024 * 1024
export const maxSheetRows = 10_000

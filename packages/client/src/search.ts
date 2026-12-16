export * as Search from "./search.js"

export const words = (text: string | undefined) => text?.toLowerCase().split(/\s+/u).filter(Boolean) ?? []

export const matches = (text: string, ...fields: ReadonlyArray<string | null | undefined>) => {
  const lower = fields.map((field) => field?.toLowerCase() ?? "")
  return words(text).every((word) => lower.some((field) => field.includes(word)))
}

export * as FileTabs from "./file-tabs.js"

export interface Tab {
  readonly path: string
  readonly preview: boolean
  readonly line?: number | undefined
}

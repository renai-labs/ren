import type { BaseDiffOptions, ThemeTypes } from "@pierre/diffs"
import { MultiFileDiff, PatchDiff } from "@pierre/diffs/react"
import { viewOptions, Viewport } from "./file-view.js"
import { highlighterOptions } from "./worker-pool.js"

export type Source =
  | { readonly kind: "contents"; readonly before: string; readonly after: string; readonly cacheKey: string }
  | { readonly kind: "patch"; readonly patch: string }

export type FileDiffStyle = NonNullable<BaseDiffOptions["diffStyle"]>

const css = `
* { --diffs-bg: var(--background) !important; }
[data-diff] {
  --diffs-bg-addition-emphasis-override: var(--diff-addition-word);
  --diffs-bg-deletion-emphasis-override: var(--diff-deletion-word);
  --diffs-font-family: var(--font-mono);
}
`

export interface DiffSettings {
  theme: ThemeTypes
  diffStyle: FileDiffStyle
}

export const diffOptions = (props: DiffSettings & { wrap?: boolean; source?: Source }, unsafeCSS = css) =>
  ({
    ...viewOptions(props, unsafeCSS),
    ...highlighterOptions,
    disableFileHeader: props.source !== undefined,
    diffStyle: props.diffStyle,
    diffIndicators: "bars",
    hunkSeparators: props.source?.kind === "patch" ? "simple" : "line-info-basic",
    expansionLineCount: 20,
  }) satisfies BaseDiffOptions

export const contents = (name: string, source: Extract<Source, { kind: "contents" }>, key = source.cacheKey) => {
  const oldFile = { name, contents: source.before, cacheKey: `${key}:before` }
  const newFile = { name, contents: source.after, cacheKey: `${key}:after` }
  if (!source.before) return { oldFile: null, newFile }
  return source.after ? { oldFile, newFile } : { oldFile, newFile: null }
}

export function PierreDiff(props: DiffSettings & { path: string; source: Source; windowed: boolean }) {
  const source = props.source
  const shared = { className: "bg-transparent!", options: diffOptions(props) }
  const diff =
    source.kind === "patch" ? (
      <PatchDiff {...shared} patch={source.patch} />
    ) : (
      <MultiFileDiff {...shared} {...contents(props.path, source)} />
    )
  return (
    <Viewport windowed={props.windowed} className="max-h-120 overflow-auto overscroll-contain">
      {diff}
    </Viewport>
  )
}

import { useEffect, useRef, useState, type ReactNode } from "react"
import { DEFAULT_VIRTUAL_FILE_METRICS, DIFFS_TAG_NAME, type ThemeTypes } from "@pierre/diffs"
import { File, useStableCallback } from "@pierre/diffs/react"
import { IconSearch, IconTextWrap } from "@tabler/icons-react"
import { IconButton } from "#components/button"
import { FileHeader, FileToggle } from "#components/file-tree"
import { FindBar, occurrences, useFindResults } from "#components/find-bar"
import { viewOptions, Viewport } from "../lib/file-view.js"

const virtualizeAbove = 200
const flashMs = 1500
const seekFrames = 30

const viewCSS = `
  * { --diffs-bg: transparent !important; }
  ::highlight(ren-find-hit) { background-color: var(--find-hit); }
  ::highlight(ren-find-active) { background-color: var(--find-active); color: var(--background); }
`

const shadowOf = (host: HTMLElement | null) => host?.querySelector(DIFFS_TAG_NAME)?.shadowRoot

const reveal = (host: HTMLElement | null, line: number | undefined, expire?: () => void) => {
  if (line === undefined) return
  const loop = { frame: 0, tries: 0 }
  const seek = () => {
    const target = shadowOf(host)?.querySelector(`[data-line="${line}"]`)
    const scroller = host?.firstElementChild
    if (target) {
      const offsets = [scroller, target.closest("code")].flatMap((node) =>
        node ? [{ node, left: node.scrollLeft }] : [],
      )
      target.scrollIntoView({ block: "center" })
      for (const entry of offsets) entry.node.scrollLeft = entry.left
      return
    }
    if (scroller && loop.tries === 0)
      scroller.scrollTop = Math.max(0, (line - 1) * DEFAULT_VIRTUAL_FILE_METRICS.lineHeight - scroller.clientHeight / 2)
    if (loop.tries++ < seekFrames) loop.frame = requestAnimationFrame(seek)
  }
  loop.frame = requestAnimationFrame(seek)
  const timer = expire && setTimeout(expire, flashMs)
  return () => {
    cancelAnimationFrame(loop.frame)
    clearTimeout(timer)
  }
}

export function FileView(props: {
  path: string
  contents: string
  theme: ThemeTypes
  wrap: boolean
  onWrapChange: (wrap: boolean) => void
  line?: number | undefined
  breadcrumb: ReactNode
  meta: ReactNode
  actions: ReactNode
}) {
  const host = useRef<HTMLDivElement>(null)
  const [expired, setExpired] = useState<string>()
  const key = `${props.path}:${props.line}`
  const flash = expired === key ? undefined : props.line
  useEffect(() => reveal(host.current, props.line, () => setExpired(key)), [key, props.line])
  const lines = props.contents.split("\n")
  const { search, match, open, onKeyDown } = useFindResults((query) =>
    lines.flatMap((text, index) =>
      Array.from({ length: occurrences(text, query) }, (_, occurrence) => ({ line: index + 1, occurrence })),
    ),
  )
  const line = match?.line
  useEffect(() => reveal(host.current, line), [line, match?.occurrence])
  const keys = useStableCallback(onKeyDown)
  const view = useStableCallback((element: HTMLElement | null) => {
    if (!element) return
    element.addEventListener("keydown", keys)
    return () => element.removeEventListener("keydown", keys)
  })
  return (
    <section ref={view} aria-label="File viewer" data-slot="file-view" className="flex min-h-0 flex-1 flex-col">
      <FileHeader {...props}>
        <FileToggle icon={IconTextWrap} label="Wrap lines" pressed={props.wrap} onChange={props.onWrapChange} />
        <IconButton icon={IconSearch} aria-label="Find in file" className="text-muted-foreground" onClick={open} />
      </FileHeader>
      {search ? (
        <div className="flex shrink-0 justify-end border-b px-3 py-1.5">
          <FindBar
            label="Find in file"
            scope={() => shadowOf(host.current)}
            {...search}
            match={match && { row: String(match.line), occurrence: match.occurrence }}
          />
        </div>
      ) : null}
      <div ref={host} tabIndex={-1} className="flex min-h-0 flex-1 flex-col">
        <Viewport
          windowed={lines.length > virtualizeAbove}
          className="min-h-0 flex-1 scroll-fade-y overflow-auto overscroll-contain"
        >
          <File
            file={{ name: props.path, contents: props.contents }}
            selectedLines={flash === undefined ? null : { start: flash, end: flash }}
            options={viewOptions(props, viewCSS)}
            className="bg-transparent!"
          />
        </Viewport>
      </div>
    </section>
  )
}

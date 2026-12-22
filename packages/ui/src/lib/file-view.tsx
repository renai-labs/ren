import type { ReactNode } from "react"
import type { BaseCodeOptions, ThemeTypes } from "@pierre/diffs"
import { Virtualizer, WorkerPoolContext } from "@pierre/diffs/react"
import { preferredHighlighter, theme, workerPool } from "./worker-pool.js"

export const viewOptions = (props: { theme: ThemeTypes; wrap?: boolean }, unsafeCSS: string) =>
  ({
    theme,
    preferredHighlighter,
    themeType: props.theme,
    overflow: props.wrap === false ? "scroll" : "wrap",
    disableFileHeader: true,
    unsafeCSS,
  }) satisfies BaseCodeOptions

export function Viewport(props: { children: ReactNode; windowed?: boolean; className?: string | undefined }) {
  const Scroller = props.windowed ? Virtualizer : "div"
  return (
    <WorkerPoolContext value={workerPool()}>
      {props.className ? <Scroller className={props.className}>{props.children}</Scroller> : props.children}
    </WorkerPoolContext>
  )
}

import { IconUpload } from "@tabler/icons-react"
import { FileDrop } from "../platform/file-drop.js"

export function DropOverlay(props: { title: string; detail: string; onFiles: (files: ReadonlyArray<File>) => void }) {
  const dragging = FileDrop.use(props.onFiles)
  if (!dragging) return null
  return (
    <div
      data-slot="drop-overlay"
      className="pointer-events-none fixed inset-2 z-50 flex animate-in items-center justify-center rounded-2xl border-2 border-dashed border-ring/60 bg-background/80 backdrop-blur-sm duration-150 ease-out fade-in-0 motion-reduce:animate-none"
    >
      <div className="flex max-w-full flex-col items-center gap-2 px-6 text-center text-sm text-muted-foreground">
        <IconUpload className="size-6 text-foreground" />
        <span className="text-foreground wrap-anywhere">{props.title}</span>
        <span className="text-xs wrap-anywhere">{props.detail}</span>
      </div>
    </div>
  )
}

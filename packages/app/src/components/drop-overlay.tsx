import { IconUpload, type Icon } from "@tabler/icons-react"
import { useRef, type ReactNode } from "react"
import { Empty, EmptyContent, EmptyDescription } from "@ren/ui/empty"
import { Input } from "@ren/ui/input"
import { Spinner } from "@ren/ui/spinner"
import { Button } from "@ren/ui/button"
import { FileDrop } from "../platform/file-drop.js"

export function DropZone(props: {
  busy: boolean
  label: string
  hint: string
  active: string
  accept?: string
  icon?: Icon
  onEntries: Parameters<typeof FileDrop.useEntries>[0]
  errors?: ReactNode
  children?: ReactNode
}) {
  const picker = useRef<HTMLInputElement>(null)
  const dragging = FileDrop.useEntries(props.onEntries)
  const input = FileDrop.input((files) => {
    if (files.length) props.onEntries(Promise.resolve(FileDrop.fromInput(files)))
  })
  const attributes = props.accept ? { accept: props.accept, multiple: false } : { webkitdirectory: "" }
  const choose = () => picker.current?.click()
  return (
    <Empty
      data-part="dropzone"
      data-dragging={dragging || undefined}
      className="transition-colors duration-150 ease-out"
    >
      {props.errors}
      <EmptyDescription className="flex items-center gap-2">
        {props.busy ? <Spinner /> : null}
        {dragging ? props.active : props.hint}
      </EmptyDescription>
      <EmptyContent className="flex-row justify-center">
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={choose}
          disabled={props.busy && Boolean(props.accept)}
        >
          {props.icon ? <props.icon data-icon="inline-start" /> : null}
          {props.label}
        </Button>
        {props.children}
        <Input ref={picker} {...input} {...attributes} />
      </EmptyContent>
    </Empty>
  )
}

export function DropOverlay(props: { title: string; detail: string; onFiles: (files: ReadonlyArray<File>) => void }) {
  const dragging = FileDrop.use(props.onFiles)
  if (!dragging) return null
  return (
    <div
      data-slot="drop-overlay"
      className="pointer-events-none fixed inset-(--ui-gutter) z-50 flex animate-in items-center justify-center rounded-(--ui-r-panel) border border-dashed border-ring bg-(--ui-page)/80 backdrop-blur-sm duration-150 ease-out fade-in-0 motion-reduce:animate-none"
    >
      <div className="flex max-w-full flex-col items-center gap-(--ui-space-sm) px-6 text-center text-sm text-muted-foreground">
        <IconUpload className="mb-(--ui-space-sm) box-content size-(--ui-icon-lg) ui-round bg-(--ui-chip) p-[calc(var(--ui-icon-lg)/2)] ui-ink-primary ui-control-edge" />
        <span className="font-medium wrap-anywhere text-foreground">{props.title}</span>
        <span className="text-xs wrap-anywhere">{props.detail}</span>
      </div>
    </div>
  )
}

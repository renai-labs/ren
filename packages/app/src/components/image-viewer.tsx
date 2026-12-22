import { useEffect, useRef, useState, type KeyboardEvent } from "react"
import { Button, IconButton } from "@ren/ui/button"
import { DialogClose, DialogContent, DialogTitle, OpenDialog } from "@ren/ui/dialog"
import { toast } from "@ren/ui/sonner"
import { IconCopy, IconDownload, IconX } from "@tabler/icons-react"
import { directions } from "./file-preview/page-field.js"
import { cn } from "cn"
import { Platform } from "../platform/platform.js"

export interface Item {
  readonly key: string
  readonly src: string
  readonly name: string
  readonly download?: (() => void) | undefined
}

const iconButton = "text-white hover:bg-white/15 hover:text-white"

function imageActions(item: Item, platform: Platform.Info) {
  const { copyImage, saveFile } = platform
  const copy = copyImage
    ? () =>
        void copyImage(item.src).then(
          () => toast.success("Image copied"),
          () => toast.error("Couldn't copy the image"),
        )
    : undefined
  const extension = /^data:image\/([a-z0-9]+)/u.exec(item.src)?.[1]
  const name = extension && !/\.\w+$/u.test(item.name) ? `${item.name}.${extension}` : item.name
  const save = saveFile && /^(?:data|blob):/u.test(item.src) ? () => saveFile(item.src, name) : undefined
  return [
    { label: "Copy", icon: IconCopy, key: "mod+c", run: copy },
    { label: "Save", icon: IconDownload, key: "mod+s", run: item.download ?? save },
  ]
}

function Picture(props: { item: Item }) {
  const [actualSize, setActualSize] = useState(false)
  return (
    <div className="absolute inset-x-0 top-14 bottom-4 flex overflow-auto overscroll-contain">
      {/* oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions, jsx-a11y/click-events-have-key-events -- a click toggles the size; the image is not a control */}
      <img
        src={props.item.src}
        alt={props.item.name}
        onClick={() => setActualSize(!actualSize)}
        className={cn(
          "m-auto shrink-0 rounded-md",
          actualSize ? "max-w-none cursor-zoom-out" : "max-h-full max-w-full cursor-zoom-in object-contain",
        )}
      />
    </div>
  )
}

export function ImageViewer(props: {
  items: ReadonlyArray<Item>
  current: string
  onCurrent: (key: string) => void
  onClose: () => void
}) {
  const platform = Platform.usePlatform()
  const root = useRef<HTMLDivElement>(null)
  const position = props.items.findIndex((item) => item.key === props.current)
  const item = props.items[position]
  useEffect(() => {
    root.current?.focus({ preventScroll: true })
  }, [item?.key])
  if (!item) return null
  const count = props.items.length
  const arrows = directions({
    label: "image",
    current: position + 1,
    total: count,
    onGoto(number) {
      const target = props.items[number - 1]
      if (target) props.onCurrent(target.key)
    },
  })
  const commands = imageActions(item, platform)
  const shortcuts = [...arrows, ...commands]
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const key = event.metaKey || event.ctrlKey ? `mod+${event.key}` : event.key
    const run = event.altKey ? undefined : shortcuts.find((item) => item.key === key)?.run
    if (!run || (key === "mod+c" && window.getSelection()?.toString())) return
    event.preventDefault()
    run()
  }
  return (
    <OpenDialog onClose={props.onClose}>
      <DialogContent
        showCloseButton={false}
        layout="fill"
        flush
        className="top-0 left-0 block h-dvh w-full max-w-none translate-0 gap-0 rounded-none bg-black/85 p-0 text-white shadow-none backdrop-blur-xl duration-150 sm:max-w-none data-open:zoom-in-100 data-closed:zoom-out-100"
      >
        {/* oxlint-disable-next-line jsx-a11y/no-static-element-interactions, ren/require-companion-class -- Base UI's popup stops key events before they reach the document, so the viewer listens on a focused wrapper; focus only returns here after an image change */}
        <div ref={root} tabIndex={-1} className="absolute inset-0 outline-none" onKeyDown={onKeyDown}>
          <Picture key={item.key} item={item} />
          {count > 1 &&
            arrows.map((action, index) => (
              <IconButton
                key={action.key}
                {...action.button}
                size="icon"
                className={cn(iconButton, "absolute top-1/2 -translate-y-1/2", index ? "right-3" : "left-3")}
              />
            ))}
          <div className="absolute inset-x-0 top-0 flex h-14 items-center gap-2 px-4">
            <DialogTitle className="min-w-0 flex-1 truncate text-sm font-normal text-white">
              {item.name}
              {count > 1 ? (
                <span className="text-white/60 tabular-nums">{` · ${position + 1} of ${count}`}</span>
              ) : null}
            </DialogTitle>
            {commands.map((action) =>
              action.run ? (
                <Button key={action.key} variant="ghost" size="sm" className={iconButton} onClick={action.run}>
                  <action.icon /> {action.label}
                </Button>
              ) : null,
            )}
            <DialogClose render={<IconButton icon={IconX} className={iconButton} aria-label="Close" />} />
          </div>
        </div>
      </DialogContent>
    </OpenDialog>
  )
}

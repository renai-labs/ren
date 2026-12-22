import { createContext, use, useId, useState, type ComponentProps, type ReactNode } from "react"
import { ImageViewer, type Item } from "./image-viewer.js"
import { MediaUnavailable } from "./media-unavailable.js"
import { blockImage, inlineImage } from "./markdown-image.js"

interface Entry extends Item {
  readonly element: HTMLElement
}

const ImageSetContext = createContext<{
  readonly register: (entry: Entry) => () => void
  readonly open: (key: string) => void
} | null>(null)

export function ImageSet(props: { children: ReactNode }) {
  const [viewer, setViewer] = useState<{ current: string; items: Entry[] }>()
  // oxlint-disable-next-line react/hook-use-state -- The registry must keep its identity for the lifetime of the mounted triggers.
  const [group] = useState(() => {
    const entries = new Set<Entry>()
    let current: string | undefined
    const open = (key?: string) => {
      current = key
      if (key === undefined) return setViewer(undefined)
      const items = [...entries].toSorted((left, right) =>
        left.element.compareDocumentPosition(right.element) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1,
      )
      setViewer({ current: key, items })
    }
    const register = (entry: Entry) => {
      entries.add(entry)
      if (current !== undefined) open(current)
      return () => {
        entries.delete(entry)
        if (current !== undefined) open(current)
      }
    }
    return { register, open }
  })
  return (
    <ImageSetContext value={group}>
      {props.children}
      {viewer ? <ImageViewer {...viewer} onCurrent={group.open} onClose={() => group.open()} /> : null}
    </ImageSetContext>
  )
}

interface TriggerProps extends Omit<Item, "key"> {
  readonly children?: ReactNode
  readonly className?: string | undefined
  readonly image?: Pick<ComponentProps<"img">, "className" | "onError">
}

export function ImageTrigger(props: TriggerProps) {
  const set = use(ImageSetContext)
  const key = useId()
  const { name, src, download } = props
  if (!set)
    return (
      <ImageSet>
        <ImageTrigger {...props} />
      </ImageSet>
    )
  return (
    // oxlint-disable-next-line react/forbid-elements -- the thumbnail is the button; Button would restyle it
    <button
      ref={(element) => (element ? set.register({ key, name, src, download, element }) : undefined)}
      type="button"
      data-slot="image-trigger"
      aria-label={`Open ${name || "image"}`}
      className={props.className ?? "block w-fit max-w-full cursor-zoom-in rounded-md"}
      onClick={() => set.open(key)}
    >
      {props.children === undefined ? <img src={src} alt={name} {...props.image} /> : props.children}
    </button>
  )
}

export function ImageThumbnail(props: { src: string; name: string; className?: string; inline?: boolean }) {
  const [failed, setFailed] = useState<string>()
  if (failed === props.src)
    return props.inline ? (
      <span className="text-muted-foreground">{props.name}</span>
    ) : (
      <MediaUnavailable reason="Couldn't load" onRetry={() => setFailed(undefined)} />
    )
  const image = {
    onError: () => setFailed(props.src),
    className: props.className ?? (props.inline ? inlineImage : blockImage),
  }
  if (props.inline) return <img src={props.src} alt={props.name} {...image} />
  return <ImageTrigger src={props.src} name={props.name} image={image} />
}

import { Fragment, useEffect, useRef, type ReactNode, type RefObject } from "react"
import { cn } from "cn"
import { MentionLogo } from "#components/app-mention"
import { FileIcon } from "#components/file-icon"
import { Size } from "#components/size"

const copied = ["padding", "fontFamily", "fontSize", "fontWeight", "lineHeight", "letterSpacing", "tabSize"] as const

export interface MentionMark {
  readonly start: number
  readonly end: number
  readonly label: string
  readonly icon: string | null
  readonly color: string
  readonly file: boolean
  readonly link?: boolean
  readonly glyph?: ReactNode
}

const position = "absolute top-1/2 left-0 -translate-y-1/2"

function markIcon(mark: MentionMark) {
  if (mark.glyph)
    return (
      <span className={cn(position, "flex size-[1em] items-center justify-center [&_svg]:size-[0.95em]")}>
        {mark.glyph}
      </span>
    )
  if (mark.file) return <FileIcon name={mark.label} className={cn(position, "size-[1em]")} />
  return <MentionLogo name={mark.label} icon={mark.icon} className={position} />
}

export function MentionOverlay(props: {
  textarea: RefObject<HTMLTextAreaElement | null>
  text: string
  marks: ReadonlyArray<MentionMark>
}) {
  const frame = useRef<HTMLDivElement>(null)
  const content = useRef<HTMLDivElement>(null)
  const textarea = props.textarea
  const active = props.marks.length > 0
  useEffect(() => {
    const node = textarea.current
    const overlay = frame.current
    const text = content.current
    if (!node || !overlay || !text || !active) return
    const scroll = () => {
      text.style.transform = `translateY(${-node.scrollTop}px)`
    }
    const measure = () => {
      const computed = getComputedStyle(node)
      const styles = Object.fromEntries(copied.map((key) => [key, computed[key]]))
      Object.assign(overlay.style, {
        top: `${node.offsetTop}px`,
        left: `${node.offsetLeft}px`,
        width: `${node.clientWidth}px`,
        height: `${node.clientHeight}px`,
      })
      Object.assign(text.style, styles)
      scroll()
    }
    return Size.track(node, measure, { scroll })
  }, [textarea, active])
  if (!active) return null
  const label = (mark: MentionMark) => {
    const text = props.text.slice(mark.start, mark.end)
    if (mark.link) return text
    return (
      <>
        <span className="relative">
          <span className="invisible">{text.slice(0, text.length - mark.label.length)}</span>
          {markIcon(mark)}
        </span>
        <span data-slot="mention-overlay-label">{mark.label}</span>
      </>
    )
  }
  return (
    <div
      aria-hidden
      data-slot="mention-overlay"
      className="pointer-events-none absolute size-0 overflow-hidden"
      ref={frame}
    >
      <div ref={content} dir="auto" className="wrap-break-word whitespace-pre-wrap text-foreground">
        {props.marks.map((mark, index, marks) => (
          <Fragment key={mark.start}>
            {props.text.slice(marks[index - 1]?.end ?? 0, mark.start)}
            <span style={{ color: mark.color }}>{label(mark)}</span>
          </Fragment>
        ))}
        {`${props.text.slice(props.marks.at(-1)?.end)}\u200b`}
      </div>
    </div>
  )
}

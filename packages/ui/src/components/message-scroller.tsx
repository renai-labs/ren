import { part } from "../lib/part.js"
import * as React from "react"
import { MessageScroller as MessageScrollerPrimitive, useMessageScroller } from "@shadcn/react/message-scroller"
import { cn } from "cn"

import { Button } from "#components/button"
import { Size } from "#components/size"
import { IconArrowDown } from "@tabler/icons-react"

export const MessageScrollerProvider = MessageScrollerPrimitive.Provider

export const MessageScroller = part(
  MessageScrollerPrimitive.Root,
  "message-scroller",
  "group/message-scroller relative flex size-full min-h-0 flex-col overflow-hidden",
)

const gap = (viewport: HTMLElement) => viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight

export const scroller = {
  gap,
  atBottom: (viewport: HTMLElement) => gap(viewport) <= 8,
  content: (viewport: HTMLElement) => viewport.querySelector<HTMLElement>("[data-slot=message-scroller-content]"),
  spacer: (content: HTMLElement) => content.querySelector<HTMLElement>("[data-message-scroller-spacer]"),
}

export function MessageScrollerViewport({
  className,
  ref,
  pinEnd = true,
  ...props
}: React.ComponentProps<typeof MessageScrollerPrimitive.Viewport> & { pinEnd?: boolean }) {
  const viewport = React.useRef<HTMLDivElement>(null)
  React.useLayoutEffect(() => {
    const element = viewport.current
    if (!pinEnd || !element || typeof ResizeObserver === "undefined") return
    const content = scroller.content(element)
    if (!content) return
    const spacer = scroller.spacer(content)
    let atEnd = true
    const onScroll = () => {
      if (!element.hasAttribute("data-autoscrolling")) atEnd = scroller.atBottom(element)
    }
    const pin = () => {
      if (atEnd && !spacer?.offsetHeight && gap(element) > 0.5) element.scrollTop = element.scrollHeight
    }
    return Size.track(element, pin, { content, scroll: onScroll, defer: true })
  }, [pinEnd])
  return (
    <MessageScrollerPrimitive.Viewport
      ref={(element: HTMLDivElement | null) => {
        viewport.current = element
        if (typeof ref === "function") ref(element)
        else if (ref) ref.current = element
      }}
      data-slot="message-scroller-viewport"
      className={cn(
        "size-full min-h-0 min-w-0 scroll-fade-y scrollbar-thin scrollbar-gutter-stable overflow-y-auto overscroll-contain contain-content data-autoscrolling:scrollbar-thumb-transparent data-autoscrolling:scrollbar-track-transparent data-pending-scroll:invisible",
        className,
      )}
      {...props}
    />
  )
}

export const MessageScrollerContent = part(
  MessageScrollerPrimitive.Content,
  "message-scroller-content",
  "flex h-max min-h-full flex-col gap-6",
)

export const MessageScrollerItem = part(
  MessageScrollerPrimitive.Item,
  "message-scroller-item",
  "min-w-0 shrink-0 [contain-intrinsic-size:auto_10rem] [content-visibility:auto]",
)

export function MessageScrollerButton({
  className,
  children,
  size = "icon",
  ...props
}: Omit<React.ComponentProps<typeof MessageScrollerPrimitive.Button>, "render" | "direction"> &
  Pick<React.ComponentProps<typeof Button>, "size">) {
  return (
    <MessageScrollerPrimitive.Button
      data-slot="message-scroller-button"
      data-variant="outline"
      data-size={size}
      direction="end"
      className={cn(
        "absolute inset-s-1/2 bottom-4 -translate-x-1/2 rounded-full border-border bg-popover text-muted-foreground shadow-overlay transition-[translate,scale,opacity,color,background-color] duration-200 ease-out hover:bg-muted hover:text-foreground data-[active=false]:pointer-events-none data-[active=false]:translate-y-2 data-[active=false]:scale-90 data-[active=false]:opacity-0 data-[active=false]:duration-150 data-[active=true]:translate-y-0 data-[active=true]:scale-100 data-[active=true]:opacity-100 data-[active=true]:active:scale-95 motion-reduce:transition-[opacity,color,background-color] rtl:translate-x-1/2",
        className,
      )}
      render={<Button variant="outline" size={size} />}
      {...props}
    >
      {children ?? (
        <>
          <IconArrowDown />
          <span className="sr-only">Scroll to end</span>
        </>
      )}
    </MessageScrollerPrimitive.Button>
  )
}

export { useMessageScroller }

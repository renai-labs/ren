import { useEffect, useEffectEvent, useRef, useState, type ReactNode, type RefObject } from "react"
import { cn } from "cn"
import { IconChevronLeft, IconChevronRight, IconMinus, IconPlus } from "@tabler/icons-react"
import { Button, IconButton } from "@ren/ui/button"
import { Input } from "@ren/ui/input"
import { Loading } from "@ren/ui/loading"
import { Size } from "@ren/ui/size"
import type { PreviewProps } from "./preview.js"
import { useRead } from "./worker-call.js"

const pageZoom = [50, 75, 100, 125, 150, 200]
const documentZoom = [...pageZoom, 300, 400]

export function useZoom(initial: "fit" | 100) {
  const [level, setLevel] = useState<number | "fit">(initial)
  const percent = level === "fit" ? 100 : level
  const steps = initial === "fit" ? documentZoom : pageZoom
  const index = steps.indexOf(percent)
  const step = (next: number | undefined) => ({
    disabled: initial !== "fit" && next === undefined,
    onClick: () => {
      if (next !== undefined) setLevel(next)
    },
  })
  const reset = () => setLevel(initial)
  const label = initial === "fit" ? "Fit width" : "Reset zoom"
  const smaller = step(steps[index - 1])
  const larger = step(steps[index + 1])
  const controls = (
    <>
      <IconButton icon={IconMinus} aria-label="Zoom out" {...smaller} />
      <Button variant="ghost" size="sm" className="w-12 px-0 tabular-nums" aria-label={label} onClick={reset}>
        {level === "fit" ? "Fit" : `${percent}%`}
      </Button>
      <IconButton icon={IconPlus} aria-label="Zoom in" {...larger} />
    </>
  )
  const scale = level === "fit" ? level : level / 100
  return { percent, scale, reset, increase: larger.onClick, decrease: smaller.onClick, controls } as const
}

type Navigation = { label?: string; current: number; total: number; onGoto: (page: number) => void }

export function directions({ current, total, label = "Page", onGoto }: Navigation) {
  const action = (key: string, name: string, icon: typeof IconChevronLeft, target: number) => {
    const run = target < 1 || target > total ? undefined : () => onGoto(target)
    return { key, run, button: { icon, "aria-label": `${name} ${label.toLowerCase()}`, disabled: !run, onClick: run } }
  }
  return [
    action("ArrowLeft", "Previous", IconChevronLeft, current - 1),
    action("ArrowRight", "Next", IconChevronRight, current + 1),
  ] as const
}

const aspect = { Page: "mx-auto aspect-[8.5/11]", Slide: "mx-auto aspect-video" }

export function PageLoading(props: { label?: keyof typeof aspect; className?: string }) {
  return (
    <Loading className={props.className ?? "m-6 flex-1"}>
      <div className={cn("h-96", props.label && aspect[props.label])} />
    </Loading>
  )
}

export function usePages(pages: number | NodeListOf<HTMLElement>) {
  const total = typeof pages === "number" ? pages : pages.length
  const scroller = useRef<HTMLDivElement>(null)
  const [current, setCurrent] = useState(1)
  const [box, setBox] = useState({ width: 0, height: 0 })
  Size.useMeasure(scroller, (node) => setBox({ width: node.clientWidth - 48, height: node.clientHeight - 48 }), total)
  useEffect(() => {
    const viewport = scroller.current
    if (!viewport || !total) return
    const sections = typeof pages !== "number"
    const elements = sections ? pages : viewport.querySelectorAll(":scope > [data-page]")
    if (!elements.length) return
    const reading = new IntersectionObserver(
      (entries) => {
        const visible = (entry: IntersectionObserverEntry) => entry.isIntersecting
        const page = sections ? entries.find(visible) : entries.findLast(visible)
        if (page) setCurrent(Number(page.target.getAttribute("data-page")))
      },
      { root: sections ? viewport : null, rootMargin: "-45% 0px -45% 0px" },
    )
    for (const element of elements) reading.observe(element)
    return () => reading.disconnect()
  }, [pages, total])
  const onGoto = (number: number) => {
    if (!total) return
    const target = Math.min(Math.max(1, Math.round(number)), total)
    scroller.current?.querySelector(`[data-page="${target}"]`)?.scrollIntoView({ block: "start" })
    setCurrent(target)
  }
  const step = useEffectEvent((delta: number) => onGoto(current + delta))
  useEffect(() => {
    // oxlint-disable-next-line ren/no-comments -- the dialog stops arrow keys from reaching the window, so the listener sits on the dialog
    const target = scroller.current?.closest<HTMLElement>('[role="dialog"]')
    if (!target) return
    const keys = (event: KeyboardEvent) => {
      if (event.target instanceof HTMLInputElement || event.metaKey || event.ctrlKey) return
      if (event.key === "ArrowRight" || event.key === "PageDown") step(1)
      else if (event.key === "ArrowLeft" || event.key === "PageUp") step(-1)
      else return
      event.preventDefault()
    }
    target.addEventListener("keydown", keys)
    return () => target.removeEventListener("keydown", keys)
  }, [total])
  const numbers = Array.from({ length: total }, (_, index) => index + 1)
  return { scroller, box, setCurrent, current, total, numbers, onGoto }
}

export function useMatch<A extends number | string>(props: PreviewProps, hits: readonly A[], reveal: (hit: A) => void) {
  const count = useEffectEvent(props.onCount)
  const show = useEffectEvent(reveal)
  const key = hits.join(",")
  const total = hits.length
  useEffect(() => count(total), [key, total])
  const current = hits[props.active]
  useEffect(() => {
    if (current !== undefined) show(current)
  }, [current, props.active])
  return current
}

type Pages = ReturnType<typeof usePages> & {
  children: ReactNode
  label?: keyof typeof aspect
  thumbnail?: (number: number) => ReactNode
  hidden?: (number: number) => boolean
}

export function PagedView({ scroller, thumbnail, hidden, children, ...navigation }: Pages) {
  const selected = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    selected.current?.scrollIntoView({ block: "nearest" })
  }, [navigation.current])
  const label = navigation.label ?? "Page"
  const slides = label === "Slide"
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className={thumbnail ? "flex min-h-0 flex-1" : "contents"}>
        {thumbnail ? (
          <div
            className={cn(
              "hidden shrink-0 flex-col gap-1 overflow-y-auto overscroll-contain border-r p-1 sm:flex",
              slides ? "w-32" : "w-28",
            )}
          >
            {navigation.numbers.map((number) => {
              const active = navigation.current === number
              return (
                <Button
                  key={number}
                  ref={active ? selected : undefined}
                  variant="ghost"
                  aria-label={`${label} ${number}`}
                  aria-current={active ? "page" : undefined}
                  onClick={() => navigation.onGoto(number)}
                  className={cn(
                    "h-auto flex-col gap-1 p-1.5 text-xs text-muted-foreground",
                    active && "text-foreground [&_canvas]:ring-2 [&_canvas]:ring-ring",
                    hidden?.(number) && "opacity-50",
                  )}
                >
                  {thumbnail(number)}
                  {number}
                </Button>
              )
            })}
          </div>
        ) : null}
        <div
          ref={scroller}
          className={cn(
            "flex-1 overflow-auto overscroll-contain bg-muted/40 p-6",
            thumbnail ? "flex min-w-0" : "relative min-h-0",
            thumbnail && !slides && "flex-col gap-3",
          )}
        >
          {navigation.total ? null : <PageLoading label="Page" className="absolute inset-6" />}
          {children}
        </div>
      </div>
      {navigation.total ? <PageField {...navigation} /> : null}
    </div>
  )
}

function PageField(props: Navigation) {
  const [field, setField] = useState<string>()
  const shown = field ?? String(props.current)
  const label = props.label ?? "Page"
  const [previous, next] = directions(props)
  return (
    <div className="flex items-center justify-end gap-2 border-t px-3 py-1.5 text-xs text-muted-foreground">
      <IconButton {...previous.button} />
      {label}
      <Input
        aria-label={`${label} number`}
        inputMode="numeric"
        className="h-7 w-12 text-center"
        value={shown}
        onChange={(event) => setField(event.target.value)}
        onBlur={() => setField(undefined)}
        onKeyDown={(event) => {
          if (event.key !== "Enter" || !Number.isFinite(Number(shown))) return
          props.onGoto(Number(shown))
          setField(undefined)
        }}
      />
      of {props.total}
      <IconButton {...next.button} />
    </div>
  )
}

export function useNear(host: RefObject<HTMLElement | null>, margin: string) {
  const [near, setNear] = useState(false)
  useEffect(() => {
    const element = host.current
    if (!element || !margin) return
    const nearby = new IntersectionObserver((entries) => setNear(entries.some((entry) => entry.isIntersecting)), {
      rootMargin: margin,
    })
    nearby.observe(element)
    return () => nearby.disconnect()
  }, [host, margin])
  return !margin || near
}

export function BitmapCanvas(props: {
  paint: (() => Promise<unknown>) | undefined
  virtual?: boolean
  version: string
  className: string
  size?: { readonly width: number; readonly height: number }
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const near = useNear(canvas, props.virtual ? "600px" : "")
  useRead([props.paint && near ? props.version : undefined, props.virtual], async (_, signal, cleanup) => {
    const target = canvas.current
    if (!target) return
    if (props.virtual) cleanup(() => target.setAttribute("width", "0"))
    const bitmap = await props.paint?.()
    if (!(bitmap instanceof ImageBitmap)) return
    if (!signal.aborted) {
      target.width = bitmap.width
      target.height = bitmap.height
      target.getContext("2d")?.drawImage(bitmap, 0, 0)
    }
    bitmap.close()
  })
  // oxlint-disable-next-line react/forbid-dom-props -- the canvas takes the size of its page or slide at the zoom level
  return <canvas ref={canvas} className={props.className} style={props.size} />
}

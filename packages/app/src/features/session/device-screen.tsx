import { useRef, type ClipboardEvent, type KeyboardEvent, type PointerEvent, type ReactNode } from "react"
import type { PreviewDevice } from "@ren/schema/preview-device"
import { cn } from "cn"
import type { Device } from "../../lib/use-device.js"

const unsentKeys = new Set(["Tab", "Control", "Meta", "Alt", "CapsLock", "Dead", "Process", "Unidentified"])

const textParts = /[^]{1,150}/gu

const pixelsPerLine = 16

const scrollEveryMs = { android: 120, ios: 16 } as const

const turns = { landscape_left: "90deg", landscape_right: "-90deg", portrait_upside_down: "180deg" } as const

const unit = (value: number) => Math.min(1, Math.max(0, value))

const step = (value: number) => Math.min(1, Math.max(-1, value))

const pointIn = (box: DOMRect, at: { readonly clientX: number; readonly clientY: number }): PreviewDevice.Point => ({
  x: unit((at.clientX - box.x) / box.width),
  y: unit((at.clientY - box.y) / box.height),
})

interface Fingers {
  readonly points: Map<number, PreviewDevice.Point>
  down: boolean
}

export function DeviceScreen(props: {
  name: string
  platform: PreviewDevice.Reference["platform"]
  device: Device
  width: number
  height: number
  radius: number
  usable: boolean
  inspecting: boolean
  onCanvas: (canvas: HTMLCanvasElement | null) => void
  children?: ReactNode
}) {
  const { device, usable, width, height, onCanvas } = props
  const isRefused = !usable && !props.inspecting
  const fingers = useRef<Fingers>({ points: new Map(), down: false })
  const keys = useRef(new Map<string, string>())
  const wheel = useRef<{ dx: number; dy: number; at: PreviewDevice.Point; timer?: ReturnType<typeof setTimeout> }>(null)
  const isSideways = device.turned === "landscape_left" || device.turned === "landscape_right"

  const touch = (phase: "down" | "move" | "up") =>
    device.send({ type: "touch", phase, points: [...fingers.current.points.values()] })
  const lift = (event: PointerEvent) => {
    const known = fingers.current
    if (!known.points.has(event.pointerId)) return
    if (known.down) touch("up")
    known.down = false
    known.points.delete(event.pointerId)
  }
  const letGoOfKeys = () => {
    for (const [code, key] of keys.current) device.send({ type: "key", phase: "up", code, key })
    keys.current.clear()
  }
  const press = (event: KeyboardEvent) => {
    if (!usable || event.ctrlKey || event.metaKey || unsentKeys.has(event.key)) return
    event.preventDefault()
    if (event.repeat && props.platform === "ios") return
    keys.current.set(event.code, event.key)
    device.send({ type: "key", phase: "down", code: event.code, key: event.key })
  }
  const paste = (event: ClipboardEvent) => {
    const text = event.clipboardData.getData("text/plain")
    if (!usable || text === "") return
    event.preventDefault()
    for (const part of text.match(textParts) ?? []) device.send({ type: "text", text: part })
  }

  return (
    // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- the screen of the device takes the pointer and the keyboard as the device itself does
    <div
      role="application"
      aria-roledescription={props.platform === "android" ? "emulator" : "simulator"}
      aria-label={`${props.name} screen`}
      aria-disabled={isRefused}
      // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- people type into the app from here, and leave with Tab
      tabIndex={0}
      className={cn(
        "relative shrink-0 touch-none overflow-hidden bg-black outline-none select-none focus-visible:ring-3 focus-visible:ring-ring/50",
        isRefused && "cursor-not-allowed",
      )}
      // oxlint-disable-next-line react/forbid-dom-props -- the size follows the panel and the model of the device
      style={{ width, height, borderRadius: props.radius }}
      onPointerDown={(event) => {
        const known = fingers.current
        if (!usable || event.button !== 0 || known.points.size >= 2) return
        event.currentTarget.setPointerCapture(event.pointerId)
        known.points.set(event.pointerId, pointIn(event.currentTarget.getBoundingClientRect(), event))
        known.down = true
        touch("down")
      }}
      onPointerMove={(event) => {
        const known = fingers.current
        if (!known.down || !known.points.has(event.pointerId)) return
        known.points.set(event.pointerId, pointIn(event.currentTarget.getBoundingClientRect(), event))
        touch("move")
      }}
      onPointerUp={lift}
      onPointerCancel={lift}
      onContextMenu={(event) => event.preventDefault()}
      onWheel={(event) => {
        if (!usable) return
        const box = event.currentTarget.getBoundingClientRect()
        const pixels = event.deltaMode === 0 ? 1 : pixelsPerLine
        const sum = wheel.current ?? { dx: 0, dy: 0, at: pointIn(box, event) }
        wheel.current = sum
        sum.dx += (event.deltaX * pixels) / box.width
        sum.dy += (event.deltaY * pixels) / box.height
        sum.timer ??= setTimeout(() => {
          wheel.current = null
          device.send({ type: "scroll", at: sum.at, dx: step(sum.dx), dy: step(sum.dy) })
        }, scrollEveryMs[props.platform])
      }}
      onKeyDown={press}
      onKeyUp={(event) => {
        if (!keys.current.delete(event.code)) return
        device.send({ type: "key", phase: "up", code: event.code, key: event.key })
      }}
      onBlur={letGoOfKeys}
      onPaste={paste}
    >
      <canvas
        ref={onCanvas}
        aria-hidden
        className="absolute top-1/2 left-1/2"
        // oxlint-disable-next-line react/forbid-dom-props -- a turned simulator sends its picture sideways
        style={{
          width: isSideways ? height : width,
          height: isSideways ? width : height,
          transform: `translate(-50%, -50%) rotate(${device.turned ? turns[device.turned] : "0deg"})`,
        }}
      />
      {props.children}
    </div>
  )
}

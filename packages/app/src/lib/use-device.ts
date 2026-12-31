import type { PreviewDevice } from "@ren/schema/preview-device"
import { useEffect, useEffectEvent, useRef, useState } from "react"
import { DeviceLine } from "../platform/device-line.js"
import { DeviceVideo } from "../platform/device-video.js"
import type { DeviceLooks } from "./device-looks.js"

const reopenAfterMs = 1500

const lookWithinMs = 5000

const idle: PreviewDevice.Control = { turn: 0, holder: null, requests: [], isRequested: false }

export interface DeviceState {
  readonly size: DeviceVideo.Size | undefined
  readonly turned: PreviewDevice.Turned | null
  readonly isConnected: boolean
  readonly control: PreviewDevice.Control
  readonly tree: PreviewDevice.Tree | null | undefined
  readonly offers: ReadonlyArray<PreviewDevice.Offer>
  readonly appearance: PreviewDevice.Appearance | null
}

interface Session {
  readonly line: DeviceLine.Interface
  readonly inspect: () => void
  readonly stopInspecting: () => void
  readonly look: DeviceLooks.Look
}

type Update = (change: Partial<DeviceState>) => void

const connect = (
  url: string,
  canvas: HTMLCanvasElement,
  handlers: { readonly onChange: Update; readonly onFailed: (message: string) => void; readonly onLost: () => void },
): Session & { readonly close: () => void } => {
  let turned: PreviewDevice.Turned | null = null
  let isInspecting = false
  let asked = 0
  let reading = 0
  const looks = new Map<number, (tree: PreviewDevice.Tree | null) => void>()
  let receivedBytes = 0
  let seenBytes = 0

  const line = DeviceLine.open(url, {
    onVideo: (frame, byteCount) => {
      receivedBytes += byteCount
      video.play(frame)
      seen()
    },
    onLost: handlers.onLost,
    onMessage: (message) => {
      switch (message.type) {
        case "control":
          return handlers.onChange({ control: message.control })
        case "connection":
          return handlers.onChange({ isConnected: message.isConnected })
        case "failed":
          return handlers.onFailed(message.message)
        case "picture":
          turned = message.turned
          return isInspecting ? undefined : handlers.onChange({ turned })
        case "offers":
          return handlers.onChange({ offers: message.offers, appearance: message.appearance })
        case "tree":
          looks.get(message.id)?.(message.tree)
          if (message.id !== reading || !isInspecting) return
          video.freeze()
          return handlers.onChange({ tree: message.tree, turned })
      }
    },
  })
  const seen = () => {
    if (video.isBehind() || seenBytes === receivedBytes) return
    seenBytes = receivedBytes
    line.tell({ type: "seen", byteCount: seenBytes })
  }
  const video = DeviceVideo.make(canvas, {
    onShown: (size) => handlers.onChange({ size }),
    onReady: seen,
    onFailed: handlers.onLost,
  })
  return {
    line,
    inspect: () => {
      isInspecting = true
      asked += 1
      reading = asked
      video.freeze()
      line.tell({ type: "inspect", isOn: true })
      line.tell({ type: "read", id: reading })
      handlers.onChange({ tree: undefined })
    },
    stopInspecting: () => {
      isInspecting = false
      line.tell({ type: "inspect", isOn: false })
      video.thaw()
      handlers.onChange({ tree: undefined, turned })
    },
    look: () => {
      asked += 1
      const id = asked
      return new Promise<PreviewDevice.Tree | null>((resolve) => {
        const answer = (tree: PreviewDevice.Tree | null) => {
          clearTimeout(timer)
          looks.delete(id)
          resolve(tree)
        }
        const timer = setTimeout(() => answer(null), lookWithinMs)
        looks.set(id, answer)
        line.tell({ type: "read", id })
      })
    },
    close: () => {
      line.close()
      video.close()
      for (const answer of looks.values()) answer(null)
    },
  }
}

export const canShowDevices = DeviceVideo.isSupported

export function useDevice(
  url: string,
  options: {
    readonly isInspecting: boolean
    readonly onLook: (look: DeviceLooks.Look) => () => void
    readonly onFailed: (message: string) => void
    readonly onLost: () => void
  },
) {
  const { isInspecting, onLook } = options
  const [canvas, setCanvas] = useState<HTMLCanvasElement | null>(null)
  const [session, setSession] = useState<Session>()
  const [state, setState] = useState<DeviceState>({
    size: undefined,
    turned: null,
    isConnected: false,
    control: idle,
    tree: undefined,
    offers: [],
    appearance: null,
  })
  const turn = useRef(0)
  const fail = useEffectEvent(options.onFailed)
  const lose = useEffectEvent(options.onLost)

  useEffect(() => {
    if (!canvas) return
    const running: { session?: ReturnType<typeof connect>; timer?: ReturnType<typeof setTimeout> } = {}
    // oxlint-disable-next-line ren/no-comments -- The address works one time, so nothing opens it when React runs this effect twice in development.
    running.timer = setTimeout(() => {
      running.session = connect(url, canvas, {
        onChange: (change) => {
          if (change.control) turn.current = change.control.turn
          setState((previous) =>
            change.size && previous.size?.width === change.size.width && previous.size.height === change.size.height
              ? previous
              : { ...previous, ...change },
          )
        },
        onFailed: (message) => fail(message),
        onLost: () => {
          setState((previous) => ({ ...previous, isConnected: false }))
          clearTimeout(running.timer)
          running.timer = setTimeout(() => lose(), reopenAfterMs)
        },
      })
      setSession(running.session)
    }, 0)
    return () => {
      clearTimeout(running.timer)
      running.session?.close()
      setSession(undefined)
    }
  }, [canvas, url])

  useEffect(() => {
    if (!session || !isInspecting) return
    session.inspect()
    return () => session.stopInspecting()
  }, [session, isInspecting])

  useEffect(() => (session ? onLook(session.look) : undefined), [session, onLook])

  return {
    ...state,
    setCanvas,
    send: (input: PreviewDevice.Input) => session?.line.tell({ type: "input", turn: turn.current, input }),
    tell: (message: Exclude<PreviewDevice.FromViewer, { readonly type: "input" }>) => session?.line.tell(message),
    readAgain: () => session?.inspect(),
  }
}

export type Device = ReturnType<typeof useDevice>

export const isDeviceLive = (device: Pick<DeviceState, "isConnected" | "size">) =>
  device.isConnected && device.size !== undefined

export const canUseDevice = (device: Pick<DeviceState, "isConnected" | "size" | "control">) =>
  isDeviceLive(device) && (!device.control.holder || device.control.holder.kind === "you")

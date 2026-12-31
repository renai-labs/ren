export * as DeviceLine from "./device-line.js"

import { PreviewDevice } from "@ren/schema/preview-device"
import { Option, Schema } from "effect"

const decode = Schema.decodeUnknownOption(Schema.fromJsonString(PreviewDevice.ToViewer))

export interface Handlers {
  readonly onMessage: (message: PreviewDevice.ToViewer) => void
  readonly onVideo: (frame: PreviewDevice.ReceivedFrame, byteCount: number) => void
  readonly onLost: () => void
}

export interface Interface {
  readonly tell: (message: PreviewDevice.FromViewer) => void
  readonly close: () => void
}

export const open = (url: string, handlers: Handlers): Interface => {
  const socket = new WebSocket(url.replace(/^http/u, "ws"))
  const listening = new AbortController()
  const options = { signal: listening.signal }
  socket.binaryType = "arraybuffer"
  socket.addEventListener(
    "message",
    (event: MessageEvent<unknown>) => {
      if (event.data instanceof ArrayBuffer) {
        const frame = PreviewDevice.decodeVideo(event.data)
        if (frame) handlers.onVideo(frame, event.data.byteLength)
        return
      }
      const message = decode(event.data)
      if (Option.isSome(message)) handlers.onMessage(message.value)
    },
    options,
  )
  socket.addEventListener("close", () => handlers.onLost(), options)
  return {
    tell: (message) => {
      if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message))
    },
    close: () => {
      listening.abort()
      socket.close()
    },
  }
}

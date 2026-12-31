export * as DeviceVideo from "./device-video.js"

import type { PreviewDevice } from "@ren/schema/preview-device"

const maxWaitingFrames = 8

const spsType = 7

export interface Size {
  readonly width: number
  readonly height: number
}

export const isSupported = () => "VideoDecoder" in globalThis

const codecOf = (profile: Uint8Array) =>
  `avc1.${Array.from(profile, (byte) => byte.toString(16).padStart(2, "0")).join("")}`

const codecInStream = (bytes: Uint8Array) => {
  const start = bytes.findIndex(
    (byte, index) =>
      byte === 1 &&
      bytes[index - 1] === 0 &&
      bytes[index - 2] === 0 &&
      ((bytes[index + 1] ?? 0) & 0b1_1111) === spsType,
  )
  return start === -1 ? undefined : codecOf(bytes.subarray(start + 2, start + 5))
}

export const make = (
  canvas: HTMLCanvasElement,
  handlers: {
    readonly onShown: (size: Size) => void
    readonly onReady: () => void
    readonly onFailed: () => void
  },
) => {
  const context = canvas.getContext("2d", { alpha: false })
  let isFrozen = false
  let latest: VideoFrame | undefined
  let codec: string | undefined
  let description: Uint8Array<ArrayBuffer> | undefined

  const draw = () => {
    const frame = latest
    if (!frame) return
    latest = undefined
    const size = { width: frame.displayWidth, height: frame.displayHeight }
    if (canvas.width !== size.width || canvas.height !== size.height) Object.assign(canvas, size)
    context?.drawImage(frame, 0, 0)
    frame.close()
    handlers.onShown(size)
  }

  const decoder = new VideoDecoder({
    output: (frame) => {
      latest?.close()
      latest = frame
      if (!isFrozen) draw()
    },
    error: handlers.onFailed,
  })
  decoder.addEventListener("dequeue", handlers.onReady)

  const configure = (frame: PreviewDevice.ReceivedFrame) => {
    const next = description ? codecOf(description.subarray(1, 4)) : codecInStream(frame.bytes)
    if (!next || next === codec) return
    codec = next
    decoder.configure({ codec, optimizeForLatency: true, ...(description && { description }) })
  }

  return {
    play: (frame: PreviewDevice.ReceivedFrame) => {
      if (decoder.state === "closed") return
      if (frame.kind === "description") {
        description = frame.bytes
        codec = undefined
        return
      }
      if (frame.kind === "key") configure(frame)
      if (!codec) return
      decoder.decode(new EncodedVideoChunk({ type: frame.kind, timestamp: frame.timestampUs, data: frame.bytes }))
    },
    isBehind: () => decoder.decodeQueueSize > maxWaitingFrames,
    freeze: () => {
      draw()
      isFrozen = true
    },
    thaw: () => {
      isFrozen = false
      draw()
    },
    close: () => {
      latest?.close()
      latest = undefined
      if (decoder.state !== "closed") decoder.close()
    },
  }
}

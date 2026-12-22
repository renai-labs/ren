import { useEffect, useRef, useState, useTransition } from "react"
import { reportFailure } from "./errors.js"
import { listenToFrame } from "./use-page-frame.js"
import { useWhen } from "./use-when.js"

const playingTimeoutMs = 60_000

const failures = new Set(["KERNEL_CONNECTION_FAILED", "KERNEL_CONNECTION_TIMEOUT"])

const typeOf = (data: unknown) =>
  typeof data === "object" && data !== null && "type" in data ? String(data.type) : undefined

export function useLiveView(src: string, ren: { readonly running: boolean; readonly stop: () => Promise<unknown> }) {
  const frame = useRef<HTMLIFrameElement>(null)
  const url = new URL(src)
  url.searchParams.set("readOnly", "true")
  const origin = url.origin
  const [status, setStatus] = useState<"connecting" | "playing" | "failed">("connecting")
  const [controlled, setControlled] = useState(false)
  const [pending, startTransition] = useTransition()
  const acknowledge = useRef<((changed: boolean) => void) | undefined>(undefined)
  useEffect(() => {
    if (!frame.current) return
    const close = () => {
      clearTimeout(timer)
      disconnect()
      acknowledge.current?.(false)
    }
    const fail = () => {
      close()
      setStatus("failed")
    }
    let timer = setTimeout(fail, playingTimeoutMs)
    const disconnect = listenToFrame(frame.current, origin, (data) => {
      const type = typeOf(data)
      if (type === "KERNEL_READ_ONLY_CHANGED") return acknowledge.current?.(true)
      if (failures.has(type ?? "")) return fail()
      if (type !== "KERNEL_PLAYING" && type !== "KERNEL_PAUSED") return
      clearTimeout(timer)
      if (type === "KERNEL_PAUSED") timer = setTimeout(fail, playingTimeoutMs)
      setStatus(type === "KERNEL_PLAYING" ? "playing" : "connecting")
    })
    return close
  }, [src, origin])
  const setReadOnly = (readOnly: boolean) =>
    frame.current?.contentWindow?.postMessage({ type: "KERNEL_SET_READ_ONLY", readOnly }, origin)
  useWhen({
    condition: ren.running,
    run: () => {
      if (!controlled && !acknowledge.current) return
      acknowledge.current?.(false)
      setReadOnly(true)
      setControlled(false)
    },
  })
  const toggle = async () => {
    const target = frame.current
    if (!controlled) await ren.stop()
    if (!target || frame.current !== target) return
    const ack = Promise.withResolvers<boolean>()
    acknowledge.current = ack.resolve
    const timer = setTimeout(() => ack.reject(new Error("The browser didn’t answer. Try again.")), 10_000)
    setReadOnly(controlled)
    const changed = await ack.promise.finally(() => {
      clearTimeout(timer)
      acknowledge.current = undefined
    })
    if (!changed) return
    setControlled(!controlled)
    if (!controlled) target.focus()
  }
  return {
    frame,
    src: url.href,
    status,
    controlled,
    pending,
    toggle: () =>
      startTransition(async () => {
        await toggle().catch(reportFailure("Couldn’t change who controls the browser"))
      }),
  }
}

import { useEffect, useEffectEvent, useState } from "react"
import type { DocumentWorker } from "./document-worker.js"
import type { PreviewProps } from "./preview.js"

export const workerTimeoutMs = 30_000

function workerCalls(worker: Worker) {
  let queue: Promise<unknown> = Promise.resolve()
  let pending: PromiseWithResolvers<unknown> | undefined
  let closed = false
  const close = (error = new Error("The worker is closed")) => {
    closed = true
    worker.terminate()
    pending?.reject(error)
  }
  worker.addEventListener("message", ({ data }: MessageEvent<DocumentWorker.Response>) => {
    if (closed) return
    if (data.ok) pending?.resolve(data.value)
    else pending?.reject(new Error(data.error))
  })
  worker.addEventListener("error", () => close(new Error("The worker crashed")))
  worker.addEventListener("messageerror", () => close(new Error("The worker sent an unreadable reply")))
  return {
    close,
    call: (message: DocumentWorker.Message, transfer: Transferable[] = []) => {
      const run = queue.then(() => {
        if (closed) throw new Error("The worker is closed")
        pending = Promise.withResolvers<unknown>()
        worker.postMessage(message, transfer)
        const timer = setTimeout(() => close(new Error("The worker timed out")), workerTimeoutMs)
        return pending.promise.finally(() => {
          clearTimeout(timer)
          pending = undefined
        })
      })
      queue = run.catch(() => undefined)
      return run
    },
  }
}

export function useRead<Source extends object | string, Value>(
  [source, key]: readonly [Source | undefined, (number | string | boolean | undefined)?],
  read: (source: Source, signal: AbortSignal, cleanup: (dispose: () => void) => void) => Promise<Value>,
  options?: { onError?: () => void; apply?: (value: Value) => void | Promise<void> },
) {
  const [result, setResult] = useState<Value>()
  const finish = useEffectEvent((value: Value) => {
    if (options?.apply) return options.apply(value)
    if (value !== undefined) setResult(() => value)
  })
  const fail = useEffectEvent(() => options?.onError?.())
  const start = useEffectEvent(async (input: Source, signal: AbortSignal) =>
    read(input, signal, (dispose) => signal.addEventListener("abort", dispose, { once: true })),
  )
  useEffect(() => {
    if (source === undefined) return
    const controller = new AbortController()
    const signal = controller.signal
    void start(source, signal)
      .then((value) => (signal.aborted ? undefined : finish(value)))
      .catch(() => {
        if (!signal.aborted) fail()
      })
    return () => controller.abort()
  }, [source, key])
  return result
}

export function useDocumentWorker<A>(props: PreviewProps, create: () => Worker, decode: (value: unknown) => A) {
  return useRead(
    [props.bytes],
    async (source, signal, cleanup) => {
      const worker = workerCalls(create())
      cleanup(() => worker.close())
      const bytes = structuredClone(source)
      const opened = await worker.call({ type: "open", bytes }, [bytes])
      signal.throwIfAborted()
      return { data: decode(opened), call: worker.call }
    },
    props,
  )
}

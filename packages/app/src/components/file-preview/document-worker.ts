export * as DocumentWorker from "./document-worker.js"

export type Open = { type: "open"; bytes: ArrayBuffer }
export type Paint = { type: "paint"; index: number; density: number }
export type Sheet = { type: "sheet"; index: number }
export type Message = Open | Paint | Sheet
export type Response = { ok: true; value: unknown } | { ok: false; error: string }

export function serve<Request extends Paint | Sheet>(
  open: (bytes: Uint8Array) => Promise<{ value: unknown; read: (request: Request) => unknown }>,
) {
  let read: ((request: Request) => unknown) | undefined
  const handle = async (request: Open | Request) => {
    if (request.type === "open") {
      if (read) throw new Error("The worker already holds a document")
      const opened = await open(new Uint8Array(request.bytes))
      read = opened.read
      return opened.value
    }
    if (!read) throw new Error("The worker holds no document")
    return read(request)
  }
  self.addEventListener("message", (event: MessageEvent<Open | Request>) => {
    handle(event.data).then(
      (value) => {
        const transfer = typeof ImageBitmap !== "undefined" && value instanceof ImageBitmap ? [value] : []
        self.postMessage({ ok: true, value }, { transfer })
      },
      (error: unknown) => self.postMessage({ ok: false, error: String(error) }),
    )
  })
}

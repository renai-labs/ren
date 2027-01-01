import { EventEmitter } from "node:events"
import type { Readable } from "node:stream"
import { StringDecoder } from "node:string_decoder"

// oxlint-disable-next-line ren/no-comments -- The part of Node's `readline` that the Claude Agent SDK uses: the lines of a stream. Cloudflare's own one has no code.
class Lines extends EventEmitter {
  readonly waiting: Array<string> = []
  rest = ""
  isEnded = false
  wake: () => void = () => {}

  constructor(input: Readable) {
    super()
    const decoder = new StringDecoder("utf8")
    input.on("data", (chunk: Buffer | string) => {
      const parts = (this.rest + (typeof chunk === "string" ? chunk : decoder.write(chunk))).split("\n")
      this.rest = parts.pop() ?? ""
      for (const line of parts) this.add(line)
    })
    for (const event of ["end", "close", "error"]) input.on(event, () => this.close())
  }

  add(line: string) {
    this.waiting.push(line)
    this.emit("line", line)
    this.wake()
  }

  close() {
    if (this.isEnded) return
    if (this.rest) this.add(this.rest)
    this.isEnded = true
    this.wake()
    this.emit("close")
  }

  next(): Promise<IteratorResult<string, undefined>> {
    if (this.waiting.length > 0) return Promise.resolve({ value: this.waiting.shift() ?? "", done: false })
    if (this.isEnded) return Promise.resolve({ value: undefined, done: true })
    return new Promise<void>((resolve) => (this.wake = resolve)).then(() => this.next())
  }

  [Symbol.asyncIterator]() {
    return { next: () => this.next() }
  }
}

export const createInterface = (options: { readonly input: Readable }) => new Lines(options.input)

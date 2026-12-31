import { PreviewFrames } from "../src/preview-frames.js"
import { expect, test } from "bun:test"
import { Effect, Stream } from "effect"

const collect = (chunks: ReadonlyArray<Uint8Array>) =>
  Effect.runPromise(Stream.runCollect(PreviewFrames.decode(Stream.fromIterable(chunks))).pipe(Effect.result))

test("reads the same frames, however the way cuts them", async () => {
  const sent = Buffer.concat([
    PreviewFrames.message({ type: "opened", protocol: "vite-hmr" }),
    PreviewFrames.text("naïve"),
    PreviewFrames.ping,
    PreviewFrames.bytes(new Uint8Array([1, 2, 3])),
    PreviewFrames.message({ type: "end" }),
  ])
  const whole = await collect([sent])
  expect(whole).toMatchObject({ _tag: "Success", success: { length: 5 } })
  expect(await collect(Array.from(sent, (byte) => new Uint8Array([byte])))).toEqual(whole)
})

test("refuses a frame that claims more than a frame holds, before it arrives", async () => {
  const head = new Uint8Array(5)
  head[0] = 1
  new DataView(head.buffer).setUint32(1, PreviewFrames.maxFrameBytes + 1)
  expect(await collect([head])).toMatchObject({ _tag: "Failure", failure: { _tag: "PreviewFrames.Unreadable" } })
})

export * as ShownDevice from "./shown-device.js"

import { PreviewClient } from "@ren/hand-api/preview-client"
import { PreviewFrames } from "@ren/hand-api/preview-frames"
import { Preview } from "@ren/schema/preview"
import { PreviewDevice } from "@ren/schema/preview-device"
import { Session } from "@ren/schema/session"
import { Deferred, Effect, Fiber, Queue, Schema, Stream } from "effect"
import { TestDeviceHub } from "./device-hub.js"
import { TestServer } from "./server.js"
import { TestHand } from "./test-hand.js"

const Entry = Schema.fromJsonString(
  Schema.Struct({
    port: Schema.optional(Schema.Int),
    input: Schema.optional(Schema.Record(Schema.String, Schema.Union([Schema.String, Schema.Finite, Schema.Boolean]))),
    inputClosed: Schema.optional(Schema.Boolean),
    booted: Schema.optional(Schema.String),
    shutdown: Schema.optional(Schema.String),
    orientation: Schema.optional(Schema.String),
    night: Schema.optional(Schema.String),
    forceStopped: Schema.optional(Schema.String),
    launched: Schema.optional(Schema.String),
    unapproved: Schema.optional(Schema.String),
  }),
)

export const freePort = Effect.promise(async () => {
  const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response() })
  const port = server.port ?? 0
  await server.stop(true)
  return port
})

export const startHub = Effect.fnUntraced(function* (
  variables: Readonly<Record<string, string>>,
  sessionID: Session.ID,
) {
  const client = yield* TestServer.client()
  const spawned = yield* client["process.spawn"]({
    command: "sh",
    arguments: TestDeviceHub.command,
    variables: { ...variables, HUB_SOURCE: TestDeviceHub.source },
    sessionID,
  })
  yield* Effect.addFinalizer(() => client["process.kill"]({ id: spawned.id, signal: "SIGKILL" }).pipe(Effect.ignore))
  const log = yield* Queue.unbounded<typeof Entry.Type>()
  yield* client["process.output"]({ id: spawned.id }).pipe(
    Stream.filter((event) => event.type === "stdout"),
    Stream.map((event) => event.bytes),
    Stream.decodeText,
    Stream.splitLines,
    Stream.filter(Boolean),
    Stream.mapEffect((line) => Schema.decodeUnknownEffect(Entry)(line)),
    Stream.runForEach((entry) => Queue.offer(log, entry)),
    Effect.forkScoped,
  )
  const ready = yield* Queue.take(log)
  return { client, sessionID, port: ready.port ?? 0, next: Queue.take(log), logged: Queue.clear(log) }
})

export const startEmulatorHub = Effect.fnUntraced(function* (
  options: { readonly sessionID?: Session.ID; readonly serial?: string } = {},
) {
  const consolePort = yield* freePort
  const serial = options.serial ?? `emulator-${consolePort}`
  const hub = yield* startHub(
    { HUB_CONSOLE_PORT: String(consolePort), ...(options.serial && { HUB_SERIAL: options.serial }) },
    options.sessionID ?? Session.ID.create(),
  )
  return { ...hub, device: { platform: "android", id: serial } as const }
})

export const attach = (
  hub: Pick<Effect.Success<ReturnType<typeof startHub>>, "client" | "sessionID" | "port">,
  input: {
    readonly device?: PreviewDevice.Reference
    readonly mayUseRunningDevice?: boolean
    readonly onlyRunning?: boolean
  },
) =>
  hub.client["preview.attach"]({
    sessionID: hub.sessionID,
    port: hub.port,
    directory: "/nowhere",
    path: "/",
    waitMs: 0,
    ...input,
  })

export const hand = Effect.gen(function* () {
  return { url: new URL(yield* TestHand.url), token: yield* TestServer.token() }
})

export const people = [
  { id: "usr_alex", name: "Alex" },
  { id: "usr_sam", name: "Sam" },
] as const

export const shown = Effect.fnUntraced(function* (options: { readonly app?: string } = {}) {
  const hub = yield* startEmulatorHub()
  const run = yield* attach(hub, { device: { ...hub.device, ...options } })
  const grants = people.map((person) => ({ id: Preview.GrantID.create(), forMs: 60_000, person }))
  yield* hub.client["preview.lease"]({ runID: run.runID, grants })
  const [alex, sam] = grants
  if (!alex || !sam) return yield* Effect.die(new Error("Two people look"))
  return { ...hub, runID: run.runID, model: run.model, hand: yield* hand, grants, alex, sam }
})

type Shown = Effect.Success<ReturnType<typeof shown>>

const decodeMessage = Schema.decodeUnknownEffect(Schema.fromJsonString(PreviewDevice.ToViewer))

export const watch = Effect.fnUntraced(function* (
  view: Pick<Shown, "hand" | "runID">,
  grantID: Preview.GrantID,
  path: string = PreviewDevice.path,
) {
  const socketID = PreviewFrames.SocketID.create()
  const to = { runID: view.runID, grantID }
  const messages = yield* Queue.unbounded<PreviewDevice.ToViewer>()
  const video = yield* Queue.unbounded<PreviewDevice.VideoFrame>()
  const ended = yield* Deferred.make<PreviewFrames.Message>()
  const watching = yield* PreviewClient.open(view.hand, {
    type: "connect",
    ...to,
    socketID,
    path,
    headers: [],
    protocols: [],
  }).pipe(
    Stream.runForEach((frame) =>
      Effect.gen(function* () {
        if (frame.type === "text") yield* Queue.offer(messages, yield* decodeMessage(frame.text))
        if (frame.type === "message" && frame.message.type !== "opened") yield* Deferred.succeed(ended, frame.message)
        if (frame.type !== "bytes") return
        const decoded = PreviewDevice.decodeVideo(Uint8Array.from(frame.bytes).buffer)
        if (decoded) yield* Queue.offer(video, decoded)
      }),
    ),
    Effect.forkScoped,
  )
  const send = (...sent: ReadonlyArray<PreviewDevice.FromViewer>) =>
    PreviewClient.open(
      view.hand,
      { type: "send", ...to, socketID },
      Buffer.concat(sent.map((message) => PreviewFrames.text(JSON.stringify(message)))),
    ).pipe(Stream.runCollect)
  const nextControl = Queue.take(messages).pipe(
    Effect.repeat({ until: (message) => message.type === "control" }),
    Effect.map((message) => message.control),
  )
  const nextOffers = Queue.take(messages).pipe(
    Effect.flatMap((message) => (message.type === "offers" ? Effect.succeed(message) : Effect.fail("another message"))),
    Effect.eventually,
  )
  const input = (turn: number, ...inputs: ReadonlyArray<PreviewDevice.Input>) =>
    send(...inputs.map((each) => ({ type: "input", turn, input: each }) as const))
  return {
    send,
    input,
    nextControl,
    nextOffers,
    next: Queue.take(messages),
    nextFrame: Queue.take(video),
    ended: Deferred.await(ended),
    leave: Fiber.interrupt(watching),
  }
})

export const touch = (phase: "down" | "move" | "up", x: number, y = 0.5) =>
  ({ type: "touch", phase, points: [{ x, y }] }) as const

export const touched = (action: string, x: number) => ({ input: { type: "touch", action, x, y: 0.5, record: false } })

export * as DeviceHub from "./device-hub.js"

import type { PreviewDevice } from "@ren/schema/preview-device"
import { Data, Duration, Effect, Option, Schema, Stream } from "effect"
import type { Computer } from "./computer.js"

export const answerWithin = Duration.seconds(15)

export const restartWithin = Duration.seconds(60)

export class Failed extends Data.TaggedError("DeviceHub.Failed")<{ readonly message: string }> {}

export const noVideo = new Failed({ message: "The device sends no picture." })

export const noTree = new Failed({ message: "The device did not say what its screen shows. Try again in a moment." })

export type Gesture = Exclude<PreviewDevice.Input, PreviewDevice.Command>

export interface Offered {
  readonly offers: ReadonlyArray<PreviewDevice.Offer>
  readonly appearance: PreviewDevice.Appearance | null
}

export interface Tools {
  readonly adb: Effect.Effect<string>
  readonly run: (...command: ReadonlyArray<string>) => Effect.Effect<Computer.Output>
}

export interface InputLine {
  readonly send: (gesture: Gesture) => void
  readonly reload: Effect.Effect<void>
  readonly rotate: Effect.Effect<void, Failed>
  readonly close: () => void
}

export interface Device {
  readonly video: Stream.Stream<PreviewDevice.VideoFrame, Failed>
  readonly turned: Effect.Effect<PreviewDevice.Turned | null, Failed>
  readonly tree: Effect.Effect<PreviewDevice.Tree, Failed>
  readonly canType: (text: string) => boolean
  readonly openInput: (onLost: () => void) => InputLine
  readonly start: Effect.Effect<void, Failed>
  readonly restart: Effect.Effect<void, Failed>
  readonly offered: Effect.Effect<Offered>
  readonly restartApp: (app: string) => Effect.Effect<void, Failed>
  readonly setAppearance: (appearance: PreviewDevice.Appearance) => Effect.Effect<void, Failed>
  readonly openLink: (url: string) => Effect.Effect<void, Failed>
  readonly shake: Effect.Effect<void, Failed>
  readonly shutDown: Effect.Effect<void, Failed>
}

const Listed = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  version: Schema.String,
  booted: Schema.Boolean,
  physical: Schema.Boolean,
})

const Devices = Schema.Struct({ simulators: Schema.Array(Listed), emulators: Schema.Array(Listed) })

export const Done = Schema.Struct({ ok: Schema.Literal(true) })

export const appFailed = (app: string) =>
  new Failed({ message: `${app} did not start again. Check that it is installed.` })

export const linkFailed = new Failed({ message: "No app on this device opens this address." })

export const outputOf = (
  running: Effect.Effect<Computer.Output>,
  failure: Failed,
  within: Duration.Duration = answerWithin,
) =>
  running.pipe(
    Effect.timeoutOrElse({ duration: within, orElse: () => Effect.fail(failure) }),
    Effect.filterOrFail(
      (output) => output.exitCode === 0,
      () => failure,
    ),
    Effect.map((output) => `${output.stdout}\n${output.stderr}`),
  )

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

export const ask = <S extends Schema.Decoder<unknown>>(
  origin: string,
  path: string,
  schema: S,
  options: { readonly body?: object; readonly within?: Duration.Duration } = {},
) =>
  Effect.tryPromise({
    try: async (signal) => {
      const response = await fetch(`${origin}${path}`, {
        method: options.body ? "POST" : "GET",
        headers: { origin, ...(options.body && { "content-type": "application/json" }) },
        ...(options.body && { body: JSON.stringify(options.body) }),
        redirect: "error",
        signal,
      })
      if (!response.ok) throw new Error(`it answered ${response.status}`)
      const answer: unknown = await response.json()
      return answer
    },
    catch: (error) => new Failed({ message: `Expo Device Hub did not do this: ${messageOf(error)}.` }),
  }).pipe(
    Effect.timeoutOrElse({
      duration: options.within ?? answerWithin,
      orElse: () => Effect.fail(new Failed({ message: "Expo Device Hub took too long to answer." })),
    }),
    Effect.flatMap((body) =>
      Schema.decodeUnknownEffect(schema)(body).pipe(
        Effect.mapError(() => new Failed({ message: "Ren can’t read what Expo Device Hub answered." })),
      ),
    ),
  )

export const receive = (origin: string, path: string, failure: Failed) =>
  Stream.unwrap(
    Effect.gen(function* () {
      const controller = yield* Effect.acquireRelease(
        Effect.sync(() => new AbortController()),
        (aborting) => Effect.sync(() => aborting.abort()),
      )
      const response = yield* Effect.tryPromise({
        try: () => fetch(`${origin}${path}`, { headers: { origin }, redirect: "error", signal: controller.signal }),
        catch: () => failure,
      })
      const body = response.body
      if (!response.ok || !body) return yield* failure
      return Stream.fromReadableStream<Uint8Array, Failed>({ evaluate: () => body, onError: () => failure })
    }),
  )

export const find = Effect.fn("DeviceHub.find")(function* (origin: string, device: PreviewDevice.Reference) {
  const devices = yield* ask(origin, "/api/devices", Devices)
  const listed = device.platform === "android" ? devices.emulators : devices.simulators
  return Option.fromUndefinedOr(listed.find((each) => each.id === device.id && !each.physical))
})

export const socketOf = (origin: string, path: string) => {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Bun takes headers here; the DOM types do not know them
  const webSocket = new WebSocket(`${origin.replace(/^http/u, "ws")}${path}`, { headers: { origin } } as never)
  webSocket.binaryType = "arraybuffer"
  return webSocket
}

export const openLine = (
  webSocket: WebSocket,
  options: { readonly isAdmitted: (message: unknown) => boolean; readonly onLost: () => void },
) => {
  const waiting: Array<string | Uint8Array<ArrayBuffer>> = []
  let state: "waiting" | "ready" | "closed" = "waiting"
  const admit = (message: unknown) => {
    if (state !== "waiting" || !options.isAdmitted(message)) return
    state = "ready"
    for (const each of waiting.splice(0)) webSocket.send(each)
  }
  webSocket.addEventListener("open", () => admit(undefined))
  webSocket.addEventListener("message", (event) => admit(event.data))
  webSocket.addEventListener("close", () => {
    if (state === "closed") return
    state = "closed"
    options.onLost()
  })
  return {
    send: (message: string | Uint8Array<ArrayBuffer>) => {
      if (state === "ready") webSocket.send(message)
      if (state === "waiting") waiting.push(message)
    },
    close: () => {
      state = "closed"
      webSocket.close()
    },
  }
}

export const unit = (value: number) => Math.min(1, Math.max(0, value))

export const cut = (words: string, maximumLength: number) =>
  words.replaceAll(/\s+/gu, " ").trim().slice(0, maximumLength)

const roles = [
  { pattern: /edit|autocomplete|text ?field|text ?area|search ?field/iu, role: "textbox" },
  { pattern: /radio/iu, role: "radio" },
  { pattern: /check ?box/iu, role: "checkbox" },
  { pattern: /switch|toggle/iu, role: "switch" },
  { pattern: /button/iu, role: "button" },
  { pattern: /image|icon/iu, role: "img" },
  { pattern: /text|label/iu, role: "text" },
  { pattern: /layout|group|application|window|other|^view$/iu, role: "group" },
]

const plainRole = (role: string) => roles.find((each) => each.pattern.test(role))?.role ?? cut(role.toLowerCase(), 60)

export const elementOf = (
  found: { readonly role: string; readonly label: string; readonly stableId: string },
  edges: { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number },
  screen: { readonly width: number; readonly height: number },
): ReadonlyArray<PreviewDevice.Element> => {
  const left = unit(edges.left / screen.width)
  const top = unit(edges.top / screen.height)
  const width = unit(edges.right / screen.width) - left
  const height = unit(edges.bottom / screen.height) - top
  const stableId = cut(found.stableId, 120)
  return width > 0 && height > 0
    ? [
        {
          role: plainRole(found.role),
          label: cut(found.label, 120),
          ...(stableId && { stableId }),
          frame: { x: left, y: top, width, height },
        },
      ]
    : []
}

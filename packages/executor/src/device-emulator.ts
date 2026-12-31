export * as DeviceEmulator from "./device-emulator.js"

import type { PreviewDevice } from "@ren/schema/preview-device"
import { Cause, Duration, Effect, Option, Queue, Schema, Stream } from "effect"
import { DeviceHub } from "./device-hub.js"
import { DeviceKeys } from "./device-keys.js"

const scrollLastsMs = 120

const shakeCount = 12

const shakeLasts = Duration.millis(80)

const shakeForce = 25

const restFrom = /acceleration\s*=\s*(-?[\d.e+-]+:-?[\d.e+-]+:-?[\d.e+-]+)/iu

const noShake = new DeviceHub.Failed({ message: "The emulator did not shake." })

const noAnswer = new DeviceHub.Failed({ message: "adb did not reach the emulator." })

const Night = Schema.Struct({ ok: Schema.Literal(true), night: Schema.String })

const appearances = new Map<string, PreviewDevice.Appearance>([
  ["yes", "dark"],
  ["no", "light"],
])

// oxlint-disable-next-line ren/no-comments -- adb hands its arguments to a shell on the emulator, as one line.
const quoted = (word: string) => `'${word.replaceAll("'", String.raw`'\''`)}'`

const Pose = Schema.Struct({ pose: Schema.optional(Schema.NullOr(Schema.String)) })

const Snapshot = Schema.Struct({
  screen: Schema.Struct({ width: Schema.Finite, height: Schema.Finite }),
  nodes: Schema.Array(
    Schema.Struct({
      text: Schema.String,
      contentDescription: Schema.String,
      resourceId: Schema.String,
      className: Schema.String,
      packageName: Schema.optional(Schema.String),
      bounds: Schema.Struct({
        left: Schema.Finite,
        top: Schema.Finite,
        right: Schema.Finite,
        bottom: Schema.Finite,
      }),
    }),
  ),
})

const videoOf = (webSocket: () => WebSocket) =>
  Stream.callback<PreviewDevice.VideoFrame, DeviceHub.Failed>((queue) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        const opened = webSocket()
        opened.addEventListener("message", (event) => {
          const frame = frameOf(event.data)
          if (frame) Queue.offerUnsafe(queue, frame)
        })
        opened.addEventListener("close", () => Queue.failCauseUnsafe(queue, Cause.fail(DeviceHub.noVideo)))
        return opened
      }),
      (opened) => Effect.sync(() => opened.close()),
    ),
  )

const semuHeaderBytes = 16
const semuMagic = 0x53454d55

const frameOf = (data: unknown): PreviewDevice.VideoFrame | undefined => {
  if (!(data instanceof ArrayBuffer) || data.byteLength <= semuHeaderBytes) return undefined
  const view = new DataView(data)
  if (view.getUint32(0) !== semuMagic) return undefined
  return {
    kind: view.getUint8(5) & 1 ? "key" : "delta",
    timestampUs: Number(view.getBigUint64(8)),
    bytes: new Uint8Array(data, semuHeaderBytes),
  }
}

export const open = (origin: string, id: string, tools: DeviceHub.Tools): DeviceHub.Device => {
  const root = "/vendor/serve-emu"
  const device = `device=${id}`
  const adb = (...words: ReadonlyArray<string>) =>
    Effect.flatMap(tools.adb, (program) => tools.run(program, "-s", id, ...words))
  const sensor = (...words: ReadonlyArray<string>) => DeviceHub.outputOf(adb("emu", "sensor", ...words), noShake)
  const rest = sensor("get", "acceleration").pipe(
    Effect.flatMap((answer) => Effect.fromNullishOr(restFrom.exec(answer)?.at(1))),
    Effect.mapError(() => noShake),
  )
  const appPath = (action: "force-stop" | "launch") => `${root}/api/apps/${action}?${device}`
  return {
    video: videoOf(() => DeviceHub.socketOf(origin, `${root}/ws?frame-meta=1&${device}`)),
    turned: Effect.succeed(null),
    tree: DeviceHub.ask(origin, `${root}/api/accessibility?${device}`, Snapshot).pipe(
      Effect.map((found) => ({
        screen: DeviceHub.cut(
          found.nodes.find((node) => node.packageName && node.packageName !== "com.android.systemui")?.packageName ??
            "",
          200,
        ),
        elements: found.nodes.flatMap((node) => {
          const role = node.className.split(".").at(-1) ?? ""
          const label = node.contentDescription || (/edit|autocomplete/iu.test(role) ? "" : node.text)
          return DeviceHub.elementOf({ role, label, stableId: node.resourceId }, node.bounds, found.screen)
        }),
      })),
    ),
    canType: () => true,
    openInput: (onLost) => {
      const line = DeviceHub.openLine(DeviceHub.socketOf(origin, `${root}/ws?video=0&${device}`), {
        isAdmitted: () => true,
        onLost,
      })
      const tell = (message: object) => line.send(JSON.stringify({ ...message, ack: false, record: false }))
      let fingerCount = 0
      const press = (key: string) => {
        if (key === "Escape") return tell({ type: "back" })
        const keycode = DeviceKeys.emulatorKeycode(key)
        if (keycode) return tell({ type: "key", keycode })
        if (DeviceKeys.isTyped(key)) tell({ type: "text", text: key })
      }
      return {
        close: line.close,
        reload: Effect.sync(() => tell({ type: "key", keycode: DeviceKeys.emulatorReloadKeycode })),
        rotate: DeviceHub.ask(origin, `${root}/api?${device}`, Pose).pipe(
          Effect.flatMap((found) =>
            DeviceHub.ask(origin, `${root}/api/orientation?${device}`, DeviceHub.Done, {
              body: { orientation: found.pose?.startsWith("landscape") ? "portrait" : "landscape" },
            }),
          ),
          Effect.asVoid,
        ),
        send: (gesture) => {
          switch (gesture.type) {
            case "touch":
              for (const [pointerId, point] of gesture.points.entries())
                if (gesture.phase !== "down" || pointerId >= fingerCount)
                  tell({ type: "touch", action: gesture.phase, x: point.x, y: point.y, pointerId })
              if (gesture.phase !== "move") fingerCount = gesture.phase === "down" ? gesture.points.length : 0
              return
            case "scroll":
              return tell({
                type: "swipe",
                x1: gesture.at.x,
                y1: gesture.at.y,
                x2: DeviceHub.unit(gesture.at.x - gesture.dx),
                y2: DeviceHub.unit(gesture.at.y - gesture.dy),
                durationMs: scrollLastsMs,
              })
            case "text":
              return tell({ type: "text", text: gesture.text })
            case "button":
              return tell({ type: gesture.button })
            case "key":
              return gesture.phase === "down" && press(gesture.key)
          }
        },
      }
    },
    start: Effect.void,
    restart: DeviceHub.outputOf(
      adb("reboot"),
      new DeviceHub.Failed({ message: "adb could not restart the emulator." }),
      DeviceHub.restartWithin,
    ).pipe(Effect.asVoid),
    offered: Effect.all(
      {
        night: Effect.option(DeviceHub.ask(origin, `${root}/api/uimode?${device}`, Night)),
        state: Effect.option(DeviceHub.outputOf(adb("get-state"), noAnswer)),
        rest: Effect.option(rest),
      },
      { concurrency: "unbounded" },
    ).pipe(
      Effect.map((found) => ({
        offers: [
          ...(Option.isSome(found.night) ? ["appearance" as const] : []),
          ...(Option.isSome(found.state) ? ["openLink" as const] : []),
          ...(Option.isSome(found.rest) ? ["shake" as const] : []),
        ],
        appearance: Option.match(found.night, {
          onNone: () => null,
          onSome: ({ night }) => appearances.get(night) ?? null,
        }),
      })),
    ),
    restartApp: (app) =>
      DeviceHub.ask(origin, appPath("force-stop"), DeviceHub.Done, { body: { packageName: app } }).pipe(
        Effect.andThen(DeviceHub.ask(origin, appPath("launch"), DeviceHub.Done, { body: { packageName: app } })),
        Effect.mapError(() => DeviceHub.appFailed(app)),
        Effect.asVoid,
      ),
    setAppearance: (appearance) =>
      DeviceHub.ask(origin, `${root}/api/uimode?${device}`, Night, {
        body: { night: appearance === "dark" ? "yes" : "no" },
      }).pipe(Effect.asVoid),
    openLink: (url) =>
      DeviceHub.outputOf(
        adb("shell", "am", "start", "-a", "android.intent.action.VIEW", "-d", quoted(url)),
        noAnswer,
      ).pipe(
        // oxlint-disable-next-line ren/no-comments -- `am` ends with 0 also when nothing opens the address.
        Effect.filterOrFail(
          (answer) => !/^Error/mu.test(answer),
          () => DeviceHub.linkFailed,
        ),
        Effect.asVoid,
      ),
    shake: Effect.flatMap(rest, (still) =>
      Effect.forEach(
        Array.from({ length: shakeCount }, (_, index) => (index % 2 === 0 ? shakeForce : -shakeForce)),
        (force) => sensor("set", "acceleration", `${force}:0:0`).pipe(Effect.andThen(Effect.sleep(shakeLasts))),
        { discard: true },
      ).pipe(Effect.ensuring(Effect.ignore(sensor("set", "acceleration", still)))),
    ),
    shutDown: DeviceHub.ask(origin, "/api/devices/shutdown", DeviceHub.Done, {
      body: { platform: "android", id, name: "" },
      within: DeviceHub.restartWithin,
    }).pipe(Effect.asVoid),
  }
}

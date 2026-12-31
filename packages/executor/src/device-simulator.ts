export * as DeviceSimulator from "./device-simulator.js"

import { PreviewDevice } from "@ren/schema/preview-device"
import { Duration, Effect, Option, Schema, Stream } from "effect"
import { DeviceHub } from "./device-hub.js"
import { DeviceKeys } from "./device-keys.js"

const startWithin = Duration.seconds(50)

const keyLasts = Duration.millis(30)

const maxVideoFrameBytes = 12 * 1024 * 1024

const homeEdgeFrom = 0.93

const bottomEdge = 3

const isAppearance = Schema.is(PreviewDevice.Appearance)

const noAnswer = new DeviceHub.Failed({ message: "The iOS Simulator did not answer." })

const noShake = new DeviceHub.Failed({ message: "Ren cannot shake an iOS simulator." })

const Devices = Schema.fromJsonString(
  Schema.Struct({
    devices: Schema.Record(
      Schema.String,
      Schema.Array(
        Schema.Struct({ udid: Schema.String, state: Schema.String, lastBootedAt: Schema.optional(Schema.String) }),
      ),
    ),
  }),
)

const Screen = Schema.Struct({
  width: Schema.Finite,
  height: Schema.Finite,
  orientation: Schema.optional(Schema.String),
  screenOrientation: Schema.optional(Schema.NullOr(Schema.String)),
})

const Snapshot = Schema.Struct({
  screen: Schema.Struct({ width: Schema.Finite, height: Schema.Finite }),
  elements: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      label: Schema.String,
      role: Schema.String,
      type: Schema.String,
      frame: Schema.Struct({ x: Schema.Finite, y: Schema.Finite, width: Schema.Finite, height: Schema.Finite }),
    }),
  ),
})

const tags = {
  touch: 0x03,
  button: 0x04,
  twoTouches: 0x05,
  key: 0x06,
  orientation: 0x07,
  scroll: 0x0b,
} as const

const admitted = 0x83

const phases = { down: "begin", move: "move", up: "end" } as const

const tagged = (tag: number, body: object) => Uint8Array.from([tag, ...new TextEncoder().encode(JSON.stringify(body))])

const rawPoint = (turned: PreviewDevice.Turned | null, point: PreviewDevice.Point): PreviewDevice.Point => {
  switch (turned) {
    case "landscape_left":
      return { x: point.y, y: 1 - point.x }
    case "landscape_right":
      return { x: 1 - point.y, y: point.x }
    case "portrait_upside_down":
      return { x: 1 - point.x, y: 1 - point.y }
    case null:
      return point
  }
}

const rawStep = (turned: PreviewDevice.Turned | null, step: { readonly dx: number; readonly dy: number }) => {
  switch (turned) {
    case "landscape_left":
      return { dx: step.dy, dy: -step.dx }
    case "landscape_right":
      return { dx: -step.dy, dy: step.dx }
    case "portrait_upside_down":
      return { dx: -step.dx, dy: -step.dy }
    case null:
      return { dx: step.dx, dy: step.dy }
  }
}

const orientationOf = (screen: typeof Screen.Type) => screen.screenOrientation ?? screen.orientation

const turnedOf = (screen: typeof Screen.Type): PreviewDevice.Turned | null => {
  const orientation = orientationOf(screen)
  if (orientation === "portrait_upside_down") return orientation
  if (orientation !== "landscape_left" && orientation !== "landscape_right") return null
  return screen.width > screen.height ? null : orientation
}

const videoKinds = { 1: "description", 2: "key", 3: "delta" } as const

const videoKindOf = (tag: number) => (tag === 1 || tag === 2 || tag === 3 ? videoKinds[tag] : undefined)

const envelopes = (source: Stream.Stream<Uint8Array, DeviceHub.Failed>) =>
  Stream.suspend(() => {
    let rest = Buffer.alloc(0)
    return source.pipe(
      Stream.flatMap((chunk) => {
        rest = Buffer.concat([rest, chunk])
        const frames: Array<PreviewDevice.VideoFrame> = []
        while (rest.length > 4) {
          const length = rest.readUInt32BE(0)
          if (length > maxVideoFrameBytes) return Stream.fail(DeviceHub.noVideo)
          if (rest.length < 4 + length) break
          const kind = videoKindOf(rest.readUInt8(4))
          if (kind)
            frames.push({
              kind,
              timestampUs: Math.round(performance.now() * 1000),
              bytes: rest.subarray(5, 4 + length),
            })
          rest = rest.subarray(4 + length)
        }
        return Stream.fromIterable(frames)
      }),
    )
  })

// oxlint-disable-next-line ren/no-comments -- When the simulator that runs now was turned on. It names one boot: a simulator that somebody turned off and on again has another one. None: it does not run, or this Xcode does not say it.
export const bootOf = (tools: Pick<DeviceHub.Tools, "run">, id: string) =>
  tools.run("/usr/bin/xcrun", "simctl", "list", "-j", "devices").pipe(
    Effect.flatMap((listed) => Schema.decodeEffect(Devices)(listed.stdout)),
    Effect.map((found) =>
      Option.fromUndefinedOr(
        Object.values(found.devices)
          .flat()
          .find((device) => device.udid === id && device.state === "Booted")?.lastBootedAt,
      ),
    ),
    Effect.timeoutOrElse({ duration: DeviceHub.answerWithin, orElse: () => Effect.succeedNone }),
    Effect.catch(() => Effect.succeedNone),
  )

export const open = (origin: string, id: string, tools: DeviceHub.Tools): DeviceHub.Device => {
  const simctl = (command: string, ...words: ReadonlyArray<string>) =>
    tools.run("/usr/bin/xcrun", "simctl", command, ...words)
  const root = "/vendor/serve-sim"
  const shutDown = DeviceHub.ask(origin, "/api/devices/shutdown", DeviceHub.Done, {
    body: { platform: "ios", id, name: "" },
    within: DeviceHub.restartWithin,
  }).pipe(Effect.asVoid)
  const start = DeviceHub.ask(origin, `${root}/grid/api/start`, DeviceHub.Done, {
    body: { udid: id },
    within: startWithin,
  }).pipe(Effect.asVoid)
  let turned: PreviewDevice.Turned | null = null
  const screen = DeviceHub.ask(origin, `${root}/helper/${id}/config`, Screen)
  return {
    video: envelopes(DeviceHub.receive(origin, `${root}/helper/${id}/stream.avcc`, DeviceHub.noVideo)),
    turned: screen.pipe(
      Effect.map((found) => {
        turned = turnedOf(found)
        return turned
      }),
    ),
    tree: DeviceHub.receive(origin, `${root}/ax?device=${id}`, DeviceHub.noTree).pipe(
      Stream.decodeText,
      Stream.splitLines,
      Stream.filter((line) => line.startsWith("data:")),
      Stream.runHead,
      Effect.flatMap((line) =>
        Schema.decodeUnknownEffect(Schema.fromJsonString(Snapshot))(
          Option.getOrElse(line, () => "").slice("data:".length),
        ),
      ),
      Effect.mapError(() => DeviceHub.noTree),
      Effect.timeoutOrElse({ duration: DeviceHub.answerWithin, orElse: () => Effect.fail(DeviceHub.noTree) }),
      Effect.map((found) => ({
        screen: "",
        elements: found.elements.flatMap((element) =>
          DeviceHub.elementOf(
            { role: element.role || element.type, label: element.label, stableId: "" },
            {
              left: element.frame.x,
              top: element.frame.y,
              right: element.frame.x + element.frame.width,
              bottom: element.frame.y + element.frame.height,
            },
            found.screen,
          ),
        ),
      })),
    ),
    canType: DeviceKeys.hasStrokes,
    openInput: (onLost) => {
      const line = DeviceHub.openLine(DeviceHub.socketOf(origin, `${root}/helper/ws?device=${id}`), {
        isAdmitted: (message) => message instanceof ArrayBuffer && new Uint8Array(message).at(0) === admitted,
        onLost,
      })
      const shifts = new Set<string>()
      let edge: number | undefined
      let finger: PreviewDevice.Point | undefined
      const key = (phase: "down" | "up", code: string, typed?: string) => {
        const usage = DeviceKeys.simulatorUsage(code)
        if (!usage) return
        if (code.startsWith("Shift")) shifts[phase === "down" ? "add" : "delete"](code)
        const isTyped = phase === "down" && DeviceKeys.isTyped(typed ?? "")
        line.send(
          tagged(tags.key, {
            type: phase,
            usage,
            ...(isTyped && { key: typed }),
            ...(isTyped && typed !== " " && shifts.size > 0 && { shifted: true }),
          }),
        )
      }
      const touch = (gesture: Extract<DeviceHub.Gesture, { readonly type: "touch" }>) => {
        const type = phases[gesture.phase]
        const [first, second] = gesture.points.map((point) => rawPoint(turned, point))
        if (!first) return
        if (second) {
          if (finger) line.send(tagged(tags.touch, { type: "end", x: finger.x, y: finger.y }))
          finger = undefined
          return line.send(tagged(tags.twoTouches, { type, x1: first.x, y1: first.y, x2: second.x, y2: second.y }))
        }
        finger = gesture.phase === "up" ? undefined : first
        if (gesture.phase === "down") edge = !turned && first.y >= homeEdgeFrom ? bottomEdge : undefined
        line.send(tagged(tags.touch, { type, x: first.x, y: first.y, ...(edge && { edge }) }))
      }
      const type = (text: string) => {
        for (const character of text) {
          const stroke = DeviceKeys.strokeOf(character)
          if (!stroke) continue
          if (stroke.isShifted) key("down", "ShiftLeft")
          key("down", stroke.code, character)
          key("up", stroke.code)
          if (stroke.isShifted) key("up", "ShiftLeft")
        }
      }
      return {
        close: line.close,
        reload: Effect.sync(() => {
          key("down", "MetaLeft")
          key("down", "KeyR")
        }).pipe(
          Effect.andThen(Effect.sleep(keyLasts)),
          Effect.ensuring(
            Effect.sync(() => {
              key("up", "KeyR")
              key("up", "MetaLeft")
            }),
          ),
        ),
        rotate: screen.pipe(
          Effect.map((found) =>
            line.send(
              tagged(tags.orientation, {
                orientation: orientationOf(found)?.startsWith("landscape") ? "portrait" : "landscape_left",
              }),
            ),
          ),
        ),
        send: (gesture) => {
          switch (gesture.type) {
            case "touch":
              return touch(gesture)
            case "scroll": {
              const at = rawPoint(turned, gesture.at)
              return line.send(tagged(tags.scroll, { ...rawStep(turned, gesture), x: at.x, y: at.y }))
            }
            case "button":
              return gesture.button === "home" && line.send(tagged(tags.button, { button: "home" }))
            case "key":
              return key(gesture.phase, gesture.code, gesture.key)
            case "text":
              return type(gesture.text)
          }
        },
      }
    },
    start,
    restart: shutDown.pipe(Effect.andThen(start)),
    offered: DeviceHub.outputOf(simctl("ui", id, "appearance"), noAnswer).pipe(
      Effect.map((answer): DeviceHub.Offered => {
        const appearance = answer.trim()
        return isAppearance(appearance)
          ? { offers: ["appearance", "openLink"], appearance }
          : { offers: ["openLink"], appearance: null }
      }),
      Effect.catch(() => Effect.succeed({ offers: [], appearance: null })),
    ),
    restartApp: (app) =>
      DeviceHub.outputOf(
        simctl("launch", "--terminate-running-process", id, app),
        DeviceHub.appFailed(app),
        DeviceHub.restartWithin,
      ).pipe(Effect.asVoid),
    setAppearance: (appearance) =>
      DeviceHub.outputOf(simctl("ui", id, "appearance", appearance), noAnswer).pipe(Effect.asVoid),
    openLink: (url) => DeviceHub.outputOf(simctl("openurl", id, url), DeviceHub.linkFailed).pipe(Effect.asVoid),
    shake: Effect.fail(noShake),
    shutDown,
  }
}

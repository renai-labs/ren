export * as DeviceViews from "./device-views.js"

import { PreviewFrames } from "@ren/hand-api/preview-frames"
import { PreviewDevice } from "@ren/schema/preview-device"
import { Clock, Data, Duration, Effect, Equal, Option, Queue, Schedule, Schema, Semaphore, Stream } from "effect"
import { DeviceControl } from "./device-control.js"
import type { DeviceHub } from "./device-hub.js"

const isCommand = Schema.is(PreviewDevice.Command)

const lookEvery = Duration.seconds(1)

const lookAtOffersEvery = Duration.seconds(15)

const retryEvery = Duration.seconds(1)

const catchUpEvery = Duration.millis(50)

const maxBehindBytes = 2 * 1024 * 1024

const tapLasts = Duration.millis(60)

const swipeSteps = 15

const swipeStepLasts = Duration.millis(16)

class Behind extends Data.TaggedError("DeviceViews.Behind") {}

export class Refused extends Data.TaggedError("DeviceViews.Refused")<{ readonly message: string }> {}

const cannotType = new Refused({
  message: "The simulator’s keyboard can type only the letters, digits and signs of a US keyboard.",
})

const noApp = new Refused({
  message: "Ren does not know which app this is. Call preview_show again and give the identifier of the app.",
})

export interface Person {
  readonly id: string
  readonly name: string | null
}

interface View {
  readonly party: DeviceControl.Party
  readonly tell: (message: PreviewDevice.ToViewer) => void
  seenBytes: number
}

const decodeMessage = Schema.decodeUnknownOption(Schema.fromJsonString(PreviewDevice.FromViewer))

const isStart = (input: PreviewDevice.Input) =>
  input.type === "touch" || input.type === "key" ? input.phase === "down" : true

export const make = Effect.fnUntraced(function* (device: DeviceHub.Device) {
  const scope = yield* Effect.scope
  const reading = yield* Semaphore.make(1)
  const views = new Map<PreviewDevice.PartyID, View>()
  const agent: DeviceControl.Party = {
    id: PreviewDevice.PartyID.create(),
    kind: "agent",
    personID: undefined,
    name: null,
  }
  const heldKeys = new Map<string, string>()
  let heldPoints: ReadonlyArray<PreviewDevice.Point> = []
  let line: DeviceHub.InputLine | undefined
  let turned: PreviewDevice.Turned | null = null
  let isRestarting = false
  let announced = 0
  let app: string | undefined
  let offered: DeviceHub.Offered = { offers: [], appearance: null }

  const letGo = () => {
    if (line && heldPoints.length > 0) line.send({ type: "touch", phase: "up", points: heldPoints })
    for (const [code, key] of heldKeys) line?.send({ type: "key", phase: "up", code, key })
    heldPoints = []
    heldKeys.clear()
    line?.close()
    line = undefined
  }

  const control = DeviceControl.make(letGo)

  const announce = () => {
    if (announced === control.revision()) return
    announced = control.revision()
    for (const view of views.values()) view.tell({ type: "control", control: control.seenBy(view.party) })
  }

  const tellAll = (message: PreviewDevice.ToViewer) => {
    for (const view of views.values()) view.tell(message)
  }

  const openedLine = () => {
    line ??= device.openInput(() => {
      line = undefined
      heldPoints = []
      heldKeys.clear()
      const holder = control.holder()
      if (holder) control.release(holder, Date.now())
      announce()
    })
    return line
  }

  const send = (gesture: DeviceHub.Gesture) => {
    if (gesture.type === "touch") {
      if (gesture.phase === "down" && gesture.points.length <= heldPoints.length) return
      if (gesture.phase !== "down" && gesture.points.length !== heldPoints.length) return
      heldPoints = gesture.phase === "up" ? [] : gesture.points
    }
    if (gesture.type === "key") {
      if (gesture.phase === "up" && !heldKeys.delete(gesture.code)) return
      if (gesture.phase === "down") heldKeys.set(gesture.code, gesture.key)
    }
    openedLine().send(gesture)
  }

  const look = device.turned.pipe(
    Effect.map((next) => {
      if (next === turned) return
      turned = next
      tellAll({ type: "picture", turned })
    }),
    Effect.ignore,
  )

  const offersNow = (): PreviewDevice.ToViewer => ({
    type: "offers",
    offers: [...(app ? ["restartApp" as const] : []), ...offered.offers],
    appearance: offered.appearance,
  })

  const lookAtOffers = device.offered.pipe(
    Effect.map((next) => {
      if (Equal.equals(next, offered)) return
      offered = next
      tellAll(offersNow())
    }),
  )

  const run = (command: PreviewDevice.Command): Effect.Effect<void, Refused | DeviceHub.Failed> => {
    switch (command.type) {
      case "restartApp":
        return app ? device.restartApp(app) : noApp
      case "appearance":
        return device.setAppearance(command.appearance).pipe(Effect.andThen(lookAtOffers))
      case "openLink":
        return device.openLink(command.url)
      case "shake":
        return device.shake
      case "rotate":
        return Effect.suspend(() => openedLine().rotate).pipe(Effect.andThen(look))
      case "reload":
        return Effect.suspend(() => openedLine().reload)
      case "restartDevice":
        return Effect.suspend(() => {
          isRestarting = true
          letGo()
          return device.restart
        }).pipe(
          Effect.ensuring(
            Effect.sync(() => {
              isRestarting = false
            }),
          ),
        )
    }
  }

  const receiveInput = Effect.fnUntraced(function* (
    view: View,
    message: Extract<PreviewDevice.FromViewer, { readonly type: "input" }>,
  ) {
    const input = message.input
    const now = yield* Clock.currentTimeMillis
    if (isRestarting || !control.claim(view.party, { turn: message.turn, isStart: isStart(input) }, now)) return
    announce()
    if (input.type === "text" && !device.canType(input.text))
      return view.tell({ type: "failed", message: cannotType.message })
    if (!isCommand(input)) return send(input)
    yield* run(input).pipe(
      Effect.catch((error) => Effect.sync(() => view.tell({ type: "failed", message: error.message }))),
      Effect.withErrorReporting,
      Effect.forkIn(scope),
    )
  })

  const answer = Effect.fnUntraced(function* (view: View, message: PreviewDevice.FromViewer) {
    const now = yield* Clock.currentTimeMillis
    switch (message.type) {
      case "seen":
        view.seenBytes = message.byteCount
        return
      case "input":
        return yield* receiveInput(view, message)
      case "read":
        return yield* reading.withPermit(device.tree).pipe(
          Effect.option,
          Effect.map((tree) => view.tell({ type: "tree", id: message.id, tree: Option.getOrNull(tree) })),
          Effect.withErrorReporting,
          Effect.forkIn(scope),
        )
      case "inspect":
        return control.inspect(view.party, { isOn: message.isOn }, now)
      case "take":
        return control.take(view.party, now)
      case "request":
        return control.request(view.party, now)
      case "release":
        return control.release(view.party, now)
      case "give":
        return control.give(view.party, message.to, now)
      case "decline":
        return control.decline(view.party, message.to)
    }
  })

  const play = (view: View, show: (frame: Uint8Array) => void) => {
    let sentBytes = 0
    let isConnected: boolean | undefined
    const connected = (next: boolean) => {
      if (isConnected === next) return
      isConnected = next
      view.tell({ type: "connection", isConnected })
    }
    const isBehind = () => sentBytes - view.seenBytes > maxBehindBytes
    return device.video.pipe(
      Stream.runForEach((frame) => {
        if (isBehind()) return new Behind()
        return Effect.sync(() => {
          const encoded = PreviewDevice.encodeVideo(frame)
          sentBytes += encoded.length
          connected(true)
          show(PreviewFrames.bytes(encoded))
        })
      }),
      Effect.catchTag("DeviceViews.Behind", () =>
        Effect.sync(isBehind).pipe(
          Effect.repeat({ while: (isStillBehind) => isStillBehind, schedule: Schedule.spaced(catchUpEvery) }),
          Effect.as(true),
        ),
      ),
      Effect.catch(() => Effect.succeed(false)),
      Effect.flatMap((hasCaughtUp) => {
        if (hasCaughtUp === true) return Effect.void
        connected(false)
        return Effect.sleep(retryEvery)
      }),
      Effect.forever,
    )
  }

  yield* Effect.gen(function* () {
    control.expire(yield* Clock.currentTimeMillis)
    announce()
    if (views.size > 0) yield* look
  }).pipe(Effect.repeat(Schedule.spaced(lookEvery)), Effect.withErrorReporting, Effect.forkScoped)

  yield* Effect.suspend(() => (views.size > 0 ? lookAtOffers : Effect.void)).pipe(
    Effect.repeat(Schedule.spaced(lookAtOffersEvery)),
    Effect.withErrorReporting,
    Effect.forkScoped,
  )

  yield* Effect.addFinalizer(() => Effect.sync(letGo))

  const connect = (id: PreviewDevice.PartyID, person: Person | undefined) => ({
    receive: (text: string) =>
      Effect.suspend(() => {
        const view = views.get(id)
        const message = decodeMessage(text)
        if (!view || Option.isNone(message)) return Effect.void
        return answer(view, message.value).pipe(Effect.andThen(Effect.sync(announce)))
      }),
    frames: Stream.callback<Uint8Array>((queue) =>
      Effect.gen(function* () {
        const view = yield* Effect.acquireRelease(
          Effect.sync((): View => {
            const joined: View = {
              party: { id, kind: "person", personID: person?.id, name: person?.name ?? "Another person" },
              tell: (message) => void Queue.offerUnsafe(queue, PreviewFrames.text(JSON.stringify(message))),
              seenBytes: 0,
            }
            views.set(id, joined)
            Queue.offerUnsafe(queue, PreviewFrames.message({ type: "opened", protocol: "" }))
            joined.tell({ type: "control", control: control.seenBy(joined.party) })
            joined.tell({ type: "picture", turned })
            joined.tell(offersNow())
            return joined
          }),
          (joined) =>
            Effect.map(Clock.currentTimeMillis, (now) => {
              views.delete(id)
              control.leave(joined.party, now)
              announce()
            }),
        )
        yield* lookAtOffers.pipe(Effect.withErrorReporting, Effect.forkScoped)
        yield* play(view, (frame) => void Queue.offerUnsafe(queue, frame)).pipe(
          Effect.withErrorReporting,
          Effect.forkScoped,
        )
      }),
    ),
  })

  const step = (turn: number, gesture: DeviceHub.Gesture) =>
    Effect.suspend(() => {
      if (control.turn() !== turn)
        return new Refused({ message: "Somebody took control of the device before this was done." })
      send(gesture)
      return Effect.void
    })

  const tap = Effect.fnUntraced(function* (turn: number, point: PreviewDevice.Point) {
    yield* step(turn, { type: "touch", phase: "down", points: [point] })
    yield* Effect.sleep(tapLasts)
    yield* step(turn, { type: "touch", phase: "up", points: [point] })
  })

  const swipe = Effect.fnUntraced(function* (turn: number, from: PreviewDevice.Point, to: PreviewDevice.Point) {
    yield* step(turn, { type: "touch", phase: "down", points: [from] })
    yield* Effect.forEach(
      Array.from({ length: swipeSteps }, (_, index) => (index + 1) / swipeSteps),
      (part) => {
        const point = { x: from.x + (to.x - from.x) * part, y: from.y + (to.y - from.y) * part }
        return Effect.sleep(swipeStepLasts).pipe(
          Effect.andThen(step(turn, { type: "touch", phase: "move", points: [point] })),
        )
      },
      { discard: true },
    )
    yield* step(turn, { type: "touch", phase: "up", points: [to] })
  })

  const press = Effect.fnUntraced(function* (turn: number, key: string) {
    yield* step(turn, { type: "key", phase: "down", code: key, key })
    yield* Effect.sleep(tapLasts)
    yield* step(turn, { type: "key", phase: "up", code: key, key })
  })

  const claimForAgent = Effect.gen(function* () {
    if (isRestarting) return yield* new Refused({ message: "The device restarts now. Try again in a moment." })
    if (control.isInspected())
      return yield* new Refused({
        message:
          "A person picks an element on the screen for a comment now. Go on with other work, and try again later.",
      })
    const now = yield* Clock.currentTimeMillis
    const isAllowed = control.claim(agent, { turn: control.turn(), isStart: true }, now)
    if (!isAllowed) control.request(agent, now)
    announce()
    if (isAllowed) return control.turn()
    return yield* new Refused({
      message: `${control.holder()?.name ?? "A person"} controls the device now, and sees that you ask for control. Go on with other work, and try again later.`,
    })
  })

  const perform = (
    turn: number,
    action: Exclude<PreviewDevice.Action, { readonly type: "look" | "release" }>,
  ): Effect.Effect<void, Refused | DeviceHub.Failed> => {
    if (isCommand(action)) return run(action)
    switch (action.type) {
      case "tap":
        return tap(turn, action.at)
      case "swipe":
        return swipe(turn, action.from, action.to)
      case "key":
        return press(turn, action.key)
      case "text":
        return device.canType(action.text) ? step(turn, action) : cannotType
      case "button":
        return step(turn, action)
    }
  }

  const act = Effect.fn("DeviceViews.act")(function* (action: PreviewDevice.Action) {
    if (action.type === "look") return { tree: yield* reading.withPermit(device.tree) }
    if (action.type === "release") {
      control.release(agent, yield* Clock.currentTimeMillis)
      announce()
      return {}
    }
    yield* perform(yield* claimForAgent, action)
    return {}
  })

  return {
    connect,
    act,
    setApp: (next: string | undefined) => {
      if (!next || next === app) return
      app = next
      tellAll(offersNow())
    },
  }
})

export type Interface = Effect.Success<ReturnType<typeof make>>

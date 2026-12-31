export * as Previews from "./previews.js"

import { PreviewApi } from "@ren/hand-api/preview-api"
import type { PreviewClient } from "@ren/hand-api/preview-client"
import type { PreviewFrames } from "@ren/hand-api/preview-frames"
import type { Hand } from "@ren/schema/hand"
import { Machine } from "@ren/schema/machine"
import { Preview } from "@ren/schema/preview"
import { PreviewPlatform } from "@ren/schema/preview-platform"
import { PreviewDevice } from "@ren/schema/preview-device"
import { Session } from "@ren/schema/session"
import {
  Clock,
  Context,
  Deferred,
  Duration,
  Effect,
  Layer,
  Option,
  Schema,
  Semaphore,
  type Stream,
  Struct,
} from "effect"
import { Base64Url, Hex } from "effect/encoding"
import { Brain } from "./brain.js"
import { BrainStorage } from "./brain-storage.js"
import { HandConnections } from "./hand/connections.js"
import { HandError } from "./hand/error.js"
import { PreviewAddress } from "./preview-address.js"
import { PreviewPage } from "./preview-page.js"

export const storageKey = "ren:previews"

export const viewLasts = Duration.seconds(90)

export const tabLasts = Duration.hours(1)

const openWithin = Duration.minutes(1)

const farewellWithin = Duration.seconds(3)

const restartWithin = Duration.seconds(5)

// oxlint-disable-next-line ren/no-comments -- How long an app may take to start again before Ren calls it failed without a person who asked.
const comesBackWithin = Duration.seconds(15)

const lookAgainAfter = Duration.seconds(4)

// oxlint-disable-next-line ren/no-comments -- A device that Ren cannot reach, and that is not offline, has this long to answer.
const givesUpAfter = Duration.minutes(1)

const maxPerChat = 20

const Grant = Schema.Struct({
  id: Preview.GrantID,
  secret: Schema.String.annotate({ description: "The SHA-256 of the secret that the browser holds." }),
  userID: Schema.String,
  name: Schema.optionalKey(Schema.String),
  hostOrigin: Schema.NullOr(Schema.String),
  isTab: Schema.Boolean,
  untilMs: Schema.Finite,
})
type Grant = typeof Grant.Type

const Saved = Schema.Struct({
  ...Struct.omit(Preview.Info.fields, ["viewers"]),
  port: Preview.Port,
  device: Schema.optionalKey(PreviewDevice.Reference),
  mayUseRunningDevice: Schema.optionalKey(Schema.Boolean),
  grants: Schema.Array(Grant),
  // oxlint-disable-next-line ren/no-comments -- The preview is on a machine that Ren pauses, so a check can start the machine again.
  canSleep: Schema.optionalKey(Schema.Boolean),
})
type Saved = typeof Saved.Type

const File = Schema.fromJsonString(Schema.Array(Saved))

export class NotFound extends Schema.TaggedError<NotFound>()("Previews.NotFound", { message: Schema.String }) {}

export class Refused extends Schema.TaggedError<Refused>()("Previews.Refused", { message: Schema.String }) {}

export interface Viewer {
  readonly userID: string
  readonly name?: string | undefined
  // oxlint-disable-next-line ren/no-comments -- Ren signs access to a chat for a limited time. A view in a tab does not outlast it.
  readonly accessUntilMs?: number | undefined
}

export interface View {
  readonly preview: Preview.Info
  readonly port: number
  readonly grantID: Preview.GrantID
  readonly hostOrigin: string | null
  // oxlint-disable-next-line ren/no-comments -- Ends when the access ends here, also when the hand cannot hear of it.
  readonly ended: Effect.Effect<void>
}

type Frames = Stream.Stream<PreviewFrames.Frame, PreviewClient.Unreached | HandConnections.Unavailable>

export interface Interface {
  // oxlint-disable-next-line ren/no-comments -- What the chat's device can show. It asks the device, so it can wake one that sleeps. A device that does not answer gives `unableToVerify`, never an error.
  readonly platforms: (
    sessionID: Session.ID,
    input: PreviewApi.PlatformsInput,
  ) => Effect.Effect<ReadonlyArray<PreviewPlatform.Readiness>>
  readonly list: (sessionID: Session.ID) => Effect.Effect<ReadonlyArray<Preview.Info>>
  // oxlint-disable-next-line ren/no-comments -- The list for a person. While somebody looks, Ren checks each preview that it lost by itself, in the background and once for everybody.
  readonly look: (sessionID: Session.ID) => Effect.Effect<ReadonlyArray<Preview.Info>>
  readonly show: (
    sessionID: Session.ID,
    input: {
      readonly kind: Preview.Kind
      readonly name: string
      readonly port: number
      readonly path: string
      readonly device?: PreviewDevice.Reference
      readonly mayUseRunningDevice?: boolean
    },
  ) => Effect.Effect<Preview.Info, Refused>
  readonly act: (
    sessionID: Session.ID,
    id: Preview.ID,
    action: PreviewDevice.Action,
  ) => Effect.Effect<{ readonly tree?: PreviewDevice.Tree }, NotFound | Refused>
  readonly open: (
    sessionID: Session.ID,
    id: Preview.ID,
    input: {
      readonly viewer: Viewer
      readonly path: string | undefined
      readonly isTab: boolean
      readonly hostOrigin: string | null
      readonly brainUrl: URL
    },
  ) => Effect.Effect<Preview.Opened, NotFound | Refused>
  readonly renew: (
    sessionID: Session.ID,
    id: Preview.ID,
    input: Preview.RenewInput & { readonly viewer: Viewer },
  ) => Effect.Effect<Preview.Info, NotFound>
  readonly close: (
    sessionID: Session.ID,
    id: Preview.ID,
    input: Preview.CloseInput & { readonly viewer: Viewer },
  ) => Effect.Effect<void, NotFound>
  readonly check: (sessionID: Session.ID, id: Preview.ID) => Effect.Effect<Preview.Info, NotFound>
  readonly stop: (sessionID: Session.ID, id: Preview.ID, viewer: Viewer) => Effect.Effect<Preview.Info, NotFound>
  // oxlint-disable-next-line ren/no-comments -- The chat leaves its hand. Every view ends, and no app is started again.
  readonly leave: (sessionID: Session.ID) => Effect.Effect<void>
  // oxlint-disable-next-line ren/no-comments -- Trades the code of an opened preview for the secret of its view, once.
  readonly redeem: (
    id: Preview.ID,
    code: string,
  ) => Effect.Effect<Option.Option<{ readonly token: string; readonly path: string }>>
  readonly isDevice: (id: Preview.ID) => boolean
  readonly viewOf: (id: Preview.ID, tokens: ReadonlyArray<string>) => Effect.Effect<Option.Option<View>>
  // oxlint-disable-next-line ren/no-comments -- What the app answers. A request that the hand refused before the app got it goes there once more, after the hand learned of the view again.
  readonly ask: (
    view: View,
    request: (approved: { readonly runID: Preview.RunID; readonly grantID: Preview.GrantID }) => PreviewFrames.Request,
    body?: Uint8Array | Stream.Stream<Uint8Array>,
  ) => Effect.Effect<Frames, HandConnections.Unavailable>
  readonly renewAccess: (view: View) => Effect.Effect<boolean>
  readonly noteGone: (view: View) => Effect.Effect<void>
}

export class Service extends Context.Service<Service, Interface>()("@ren/brain/Previews") {}

const kindNames = { web: "app", artifact: "app", android: "emulator", ios: "simulator" } as const

const isSameTarget = (saved: Saved, input: { readonly port: number; readonly device?: PreviewDevice.Reference }) =>
  saved.device || input.device ? saved.device?.id === input.device?.id : saved.port === input.port

const noHand = HandError.failed("noHand", "This chat has no device.")

const unverified = (detail: string, input: { readonly isWebReady: boolean }) =>
  PreviewPlatform.Name.literals.map((platform): PreviewPlatform.Readiness => {
    const isReady = platform === "web" && input.isWebReady
    return {
      platform,
      state: isReady ? "ready" : "unableToVerify",
      detail: isReady ? null : detail,
      missing: [],
    }
  })

// oxlint-disable-next-line ren/no-comments -- A template that declares a platform must bring all that the platform needs. What is missing is a problem of the template, and no work for the person in the chat.
const withTemplate = (found: ReadonlyArray<PreviewPlatform.Readiness>, template: Hand.Access["template"]) =>
  found.map((readiness): PreviewPlatform.Readiness => {
    const isBroken = readiness.state === "setupRequired" || readiness.state === "unsupported"
    if (!isBroken || !template?.platforms.includes(readiness.platform)) return readiness
    const label = PreviewPlatform.labels[readiness.platform]
    return {
      platform: readiness.platform,
      state: "unsupported",
      detail: `This is a problem of the machine template “${template.name}”: it declares ${label}, but its machine cannot show it. ${readiness.detail ?? ""} An admin must fix the template.`,
      missing: readiness.missing,
      template: template.name,
    }
  })

const digest = (secret: string) =>
  Effect.promise(async () =>
    Hex.encode(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(secret)))),
  )

const random = () => Base64Url.encode(crypto.getRandomValues(new Uint8Array(32)))

const isLive = (now: number) => (grant: Grant) => grant.untilMs > now

const endOf = (now: number, input: { readonly isTab: boolean; readonly viewer: Viewer }) =>
  Math.min(
    now + Duration.toMillis(input.isTab ? tabLasts : viewLasts),
    input.viewer.accessUntilMs ?? Number.POSITIVE_INFINITY,
  )

const grantFor = (
  now: number,
  input: { readonly viewer: Viewer; readonly isTab: boolean; readonly hostOrigin: string | null },
  secret: string,
): Grant => ({
  id: Preview.GrantID.create(),
  secret,
  userID: input.viewer.userID,
  ...(input.viewer.name && { name: input.viewer.name }),
  hostOrigin: input.isTab ? null : input.hostOrigin,
  isTab: input.isTab,
  untilMs: endOf(now, input),
})

const entranceOf = (saved: Saved) => (saved.device ? PreviewDevice.path : PreviewPage.openPath)

const infoOf = (saved: Saved, now: number): Preview.Info => ({
  ...Struct.omit(saved, ["port", "device", "mayUseRunningDevice", "grants", "canSleep"]),
  viewers: new Set(saved.grants.filter(isLive(now)).map((grant) => grant.userID)).size,
})

type Look = Pick<PreviewApi.AttachInput, "waitMs" | "onlyRunning">

const liveAs = (saved: Saved, found: PreviewApi.Attached & { readonly canSleep: boolean }): Partial<Saved> => ({
  state: "live",
  detail: null,
  ...Struct.pick(found, ["runID", "canSleep"]),
  ...(found.model && { address: found.model }),
  // oxlint-disable-next-line ren/no-comments -- The chat uses its own device, so nobody's agreement was needed. A device that a person starts later in its place needs a new one.
  ...(found.isOwnDevice && { mayUseRunningDevice: false }),
  ...(found.runID !== saved.runID && { grants: [] }),
})

// oxlint-disable-next-line ren/no-comments -- The words of the error tell the agent what to do. A person reads who has to agree.
const whyFailed = (saved: Saved, error: PreviewApi.AttachError) =>
  error.needsConsent
    ? `This chat did not start the ${kindNames[saved.kind]} that runs now. Ren may show it only if a person in this chat agrees.`
    : error.message

const isLost = (saved: Saved) => saved.state === "reconnecting" || saved.state === "offline"

// oxlint-disable-next-line ren/no-comments -- What a brain that starts again remembers, it did not check. It also does not start a paused machine for a preview that nobody watches: a person resumes that one.
const remembered = (saved: Saved, now: number): Saved => {
  if (saved.state !== "live" && saved.state !== "starting" && saved.state !== "reconnecting") return saved
  return saved.canSleep && !saved.grants.some(isLive(now))
    ? { ...saved, state: "sleeping", detail: null }
    : { ...saved, state: "reconnecting" }
}

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const info = yield* Brain.Info
    const storage = yield* BrainStorage.Service
    const connections = yield* Effect.serviceOption(HandConnections.Service)
    const scope = yield* Effect.scope
    const stored = (yield* Effect.promise(() => storage.get(storageKey))) ?? "[]"
    const startedAtMs = yield* Clock.currentTimeMillis
    const previews = new Map<Preview.ID, Saved>(
      Option.getOrElse(Schema.decodeUnknownOption(File)(stored), () => []).map((saved) => [
        saved.id,
        remembered(saved, startedAtMs),
      ]),
    )
    const codes = new Map<
      string,
      { readonly preview: Preview.ID; readonly token: string; readonly path: string; readonly untilMs: number }
    >()
    const checks = new Map<Preview.ID, Deferred.Deferred<void>>()
    const checkedAtMs = new Map<Preview.ID, number>()
    const unreachedSinceMs = new Map<Preview.ID, number>()
    const views = new Map<Preview.GrantID, Deferred.Deferred<void>>()
    const saving = yield* Semaphore.make(1)
    const leasing = yield* Semaphore.make(1)

    const save = Effect.suspend(() =>
      Effect.promise(() => storage.put(storageKey, Schema.encodeSync(File)([...previews.values()]))),
    ).pipe((write) => saving.withPermit(write), Effect.uninterruptible)

    const endView = (id: Preview.GrantID) =>
      Effect.suspend(() => {
        const ended = views.get(id)
        views.delete(id)
        return ended ? Deferred.succeed(ended, undefined) : Effect.void
      })

    const viewEnd = (id: Preview.GrantID) =>
      Effect.suspend(() => {
        const known = views.get(id) ?? Deferred.makeUnsafe<void>()
        views.set(id, known)
        return Deferred.await(known)
      })

    const change = (id: Preview.ID, next: Partial<Saved>) =>
      Effect.suspend(() => {
        const saved = previews.get(id)
        if (!saved) return Effect.void
        previews.set(id, { ...saved, ...next })
        const kept = new Set((next.grants ?? saved.grants).map((grant) => grant.id))
        const gone = saved.grants.filter((grant) => !kept.has(grant.id))
        return Effect.forEach(gone, (grant) => endView(grant.id), { discard: true }).pipe(Effect.andThen(save))
      })

    // oxlint-disable-next-line ren/no-comments -- What Ren learned of the app while a person stopped it. The stop wins.
    const learn = (id: Preview.ID, next: Partial<Saved>) =>
      Effect.suspend(() => (previews.get(id)?.state === "stopped" ? Effect.void : change(id, next)))

    const find = Effect.fnUntraced(function* (sessionID: Session.ID, id: Preview.ID) {
      const saved = previews.get(id)
      if (!saved || saved.sessionID !== sessionID)
        return yield* new NotFound({ message: "This chat has no such preview" })
      return saved
    })

    const shown = (id: Preview.ID) =>
      Effect.flatMap(Clock.currentTimeMillis, (now) => {
        const saved = previews.get(id)
        return saved ? Effect.succeed(infoOf(saved, now)) : new NotFound({ message: "This chat has no such preview" })
      })

    const connect: HandConnections.Interface["connect"] = (sessionID) =>
      Option.isSome(connections)
        ? connections.value.connect(sessionID)
        : new HandConnections.Unavailable({ sessionId: sessionID, failure: noHand })

    const lostHand = Effect.fnUntraced(function* (id: Preview.ID, failure: HandConnections.Unavailable["failure"]) {
      if (failure.code === "offline" || failure.code === "moving") {
        unreachedSinceMs.delete(id)
        // oxlint-disable-next-line ren/no-comments -- The app tells a person in its own words what to do about a device that is offline.
        return yield* failure.code === "offline"
          ? learn(id, { state: "offline", detail: null })
          : learn(id, { state: "reconnecting", detail: failure.what })
      }
      const now = yield* Clock.currentTimeMillis
      const sinceMs = unreachedSinceMs.get(id) ?? now
      const isGivenUp = failure.kind === "final" || now - sinceMs >= Duration.toMillis(givesUpAfter)
      if (isGivenUp) unreachedSinceMs.delete(id)
      else unreachedSinceMs.set(id, sinceMs)
      yield* learn(id, { state: isGivenUp ? "failed" : "reconnecting", detail: failure.what })
    })

    // oxlint-disable-next-line ren/no-comments -- An agent stops and starts its app all the time, so an app that is gone is first looked for again.
    const ended = (id: Preview.ID) =>
      Effect.suspend(() => {
        const saved = previews.get(id)
        return saved && saved.state !== "stopped"
          ? change(id, {
              state: "reconnecting",
              detail: saved.device ? `The ${kindNames[saved.kind]} no longer answers.` : "The app stopped.",
              runID: null,
              grants: [],
            })
          : Effect.void
      })

    // oxlint-disable-next-line ren/no-comments -- The hand gets every view each time, so it ends the ones that are missing, and a hand that started again learns them all.
    const lease = Effect.fnUntraced(
      function* (id: Preview.ID) {
        const now = yield* Clock.currentTimeMillis
        const saved = previews.get(id)
        if (!saved?.runID) return false
        const grants = saved.grants.filter(isLive(now))
        if (grants.length !== saved.grants.length) yield* change(id, { grants })
        const runID = saved.runID
        return yield* connect(saved.sessionID).pipe(
          Effect.flatMap((connection) =>
            connection.client["preview.lease"]({
              runID,
              grants: grants.map((grant) => {
                const forMs = Math.ceil(grant.untilMs - now)
                return saved.device
                  ? { id: grant.id, forMs, person: { id: grant.userID, name: grant.name ?? null } }
                  : { id: grant.id, forMs }
              }),
            }),
          ),
          Effect.andThen(
            Effect.suspend(() => {
              unreachedSinceMs.delete(id)
              return isLost(saved) ? learn(id, { state: "live", detail: null }) : Effect.void
            }),
          ),
          Effect.as(true),
          Effect.catch((error) => {
            if (error._tag === "PreviewRunGoneError") return ended(id).pipe(Effect.as(false))
            const failure = HandConnections.failureOf(error)
            return (failure ? lostHand(id, failure) : Effect.void).pipe(Effect.as(false))
          }),
          Effect.scoped,
        )
      },
      (granted) => leasing.withPermit(granted),
    )

    // oxlint-disable-next-line ren/no-comments -- Ren pauses the machines that it runs, and a call starts them again. It never pauses a person's own device, and the brain's own machine is on while the brain is.
    const canSleep = (connection: HandConnections.Connection) =>
      connection.canGetKeys && connection.hello.machineId !== Machine.ofBrain(info.brainId)

    const attach = Effect.fnUntraced(function* (saved: Saved, look: Look) {
      const connection = yield* connect(saved.sessionID)
      const blamed = (error: PreviewApi.AttachError) => {
        const readiness = error.readiness && withTemplate([error.readiness], connection.template).at(0)
        return readiness
          ? new PreviewApi.AttachError({ reason: error.reason, message: readiness.detail ?? error.message, readiness })
          : error
      }
      if (!connection.hello.abilities?.includes(saved.device ? Machine.Ability.devicePreview : Machine.Ability.preview))
        return yield* new PreviewApi.AttachError({
          reason: "unsupported",
          message: "Ren on this device is too old to show previews. Update it and try again.",
        })
      const attached = yield* connection.client["preview.attach"]({
        sessionID: saved.sessionID,
        port: saved.port,
        directory: connection.directory,
        path: saved.path,
        ...look,
        ...Struct.pick(saved, ["device", "mayUseRunningDevice"]),
      }).pipe(Effect.catchTag("PreviewAttachError", (error) => Effect.fail(blamed(error))))
      return { ...attached, canSleep: canSleep(connection) }
    }, Effect.scoped)

    const stopRun = (sessionID: Session.ID, runID: Preview.RunID) =>
      connect(sessionID).pipe(
        Effect.flatMap((connection) => connection.client["preview.stop"]({ runID })),
        Effect.scoped,
      )

    const recover = Effect.fnUntraced(function* (saved: Saved, look: Look) {
      const attached = yield* attach(saved, look).pipe(Effect.result)
      if (previews.get(saved.id)?.state === "stopped") {
        if (attached._tag === "Success") yield* stopRun(saved.sessionID, attached.success.runID).pipe(Effect.ignore)
        return Option.some("A person stopped this preview.")
      }
      if (attached._tag === "Success") {
        unreachedSinceMs.delete(saved.id)
        yield* change(saved.id, liveAs(saved, attached.success))
        return Option.none<string>()
      }
      const error = attached.failure
      // oxlint-disable-next-line ren/no-comments -- The agent shows the app again meanwhile. What it finds counts, not this older look.
      if (previews.get(saved.id)?.presentedAtMs !== saved.presentedAtMs) return Option.some(error.message)
      if (error._tag === "PreviewAttachError") {
        unreachedSinceMs.delete(saved.id)
        yield* change(saved.id, { state: "failed", detail: whyFailed(saved, error), runID: null, grants: [] })
        return Option.some(error.message)
      }
      const failure = HandConnections.failureOf(error)
      if (failure) yield* lostHand(saved.id, failure)
      return Option.some(failure?.what ?? error.message)
    })

    // oxlint-disable-next-line ren/no-comments -- One look at the app for everybody who asks meanwhile.
    const checkOnce = Effect.fnUntraced(function* (saved: Saved, look: Look) {
      const running = checks.get(saved.id)
      if (running) return yield* Deferred.await(running)
      const done = Deferred.makeUnsafe<void>()
      checks.set(saved.id, done)
      yield* recover(saved, look).pipe(
        Effect.ensuring(
          Effect.flatMap(Clock.currentTimeMillis, (now) => {
            checks.delete(saved.id)
            checkedAtMs.set(saved.id, now)
            return Deferred.succeed(done, undefined)
          }),
        ),
      )
    })

    const list = (sessionID: Session.ID) =>
      Effect.map(Clock.currentTimeMillis, (now) =>
        [...previews.values()].filter((saved) => saved.sessionID === sessionID).map((saved) => infoOf(saved, now)),
      )

    const checkLost = Effect.fnUntraced(function* (sessionID: Session.ID) {
      const now = yield* Clock.currentTimeMillis
      const isDue = (saved: Saved) =>
        saved.sessionID === sessionID &&
        isLost(saved) &&
        !checks.has(saved.id) &&
        now - (checkedAtMs.get(saved.id) ?? 0) >= Duration.toMillis(lookAgainAfter)
      yield* Effect.forEach(
        [...previews.values()].filter(isDue),
        (saved) =>
          checkOnce(saved, { waitMs: Duration.toMillis(comesBackWithin), onlyRunning: true }).pipe(
            Effect.withErrorReporting,
            Effect.forkIn(scope),
          ),
        { discard: true },
      )
    })

    const keepAwake = (sessionID: Session.ID) =>
      Effect.scoped(
        Effect.flatMap(connect(sessionID), (connection) =>
          connection.abilities?.includes(Machine.Ability.awake)
            ? connection.client["awake.hold"]({ forMs: Duration.toMillis(viewLasts) })
            : Effect.void,
        ),
      ).pipe(Effect.ignore)

    const grantOf = Effect.fnUntraced(function* (
      sessionID: Session.ID,
      id: Preview.ID,
      input: { readonly grantID: Preview.GrantID; readonly viewer: Viewer },
    ) {
      const saved = yield* find(sessionID, id)
      const now = yield* Clock.currentTimeMillis
      const grant = saved.grants.find((each) => each.id === input.grantID)
      if (!grant || !isLive(now)(grant) || grant.userID !== input.viewer.userID)
        return yield* new NotFound({ message: "This view of the preview ended" })
      return { saved, grant, now }
    })

    const removeOldest = (sessionID: Session.ID) => {
      const own = [...previews.values()].filter((saved) => saved.sessionID === sessionID)
      for (const saved of own.filter((each) => each.state === "stopped" || each.state === "failed")) {
        if (own.length < maxPerChat) return
        previews.delete(saved.id)
        own.splice(own.indexOf(saved), 1)
      }
    }

    return Service.of({
      platforms: Effect.fn("Previews.platforms")(
        function* (sessionID, input) {
          const connection = yield* connect(sessionID)
          const abilities = connection.hello.abilities ?? []
          if (abilities.includes(Machine.Ability.previewPlatforms))
            return withTemplate(yield* connection.client["preview.platforms"](input), connection.template)
          return unverified("Ren on this device is too old to check this. Update Ren on the device and try again.", {
            isWebReady: abilities.includes(Machine.Ability.preview),
          })
        },
        Effect.scoped,
        Effect.catch((error) =>
          Effect.succeed(
            unverified(HandConnections.failureOf(error)?.what ?? "The device did not answer.", { isWebReady: false }),
          ),
        ),
      ),
      list,
      look: (sessionID) => Effect.andThen(checkLost(sessionID), list(sessionID)),
      show: Effect.fn("Previews.show")(function* (sessionID, input) {
        const now = yield* Clock.currentTimeMillis
        const known = [...previews.values()].find(
          (saved) => saved.sessionID === sessionID && isSameTarget(saved, input),
        )
        if (!known) removeOldest(sessionID)
        const saved: Saved = {
          id: Preview.ID.create(),
          createdAtMs: now,
          runID: null,
          grants: [],
          ...known,
          sessionID,
          ...input,
          ...(input.device && {
            device: Struct.assign(known?.device?.platform === input.device.platform ? known.device : {}, input.device),
          }),
          address: input.device ? (known?.address ?? input.device.id) : `localhost:${input.port}`,
          state: known?.state === "live" ? "live" : "starting",
          detail: null,
          presentedAtMs: now,
        }
        previews.set(saved.id, saved)
        yield* save
        const failed = yield* recover(saved, { waitMs: PreviewApi.maxWaitMs }).pipe(
          // oxlint-disable-next-line ren/no-comments -- A turn that a person stops ends this wait. Whoever looks next finds out whether the app started.
          Effect.onInterrupt(() => learn(saved.id, { state: "reconnecting" })),
        )
        if (Option.isSome(failed)) return yield* new Refused({ message: failed.value })
        return yield* shown(saved.id).pipe(Effect.orDie)
      }),
      act: Effect.fn("Previews.act")(function* (sessionID, id, action) {
        const saved = yield* find(sessionID, id)
        const runID = saved.runID
        if (!saved.device || !runID)
          return yield* new Refused({ message: "This preview shows no device now. Show it again with preview_show." })
        return yield* connect(sessionID).pipe(
          Effect.flatMap((connection) => connection.client["preview.act"]({ runID, action })),
          Effect.scoped,
          Effect.catchTag("PreviewRunGoneError", (error) => Effect.andThen(ended(id), Effect.fail(error))),
          Effect.mapError(
            (error) =>
              new Refused({
                message:
                  error._tag === "PreviewActError"
                    ? error.message
                    : (HandConnections.failureOf(error)?.what ?? "The device of this preview no longer answers."),
              }),
          ),
        )
      }),
      isDevice: (id) => Boolean(previews.get(id)?.device),
      open: Effect.fn("Previews.open")(function* (sessionID, id, input) {
        const saved = yield* find(sessionID, id)
        if (saved.device && input.isTab)
          return yield* new Refused({ message: "Ren shows an emulator or a simulator only inside the chat." })
        const origin = PreviewAddress.originOf(info.vars.REN_PREVIEW_URL, input.brainUrl, {
          preview: id,
          brain: info.brainId,
        })
        if (Option.isNone(origin))
          return yield* new Refused({ message: "This deployment of Ren has no address for previews." })
        const runID = saved.runID
        if (saved.state !== "live" || !runID) return yield* new Refused({ message: "This preview is not live now." })
        const now = yield* Clock.currentTimeMillis
        const secret = random()
        const grant = grantFor(now, input, yield* digest(secret))
        yield* change(id, { grants: [...(previews.get(id)?.grants ?? []), grant] })
        if (!(yield* lease(id))) return yield* new Refused({ message: "This preview is not live now." })
        for (const [code, waiting] of codes) if (waiting.untilMs <= now) codes.delete(code)
        const code = random()
        codes.set(code, {
          preview: id,
          token: `${grant.id}.${secret}`,
          path: input.path ?? saved.path,
          untilMs: now + Duration.toMillis(openWithin),
        })
        return {
          url: `${origin.value}${entranceOf(saved)}?code=${code}`,
          origin: origin.value,
          grantID: grant.id,
          runID,
          expiresAtMs: grant.untilMs,
        }
      }),
      renew: Effect.fn("Previews.renew")(function* (sessionID, id, input) {
        const { saved, grant, now } = yield* grantOf(sessionID, id, input)
        const untilMs = Math.max(grant.untilMs, now + Duration.toMillis(viewLasts))
        yield* change(id, {
          grants: saved.grants.map((each) => (each.id === grant.id ? Struct.assign(each, { untilMs }) : each)),
        })
        yield* lease(id)
        if (input.isVisible) yield* keepAwake(sessionID)
        return yield* shown(id)
      }),
      close: Effect.fn("Previews.close")(function* (sessionID, id, input) {
        const { saved, grant } = yield* grantOf(sessionID, id, input)
        yield* change(id, { grants: saved.grants.filter((each) => each.id !== grant.id) })
        yield* lease(id)
      }),
      check: Effect.fn("Previews.check")(function* (sessionID, id) {
        const saved = yield* find(sessionID, id)
        if (saved.state === "stopped") return yield* shown(id)
        if (saved.state !== "live" && !checks.has(id)) yield* change(id, { state: "reconnecting" })
        yield* checkOnce(saved, { waitMs: Duration.toMillis(restartWithin) })
        return yield* shown(id)
      }),
      stop: Effect.fn("Previews.stop")(function* (sessionID, id, viewer) {
        const saved = yield* find(sessionID, id)
        if (saved.state === "stopped") return yield* shown(id)
        const by = viewer.name ? `Stopped by ${viewer.name}.` : "Stopped."
        yield* change(id, { state: "stopped", detail: by, runID: null, grants: [] })
        const runID = saved.runID
        if (runID)
          yield* stopRun(sessionID, runID).pipe(
            Effect.flatMap(({ hasStoppedApp, hasStoppedDevice }) =>
              (hasStoppedDevice ?? hasStoppedApp)
                ? Effect.void
                : change(id, {
                    detail: `${by} The ${kindNames[saved.kind]} still runs: this chat did not start it.`,
                  }),
            ),
            Effect.catchTag("PreviewRunGoneError", () => Effect.void),
            Effect.catch(() =>
              change(id, { detail: `${by} The device did not answer, so the ${kindNames[saved.kind]} can still run.` }),
            ),
          )
        return yield* shown(id)
      }),
      leave: Effect.fn("Previews.leave")(function* (sessionID) {
        const own = [...previews.values()].filter((saved) => saved.sessionID === sessionID && saved.state !== "stopped")
        yield* Effect.forEach(
          own,
          Effect.fnUntraced(function* (saved) {
            const runID = saved.runID
            yield* change(saved.id, {
              state: "reconnecting",
              detail: "This chat moves to another device.",
              runID: null,
              grants: [],
            })
            if (!runID) return
            yield* connect(sessionID).pipe(
              Effect.flatMap((connection) => connection.client["preview.lease"]({ runID, grants: [] })),
              Effect.scoped,
              Effect.timeout(farewellWithin),
              Effect.ignore,
            )
          }),
          { concurrency: "unbounded", discard: true },
        )
      }),
      redeem: Effect.fnUntraced(function* (id, code) {
        const now = yield* Clock.currentTimeMillis
        const found = codes.get(code)
        codes.delete(code)
        return found?.preview === id && found.untilMs > now
          ? Option.some(Struct.pick(found, ["token", "path"]))
          : Option.none()
      }),
      viewOf: Effect.fnUntraced(function* (id, tokens) {
        const saved = previews.get(id)
        if (!saved?.runID || tokens.length === 0) return Option.none()
        const now = yield* Clock.currentTimeMillis
        const secrets = new Map(
          yield* Effect.forEach(tokens, (token) => {
            const [grantID = "", secret = ""] = token.split(".")
            return Effect.map(digest(secret), (hash) => [grantID, hash] as const)
          }),
        )
        const grant = saved.grants.find((each) => isLive(now)(each) && secrets.get(each.id) === each.secret)
        return grant
          ? Option.some({
              preview: infoOf(saved, now),
              port: saved.port,
              grantID: grant.id,
              hostOrigin: grant.hostOrigin,
              ended: viewEnd(grant.id),
            })
          : Option.none()
      }),
      ask: Effect.fnUntraced(function* (view, request, body) {
        const connection = yield* connect(view.preview.sessionID)
        const runID = view.preview.runID
        if (!runID) return yield* Effect.die(new Error("A view has a run"))
        return connection.preview(request({ runID, grantID: view.grantID }), body)
      }, Effect.scoped),
      renewAccess: (view) => lease(view.preview.id),
      noteGone: (view) =>
        Effect.suspend(() =>
          previews.get(view.preview.id)?.runID === view.preview.runID ? ended(view.preview.id) : Effect.void,
        ),
    })
  }),
)

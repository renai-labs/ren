export * as SessionState from "./session-state.js"

import type { SessionHandInfo } from "@ren/client"
import { type Line, type Live, order } from "@ren/schema/session-state"
import { DateTime, Match } from "effect"
import type { ChatSession } from "./chat-session.js"

const longAfter = 30_000

const failedAfter = 10 * 60_000

const reconnectingAfter = 10_000

const unsavedAfter = 10 * 60_000

export interface Input {
  readonly boot: ChatSession.Boot | undefined
  readonly hand?: SessionHandInfo | undefined
  readonly live?: Live | undefined
  // oxlint-disable-next-line ren/no-comments -- Null while the event stream is open, or was never open.
  readonly connection?: ChatSession.Reconnecting | null | undefined
  // oxlint-disable-next-line ren/no-comments -- Why the chat's history does not come.
  readonly unread?: string | undefined
  // oxlint-disable-next-line ren/no-comments -- A turn runs or a message waits: only then a device that starts is a problem.
  readonly isWorking: boolean
  readonly now: number
}

const startingLine = (
  boot: Extract<ChatSession.Boot, { readonly _tag: "Starting" }>,
  now: number,
): Line | undefined => {
  if (boot.changingTo) return { state: "brainChanging", to: boot.changingTo }
  const waited = now - boot.since
  if (waited >= failedAfter)
    return { state: "startFailed", reason: `It is still starting: ${boot.phase}`, retryAt: null }
  return waited >= longAfter ? { state: "startingLong" } : undefined
}

const bootLine = (boot: ChatSession.Boot, now: number) =>
  Match.valueTags(boot, {
    Checking: (): Line | undefined => undefined,
    Ready: () => undefined,
    Starting: (starting) => startingLine(starting, now),
    Stopped: () => ({ state: "stopped" }) as const,
    Failed: (failed) =>
      failed.isPermanent
        ? ({ state: "cannotStart", reason: failed.reason } as const)
        : ({
            state: "startFailed",
            reason: failed.reason,
            retryAt: failed.retryAt ? new Date(failed.retryAt) : null,
          } as const),
  })

const handStartingLine = (since: string, now: number): Line | undefined => {
  const waited = now - Date.parse(since)
  if (waited >= failedAfter)
    return { state: "handFailed", reason: "it is still starting after 10 minutes", retryAt: null }
  return waited >= longAfter ? { state: "handStartingLong" } : undefined
}

const handLine = (info: SessionHandInfo, input: Pick<Input, "isWorking" | "now">) =>
  Match.value(info.state).pipe(
    Match.withReturnType<Line | undefined>(),
    Match.discriminatorsExhaustive("status")({
      ready: () => undefined,
      asleep: () => undefined,
      offline: (state) => ({
        state: "deviceOffline",
        name: info.name,
        since: new Date(state.since),
        isWaiting: state.isWaiting,
      }),
      removed: (state) =>
        state.reason === "type"
          ? { state: "handFailed", reason: "its device type was removed", retryAt: null }
          : { state: "deviceRemoved", name: info.name },
      failed: (state) => ({
        state: "handFailed",
        reason: state.reason,
        retryAt: state.retryAt ? new Date(state.retryAt) : null,
      }),
      capacity: (state) => (input.isWorking ? { state: "noCapacity", retryAt: new Date(state.retryAt) } : undefined),
      starting: (state) => (input.isWorking ? handStartingLine(state.since, input.now) : undefined),
    }),
  )

const reconnectingLine = (connection: ChatSession.Reconnecting, now: number): Line | undefined =>
  now - connection.since >= reconnectingAfter
    ? { state: "reconnecting", retryAt: new Date(connection.retryAt) }
    : undefined

const liveLines = (live: Live, now: number): ReadonlyArray<Line> => {
  const since = live.unsavedSince && DateTime.toDateUtc(live.unsavedSince)
  const files = live.files.flatMap((file) =>
    file.state === "failed" ? [{ path: file.path, reason: file.reason ?? "No reason was given." }] : [],
  )
  return [
    ...(since && now - since.getTime() >= unsavedAfter ? [{ state: "notSaved", since } as const] : []),
    ...(live.claude ? [{ state: "claudeFailed", retryAt: DateTime.toDateUtc(live.claude.retryAt) } as const] : []),
    ...(files.length > 0 ? [{ state: "driveFailed", files } as const] : []),
  ]
}

const copiedAtOf = (info: SessionHandInfo) => (info.checkpoint?.at ? new Date(info.checkpoint.at) : null)

const moveLine = (info: SessionHandInfo): Line | undefined => {
  if (info.move)
    return {
      state: "moving",
      name: info.move.name,
      folder: info.move.folder,
      offline: info.state.status === "offline" ? { name: info.name, copiedAt: copiedAtOf(info) } : null,
    }
  return info.failedMove
    ? { state: "moveFailed", name: info.failedMove.name, reason: info.failedMove.reason }
    : undefined
}

const copyLine = (info: SessionHandInfo): Line | undefined =>
  info.checkpoint?.failure
    ? { state: "copyFailed", name: info.name, reason: info.checkpoint.failure, copiedAt: copiedAtOf(info) }
    : undefined

export const line = (input: Input): Line | null => {
  const found = [
    input.boot && bootLine(input.boot, input.now),
    input.connection && reconnectingLine(input.connection, input.now),
    input.unread ? ({ state: "unread", reason: input.unread } as const) : undefined,
    input.hand && handLine(input.hand, input),
    input.hand && moveLine(input.hand),
    input.hand && copyLine(input.hand),
    ...(input.live ? liveLines(input.live, input.now) : []),
  ]
  const byState = new Map(found.flatMap((each) => (each ? [[each.state, each] as const] : [])))
  return order.flatMap((state) => byState.get(state) ?? []).at(0) ?? null
}

export const unreadText = (reason: string) => `Couldn’t load this chat’s messages: ${reason}.`

export interface Shown {
  readonly tone: "busy" | "warn" | "error" | "info"
  readonly text: string
  readonly detail?: string
}

export const describe = (
  shown: Line,
  options: {
    readonly now: number
    readonly timeZone?: string | undefined
    // oxlint-disable-next-line ren/no-comments -- The name of a provider; a line has only its ID.
    readonly titleOf: (provider: string) => string
  },
): Shown => {
  const format = (parts: Intl.DateTimeFormatOptions) => {
    const formatter = new Intl.DateTimeFormat("en-GB", { ...parts, timeZone: options.timeZone })
    return (date: Date | number) => formatter.format(date)
  }
  const day = format({ dateStyle: "short" })
  const clock = format({ hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
  const weekday = format({ weekday: "short" })
  const time = (date: Date) => (day(date) === day(options.now) ? clock(date) : `${weekday(date)} ${clock(date)}`)
  const again = (at: Date | null) => (at && at.getTime() > options.now ? ` Trying again at ${time(at)}.` : "")
  const reconnecting = (at: Date) => {
    const seconds = Math.ceil((at.getTime() - options.now) / 1000)
    return seconds > 0 ? `Reconnecting in ${seconds} s…` : "Reconnecting…"
  }
  return Match.value(shown).pipe(
    Match.withReturnType<Shown>(),
    Match.discriminatorsExhaustive("state")({
      cannotStart: (each) => ({ tone: "error", text: `This chat can’t start: ${each.reason}` }),
      startFailed: (each) => ({ tone: "error", text: `Couldn’t start this chat.${again(each.retryAt)}` }),
      stopped: () => ({ tone: "info", text: "This space was shut down. Send a message to start it again." }),
      startingLong: () => ({ tone: "busy", text: "Starting is taking longer than usual…" }),
      brainChanging: (each) => ({
        tone: "busy",
        text: `Switching to ${options.titleOf(each.to)}. Your messages wait here.`,
      }),
      reconnecting: (each) => ({ tone: "busy", text: reconnecting(each.retryAt) }),
      unread: (each) => ({ tone: "error", text: unreadText(each.reason) }),
      deviceOffline: (each) =>
        each.isWaiting
          ? { tone: "warn", text: `Waiting for ${each.name}`, detail: `Offline since ${time(each.since)}` }
          : { tone: "warn", text: `${each.name} offline since ${time(each.since)}` },
      deviceRemoved: (each) => ({ tone: "error", text: `This chat can no longer use ${each.name}.` }),
      handFailed: (each) => ({
        tone: "error",
        // oxlint-disable-next-line ren/no-comments -- Nothing retries a failed device by itself: the next work after this time does.
        text: `The device didn’t start: ${each.reason}.${
          each.retryAt && each.retryAt.getTime() > options.now
            ? ` The next command after ${time(each.retryAt)} tries again.`
            : ""
        }`,
      }),
      noCapacity: (each) => ({ tone: "warn", text: `No devices free.${again(each.retryAt)}` }),
      handStartingLong: () => ({ tone: "busy", text: "Starting the device is taking longer than usual…" }),
      notSaved: (each) => ({ tone: "warn", text: `Not saved since ${time(each.since)}. Ren is trying again.` }),
      moving: (each) => ({
        tone: "busy",
        text: `Moving to ${each.name}`,
        ...(each.folder && { detail: each.folder }),
        ...(each.offline && {
          detail: `${each.offline.name} is offline.${
            each.offline.copiedAt ? ` Its last copy is from ${time(each.offline.copiedAt)}.` : ""
          }`,
        }),
      }),
      moveFailed: (each) => ({ tone: "error", text: `Couldn’t move to ${each.name}.`, detail: each.reason }),
      claudeFailed: (each) => ({ tone: "error", text: `Claude couldn’t start.${again(each.retryAt)}` }),
      driveFailed: (each) => {
        const [first] = each.files
        const isOne = each.files.length === 1
        return {
          tone: "warn",
          text: `${isOne ? first?.path : `${each.files.length} files`} couldn’t be saved to the drive.`,
          detail: each.files
            .slice(0, 3)
            .map((file) => (isOne ? file.reason : `${file.path}: ${file.reason}`))
            .join(" · "),
        }
      },
      copyFailed: (each) => ({
        tone: "warn",
        text: each.copiedAt
          ? `The last copy of this chat’s files is from ${time(each.copiedAt)}.`
          : "Ren has no copy of this chat’s files.",
        detail: `Ren tries again after a later turn. The last try on ${each.name} failed: ${each.reason}`,
      }),
    }),
  )
}

import { describe, expect, test } from "bun:test"
import type { SessionHandInfo } from "@ren/client"
import { MachineProvider } from "@ren/schema/machine-provider"
import { SessionFiles } from "@ren/schema/session-files"
import { DateTime } from "effect"
import { SessionState } from "../src/session-state.js"

const now = Date.parse("2026-12-29T14:00:00.000Z")

const at = (minutes: number) => new Date(now + minutes * 60_000)

const iso = (minutes: number) => at(minutes).toISOString()

const hand = (state: SessionHandInfo["state"], rest: Partial<SessionHandInfo> = {}): SessionHandInfo => ({
  hand: { placement: "colocated" },
  name: "Studio",
  folder: null,
  state,
  move: null,
  failedMove: null,
  checkpoint: null,
  ...rest,
})

const line = (input: Partial<Parameters<typeof SessionState.line>[0]>) =>
  SessionState.line({ boot: { _tag: "Ready" }, isWorking: true, now, ...input })

const says = (input: Partial<Parameters<typeof SessionState.line>[0]>) => {
  const found = line(input)
  if (!found) return
  const shown = SessionState.describe(found, { now, timeZone: "UTC", titleOf: (id) => `the ${id} cloud` })
  return [found.state, shown.tone, shown.text, ...(shown.detail ? [shown.detail] : [])]
}

const starting = (minutes: number) => ({ _tag: "Starting" as const, phase: "booting", since: at(minutes).getTime() })

const failed = { _tag: "Failed" as const, reason: "no access to the space", retryAt: null, isPermanent: false }

const live = (unsavedMinutes: number | null) => ({
  unsavedSince: unsavedMinutes === null ? null : DateTime.makeUnsafe(at(unsavedMinutes)),
  claude: null,
  files: [],
})

describe("SessionState.line", () => {
  test("a chat that works, or that something short keeps waiting, shows nothing", () => {
    expect(line({})).toBeNull()
    expect(line({ boot: { _tag: "Checking" } })).toBeNull()
    expect(line({ boot: starting(-0.4) })).toBeNull()
    expect(line({ connection: { since: now - 9_000, retryAt: now + 2_000 } })).toBeNull()
    expect(line({ hand: hand({ status: "starting", since: iso(-0.4) }) })).toBeNull()
    expect(line({ hand: hand({ status: "asleep" }) })).toBeNull()
    expect(line({ live: live(-9) })).toBeNull()
  })

  test("a history that does not come says why, unless the connection is the reason", () => {
    const unread = "the chat did not answer"
    expect(says({ unread })).toEqual([
      "unread",
      "error",
      "Couldn’t load this chat’s messages: the chat did not answer.",
    ])
    expect(line({ unread, connection: { since: now - 10_000, retryAt: now } })?.state).toBe("reconnecting")
  })

  test("each problem has its words, and a retry time shows only while it is ahead", () => {
    expect(says({ boot: { ...failed, isPermanent: true } })).toEqual([
      "cannotStart",
      "error",
      "This chat can’t start: no access to the space",
    ])
    expect(says({ boot: { ...failed, retryAt: at(20).getTime() } })).toEqual([
      "startFailed",
      "error",
      "Couldn’t start this chat. Trying again at 14:20.",
    ])
    expect(says({ boot: { ...failed, retryAt: at(-1).getTime() } })?.at(2)).toBe("Couldn’t start this chat.")
    expect(says({ boot: { _tag: "Stopped" } })).toEqual([
      "stopped",
      "info",
      "This space was shut down. Send a message to start it again.",
    ])
    expect(says({ boot: starting(-1) })).toEqual(["startingLong", "busy", "Starting is taking longer than usual…"])
    expect(says({ boot: { ...starting(0), changingTo: MachineProvider.ID.make("e2b") } })).toEqual([
      "brainChanging",
      "busy",
      "Switching to the e2b cloud. Your messages wait here.",
    ])
    expect(says({ connection: { since: now - 10_000, retryAt: now + 7_500 } })).toEqual([
      "reconnecting",
      "busy",
      "Reconnecting in 8 s…",
    ])
    expect(says({ connection: { since: now - 10_000, retryAt: 0 } })?.at(2)).toBe("Reconnecting…")
    expect(says({ hand: hand({ status: "offline", since: "2026-12-27T22:10:00.000Z", isWaiting: false }) })).toEqual([
      "deviceOffline",
      "warn",
      "Studio offline since Sun 22:10",
    ])
    expect(says({ hand: hand({ status: "offline", since: iso(-60), isWaiting: true }) })).toEqual([
      "deviceOffline",
      "warn",
      "Waiting for Studio",
      "Offline since 13:00",
    ])
    expect(says({ hand: hand({ status: "removed", reason: "device" }) })).toEqual([
      "deviceRemoved",
      "error",
      "This chat can no longer use Studio.",
    ])
    expect(says({ hand: hand({ status: "removed", reason: "type" }) })).toEqual([
      "handFailed",
      "error",
      "The device didn’t start: its device type was removed.",
    ])
    expect(says({ hand: hand({ status: "failed", reason: "it failed 3 times in a row", retryAt: iso(20) }) })).toEqual([
      "handFailed",
      "error",
      "The device didn’t start: it failed 3 times in a row. The next command after 14:20 tries again.",
    ])
    expect(says({ hand: hand({ status: "capacity", retryAt: iso(20) }) })).toEqual([
      "noCapacity",
      "warn",
      "No devices free. Trying again at 14:20.",
    ])
    expect(says({ hand: hand({ status: "starting", since: iso(-1) }) })).toEqual([
      "handStartingLong",
      "busy",
      "Starting the device is taking longer than usual…",
    ])
    expect(says({ live: live(-10) })).toEqual(["notSaved", "warn", "Not saved since 13:50. Ren is trying again."])
    const refused = { kind: "space", path: "report.zip", state: "failed", reason: "It is too large." } as const
    const saving = { kind: "space", path: "notes.md", state: "saving", reason: null } as const
    expect(says({ live: { ...live(null), files: [saving] } })).toBeUndefined()
    expect(says({ live: { ...live(null), files: [saving, refused] } })).toEqual([
      "driveFailed",
      "warn",
      "report.zip couldn’t be saved to the drive.",
      "It is too large.",
    ])
    expect(says({ live: { ...live(null), files: [refused, { ...refused, path: "a.iso" }] } })).toEqual([
      "driveFailed",
      "warn",
      "2 files couldn’t be saved to the drive.",
      "report.zip: It is too large. · a.iso: It is too large.",
    ])
  })

  test("a move shows where the chat goes, also from a device that is offline, and why it failed", () => {
    const offline = { status: "offline", since: iso(-300), isWaiting: false } as const
    const move = {
      id: SessionFiles.MoveID.create(),
      to: { placement: "colocated" },
      name: "Space device",
      step: "unpack",
      isWaitingForDevice: false,
      canCancel: true,
      folder: "/work/chat",
    } as const
    const checkpoint = { at: iso(-301), failure: "The upload did not arrive." }
    expect(says({ hand: hand({ status: "ready" }, { move }) })).toEqual([
      "moving",
      "busy",
      "Moving to Space device",
      "/work/chat",
    ])
    expect(says({ hand: hand(offline, { move, checkpoint }) })).toEqual([
      "moving",
      "busy",
      "Moving to Space device",
      "Studio is offline. Its last copy is from 08:59.",
    ])
    expect(says({ hand: hand(offline, { move }) })?.at(3)).toBe("Studio is offline.")
    const reason = "The new device has no space for the files."
    const failedMove = { ...move, reason, canLeaveFiles: false, at: iso(-1) }
    expect(says({ hand: hand(offline, { failedMove }), isWorking: false })).toEqual([
      "moveFailed",
      "error",
      "Couldn’t move to Space device.",
      reason,
    ])
  })

  test("a copy of the files that failed shows before the person shuts the computer, and every other problem comes first", () => {
    const reason = "The upload did not arrive."
    const info = hand({ status: "ready" }, { checkpoint: { at: iso(-240), failure: reason } })
    expect(says({ hand: info, isWorking: false })).toEqual([
      "copyFailed",
      "warn",
      "The last copy of this chat’s files is from 10:00.",
      `Ren tries again after a later turn. The last try on Studio failed: ${reason}`,
    ])
    expect(says({ hand: hand({ status: "ready" }, { checkpoint: { at: null, failure: reason } }) })?.at(2)).toBe(
      "Ren has no copy of this chat’s files.",
    )
    expect(line({ hand: info, live: live(-20) })?.state).toBe("notSaved")
  })

  test("a brain or a device that still starts after 10 minutes counts as failed, so the person can retry", () => {
    expect(line({ boot: starting(-10) })).toMatchObject({ state: "startFailed", retryAt: null })
    expect(line({ hand: hand({ status: "starting", since: iso(-10) }) })).toMatchObject({ state: "handFailed" })
  })

  test("only the first problem shows, and a sleeping chat hears of its device only when a person must act", () => {
    const broken = hand({ status: "failed", reason: "it failed", retryAt: null })
    expect(line({ boot: failed, hand: broken, live: live(-20) })?.state).toBe("startFailed")
    expect(line({ hand: broken, live: live(-20) })?.state).toBe("handFailed")
    expect(line({ hand: broken, isWorking: false })?.state).toBe("handFailed")
    expect(line({ hand: hand({ status: "capacity", retryAt: iso(20) }), isWorking: false })).toBeNull()
    expect(line({ hand: hand({ status: "starting", since: iso(-1) }), isWorking: false })).toBeNull()
  })
})

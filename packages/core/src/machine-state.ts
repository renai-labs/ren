export * as MachineState from "./machine-state.js"

import type { Machine } from "@ren/schema/machine"
import type { MachineProvider } from "./machine-provider.js"

export type StopReason = "shutdown" | "move" | "replace"

export interface State {
  readonly kind: Machine.Kind
  readonly life: MachineProvider.Life<unknown, unknown>["_tag"]
  readonly phase: Machine.Phase
  readonly phaseSince: number
  readonly generation: number
  readonly attempt: number
  readonly connectionId: string | null
  readonly isBound: boolean
  readonly hasPrevious: boolean
  // oxlint-disable-next-line ren/no-comments -- A person takes work back from a kept machine, so a planned replace waits.
  readonly takesWorkBack: boolean
  readonly keepsWork: boolean
  readonly stopping: StopReason | null
  readonly stoppingSince: number | null
  readonly keepAliveUntil: number | null
  readonly unansweredSince: number | null
  readonly offlineSince: number | null
  readonly failures: number
  readonly failure: string | null
  readonly retries: number
  readonly retryAt: number | null
  readonly lostAt: number | null
}

interface Of<Tag extends string> {
  readonly _tag: Tag
  readonly generation: number
  readonly at: number
}

// oxlint-disable-next-line ren/no-comments -- Capture the attempt before a call. A wake, update retry or stronger stop can supersede it without changing the generation.
interface ResultOf<Tag extends string> extends Of<Tag> {
  readonly attempt: number
}

export type Event =
  | Of<"WorkArrived">
  | ResultOf<"Created">
  | ResultOf<"Answered">
  | (ResultOf<"NoAnswer"> & { readonly reason: string })
  // oxlint-disable-next-line ren/no-comments -- The machine stopped working while its provider says that it runs. It ends only the silence that the caller saw: an answer since then clears that one.
  | (ResultOf<"Frozen"> & { readonly unansweredSince: number })
  // oxlint-disable-next-line ren/no-comments -- The machine itself says that it cannot start, such as for a download with a wrong checksum. The next one would fail in the same way.
  | (ResultOf<"CannotStart"> & { readonly reason: string })
  // oxlint-disable-next-line ren/no-comments -- A machine with files stopped by itself after Ren started it again. The next start would mostly end in the same way.
  | (ResultOf<"Ended"> & { readonly reason: string })
  | (ResultOf<"UpdateFailed"> & { readonly reason: string })
  | (ResultOf<"Resumed"> & { readonly change: "none" | "update" | "replace" })
  | ResultOf<"Paused">
  | Of<"UpdateAsked">
  | ResultOf<"Gone">
  | (ResultOf<"NoRoom"> & { readonly retryAfterMs: number })
  | (ResultOf<"Failed"> & { readonly reason: string })
  | ResultOf<"TimeLimitReached">
  | (Of<"LineOpened" | "LineClosed"> & { readonly connectionId: string })
  | Of<"SettingsChanged">
  | (Of<"StopAsked"> & { readonly reason: Exclude<StopReason, "replace"> })
  | ResultOf<"StopEnded">
  | Of<"RetryAsked">

export type Action =
  | { readonly _tag: "Create" }
  | { readonly _tag: "Boot" }
  | { readonly _tag: "Resume" }
  | { readonly _tag: "Update" }
  | { readonly _tag: "Wake" }
  | { readonly _tag: "AskToStop"; readonly reason: "shutdown" | "move"; readonly until: number }
  | { readonly _tag: "MoveWork" }
  | { readonly _tag: "DropPrevious" }
  | { readonly _tag: "Destroy"; readonly generation: number }
  | { readonly _tag: "Erase"; readonly nextGeneration: number }
  | { readonly _tag: "RetireLogin"; readonly generation: number }
  | { readonly _tag: "KeepAlive"; readonly forMs: number }
  | { readonly _tag: "RefreshNetwork" }
  | { readonly _tag: "NoteBusyChats"; readonly reason: "move" | "replace" }
  | { readonly _tag: "InterruptChats"; readonly outcome: "interrupted" | "failed" | "shutdown" }
  | { readonly _tag: "TellChats" }
  | { readonly _tag: "Report"; readonly reason: string }

export interface Next {
  readonly state: State
  readonly actions: ReadonlyArray<Action>
}

export const limitsMs = {
  create: 120_000,
  createWithOldCopy: 600_000,
  resume: 60_000,
  update: 120_000,
  updateWithDownload: 600_000,
  silent: 300_000,
  idle: 600_000,
  busy: 1_800_000,
  relapse: 1_800_000,
  move: 300_000,
  stop: 60_000,
  moveWork: 1_800_000,
  retries: [600_000, 1_800_000, 3_600_000],
  tries: 3,
} as const

const phaseLimit: Partial<Record<Machine.Phase, number>> = {
  creating: limitsMs.create,
  booting: limitsMs.create,
  resuming: limitsMs.resume,
  waking: limitsMs.resume,
  updating: limitsMs.update,
}

export const limitOf = (state: State): number | null => {
  if (state.life === "Connected") return null
  if (state.stopping && typeof state.stoppingSince === "number") return state.stoppingSince + limitsMs.stop
  if (state.phase === "replacing") return state.phaseSince
  if (state.phase === "failed") return state.retryAt
  // oxlint-disable-next-line ren/no-comments -- An older server stores no time for a machine that waits for capacity: it is due now.
  if (state.phase === "capacity") return state.retryAt ?? state.phaseSince
  if (state.phase === "ready")
    return typeof state.unansweredSince === "number" ? state.unansweredSince + limitsMs.silent : null
  const limit = phaseLimit[state.phase]
  return limit ? state.phaseSince + limit : null
}

const isAwake = (state: State, at: number) => (state.keepAliveUntil ?? 0) > at

const unchanged = (state: State): Next => ({ state, actions: [] })

const enterPhase = (state: State, phase: Machine.Phase, at: number, change: Partial<State> = {}): State => ({
  ...state,
  phase,
  phaseSince: at,
  attempt: state.attempt + 1,
  unansweredSince: null,
  ...change,
})

const healthy = { failures: 0, failure: null, retries: 0, retryAt: null } as const

const replacing = (state: State, at: number, options = { keepsWork: false }): Next => ({
  state: enterPhase(state, "replacing", at, { keepsWork: options.keepsWork, stopping: null, stoppingSince: null }),
  actions: [],
})

export const enterReplacing = (state: State, at: number, options: { readonly movesWork: boolean }): Next => {
  if (state.phase !== "replacing") return unchanged(state)
  const generation = state.generation + 1
  const outcome = typeof state.lostAt === "number" && at - state.lostAt < limitsMs.relapse ? "failed" : "interrupted"
  const retire: ReadonlyArray<Action> = [
    { _tag: "RetireLogin", generation: state.generation },
    ...(state.keepsWork ? [] : [{ _tag: "InterruptChats", outcome } as const]),
  ]
  const change = {
    ...healthy,
    generation,
    keepsWork: false,
    keepAliveUntil: null,
    lostAt: state.keepsWork ? state.lostAt : at,
  }
  if (state.life === "OnDemand")
    return {
      state: enterPhase(state, "ready", at, change),
      actions: [...retire, { _tag: "Erase", nextGeneration: generation }],
    }
  const movesWork = state.keepsWork && options.movesWork && state.isBound && !state.hasPrevious
  return {
    state: enterPhase(state, "creating", at, {
      ...change,
      isBound: false,
      hasPrevious: state.hasPrevious || movesWork,
    }),
    actions: [
      ...retire,
      ...(movesWork ? [] : [{ _tag: "Destroy", generation: state.generation } as const]),
      { _tag: "Create" },
    ],
  }
}

// oxlint-disable-next-line ren/no-comments -- Nothing uses the machine: its generation ends, and the next work makes a new one. A stop that runs, or a newer generation, wins.
export const release = (state: State, event: { readonly generation: number; readonly at: number }): Next =>
  state.stopping || state.generation !== event.generation || state.phase === "stopped"
    ? unchanged(state)
    : {
        state: enterPhase(state, "creating", event.at, {
          ...healthy,
          generation: state.generation + 1,
          isBound: false,
          hasPrevious: false,
          keepsWork: false,
          keepAliveUntil: null,
        }),
        actions: [
          { _tag: "RetireLogin", generation: state.generation },
          // oxlint-disable-next-line ren/no-comments -- An archived chat must not continue by itself, or it would start its brain again.
          { _tag: "InterruptChats", outcome: "shutdown" },
          { _tag: "Destroy", generation: state.generation },
          ...(state.hasPrevious ? [{ _tag: "DropPrevious" } as const] : []),
        ],
      }

const rank: Readonly<Record<StopReason, number>> = { replace: 0, move: 1, shutdown: 2 }

const askToStop = (state: State, reason: StopReason, at: number): Next => ({
  state: { ...state, attempt: state.attempt + 1, stopping: reason, stoppingSince: at },
  actions: [
    ...(reason === "shutdown" || state.kind === "hand" ? [] : [{ _tag: "NoteBusyChats", reason } as const]),
    { _tag: "AskToStop", reason: reason === "shutdown" ? "shutdown" : "move", until: at + limitsMs.stop },
  ],
})

const endStop = (state: State, event: Event): Next => {
  if (state.stopping === "replace") return replacing(state, event.at, { keepsWork: event._tag !== "Gone" })
  const generation = state.generation + 1
  return {
    state: enterPhase(state, "stopped", event.at, {
      ...healthy,
      generation,
      isBound: false,
      hasPrevious: false,
      keepsWork: false,
      stopping: null,
      stoppingSince: null,
      keepAliveUntil: null,
    }),
    actions: [
      { _tag: "RetireLogin", generation: state.generation },
      ...(state.stopping === "shutdown" ? [{ _tag: "InterruptChats", outcome: "shutdown" } as const] : []),
      state.life === "OnDemand"
        ? { _tag: "Erase", nextGeneration: generation }
        : { _tag: "Destroy", generation: state.generation },
      ...(state.hasPrevious ? [{ _tag: "DropPrevious" } as const] : []),
      { _tag: "TellChats" },
    ],
  }
}

const whileStopping = (state: State, event: Event): Next => {
  if (event._tag === "StopAsked" && state.stopping && rank[event.reason] > rank[state.stopping])
    return askToStop(state, event.reason, event.at)
  if (event._tag === "StopEnded" || lost(state, event)) return endStop(state, event)
  return unchanged(state)
}

const reasonOf = (event: Event) => ("reason" in event ? event.reason : event._tag)

const waitLonger = (state: State, at: number) => ({
  retries: state.retries + 1,
  retryAt: at + (limitsMs.retries[Math.min(state.retries, limitsMs.retries.length - 1)] ?? 0),
})

const giveUp = (state: State, at: number, reason: string): Next => ({
  state: enterPhase(state, "failed", at, {
    failure: reason,
    failures: limitsMs.tries,
    ...waitLonger(state, at),
  }),
  actions: [{ _tag: "Report", reason }, { _tag: "TellChats" }],
})

const startFailed = (state: State, event: Event): Next => {
  const at = event.at
  const reason = reasonOf(event)
  const next = { ...state, generation: state.generation + 1, isBound: false }
  const end: ReadonlyArray<Action> = [
    { _tag: "RetireLogin", generation: state.generation },
    { _tag: "Destroy", generation: state.generation },
  ]
  if (event._tag === "CannotStart" || state.failures + 1 >= limitsMs.tries) {
    const failed = giveUp(next, at, reason)
    return { state: failed.state, actions: [...end, ...failed.actions] }
  }
  return {
    state: enterPhase(next, "creating", at, { failures: state.failures + 1, failure: reason }),
    actions: [...end, { _tag: "Create" }],
  }
}

// oxlint-disable-next-line ren/no-comments -- Only the provider failed, or it paused the machine, which still has its files. Ren keeps it and resumes it again. A machine that runs and does not answer is replaced.
const resumeFailed = (state: State, at: number, reason: string): Next =>
  state.failures + 1 < limitsMs.tries
    ? {
        state: enterPhase(state, "resuming", at, { failures: state.failures + 1, failure: reason }),
        actions: [{ _tag: "Resume" }],
      }
    : giveUp(state, at, reason)

// oxlint-disable-next-line ren/no-comments -- The machine ends by itself after each start, and its files are in it. So after the last try it waits for a person, who can also give it up with its files.
const endedAgain = (state: State, at: number, reason: string): Next => {
  const next = resumeFailed(state, at, reason)
  return next.state.phase === "failed" ? { ...next, state: { ...next.state, retryAt: null } } : next
}

// oxlint-disable-next-line ren/no-comments -- A failed update leaves the old code and the files on the machine, so an update never replaces it. After the last try the machine wakes with the code that it has, and only one that is silent then is replaced. Until `retryAt` its next wakes leave the update out. When the provider fails, the machine cannot wake either.
const updateFailed = (state: State, event: Event): Next => {
  const at = event.at
  const reason = reasonOf(event)
  if (state.failures + 1 < limitsMs.tries)
    return {
      state: enterPhase(state, "updating", at, { failures: state.failures + 1, failure: reason }),
      actions: [{ _tag: "Update" }],
    }
  if (event._tag !== "UpdateFailed" && event._tag !== "NoAnswer") return giveUp(state, at, reason)
  return {
    state: enterPhase(state, "waking", at, { failures: 0, failure: reason, ...waitLonger(state, at) }),
    actions: [{ _tag: "Report", reason }, { _tag: "Wake" }],
  }
}

const startAgain = (state: State, at: number, change: Partial<State> = {}): Next =>
  state.isBound
    ? { state: enterPhase(state, "resuming", at, change), actions: [{ _tag: "Resume" }] }
    : { state: enterPhase(state, "creating", at, change), actions: [{ _tag: "Create" }] }

const answered = (state: State, at: number): Next => ({
  state: enterPhase(state, "ready", at, { ...healthy, keepAliveUntil: at + limitsMs.idle }),
  actions: [
    { _tag: "KeepAlive", forMs: limitsMs.idle },
    { _tag: "TellChats" },
    ...(state.hasPrevious ? [{ _tag: "MoveWork" } as const] : []),
  ],
})

const silent = (state: State, at: number): Next => {
  if (state.life === "Managed" && !isAwake(state, at)) return unchanged({ ...state, unansweredSince: null })
  if (typeof state.unansweredSince !== "number") return { state: { ...state, unansweredSince: at }, actions: [] }
  return at - state.unansweredSince >= limitsMs.silent ? replacing(state, at) : unchanged(state)
}

const heard = (state: State): State =>
  typeof state.unansweredSince === "number" ? { ...state, unansweredSince: null } : state

const frozen = (state: State, at: number, unansweredSince: number): Next =>
  isAwake(state, at) && state.unansweredSince === unansweredSince ? replacing(state, at) : unchanged(state)

const changed = (state: State, event: Event): Next => {
  if (event._tag === "UpdateAsked")
    return { state: enterPhase(state, "updating", event.at), actions: [{ _tag: "Update" }] }
  return event._tag === "SettingsChanged" ? { state, actions: [{ _tag: "RefreshNetwork" }] } : unchanged(state)
}

const noRoom = (state: State, at: number, retryAfterMs: number): Next => ({
  state: enterPhase(state, "capacity", at, { retryAt: at + retryAfterMs }),
  actions: [{ _tag: "TellChats" }],
})

const due = (state: State, event: Event) =>
  event._tag === "TimeLimitReached" && event.at >= (limitOf(state) ?? Number.POSITIVE_INFINITY)
const failure = (event: Event) =>
  event._tag === "Gone" ||
  event._tag === "NoAnswer" ||
  event._tag === "Failed" ||
  event._tag === "CannotStart" ||
  event._tag === "UpdateFailed"
const lost = (state: State, event: Event) => failure(event) || due(state, event)
const retry = (state: State, event: Event) =>
  event._tag === "RetryAsked" || due(state, event) || (event._tag === "WorkArrived" && event.at >= (state.retryAt ?? 0))

const starting = (state: State, event: Event): Next => {
  const at = event.at
  if (event._tag === "Created" && state.phase === "creating")
    return { state: enterPhase(state, "booting", at, { isBound: true }), actions: [{ _tag: "Boot" }] }
  if (event._tag === "Answered" && state.phase === "booting") return answered(state, at)
  if (event._tag === "NoRoom") return noRoom(state, at, event.retryAfterMs)
  // oxlint-disable-next-line ren/no-comments -- A machine that pauses in its first start has no files yet. It counts as a failed start, so machines that all pause there end after the usual tries.
  return event._tag === "Paused" || lost(state, event) ? startFailed(state, event) : unchanged(state)
}

const afterFailure = (state: State, event: Event): Next =>
  retry(state, event)
    ? startAgain(state, event.at, {
        failures: 0,
        failure: null,
        retryAt: null,
        // oxlint-disable-next-line ren/no-comments -- After a person's retry the waits start from the shortest again.
        ...(event._tag === "RetryAsked" && { retries: 0 }),
      })
    : unchanged(state)

// oxlint-disable-next-line ren/no-comments -- The failures count on, so a machine that pauses in each update gives up after the usual tries. A wait after failed updates always runs to its end.
const resumed = (state: State, change: "none" | "update" | "replace", at: number): Next => {
  const waits = (state.retryAt ?? 0) > at
  if (change === "update" && !waits) return { state: enterPhase(state, "updating", at), actions: [{ _tag: "Update" }] }
  if (change !== "replace" || state.hasPrevious || state.takesWorkBack)
    return {
      state: enterPhase(state, "waking", at, waits ? {} : { retries: 0, retryAt: null }),
      actions: [{ _tag: "Wake" }],
    }
  return state.kind === "brain" ? askToStop(state, "replace", at) : replacing(state, at, { keepsWork: true })
}

const managed: Record<Machine.Phase, (state: State, event: Event) => Next> = {
  creating: starting,
  booting: starting,
  ready: (state, event) => {
    const at = event.at
    if (event._tag === "WorkArrived")
      return isAwake(state, at)
        ? {
            state: { ...state, keepAliveUntil: Math.max(state.keepAliveUntil ?? 0, at + limitsMs.busy) },
            actions: [{ _tag: "KeepAlive", forMs: limitsMs.busy }],
          }
        : startAgain(state, at)
    if (event._tag === "Paused") return startAgain(state, at)
    if (event._tag === "Answered") return unchanged(heard(state))
    if (event._tag === "Gone") return replacing({ ...state, isBound: false }, at)
    if (event._tag === "Frozen") return frozen(state, at, event.unansweredSince)
    if (event._tag === "NoAnswer" || due(state, event)) return silent(state, at)
    return isAwake(state, at) ? changed(state, event) : unchanged(state)
  },
  resuming: (state, event) => {
    const at = event.at
    if (event._tag === "NoRoom") return noRoom(state, at, event.retryAfterMs)
    if (event._tag === "Resumed") return resumed(state, event.change, at)
    if (event._tag === "Gone") return replacing({ ...state, isBound: false }, at)
    if (event._tag === "NoAnswer") return replacing(state, at)
    if (event._tag === "Ended") return endedAgain(state, at, event.reason)
    return event._tag === "Paused" || lost(state, event) ? resumeFailed(state, at, reasonOf(event)) : unchanged(state)
  },
  waking: (state, event) => {
    const at = event.at
    if (event._tag === "Answered") {
      const next = answered(state, at)
      return { ...next, state: { ...next.state, retries: state.retries, retryAt: state.retryAt } }
    }
    if (event._tag === "Gone" || event._tag === "NoAnswer") return replacing(state, at)
    if (event._tag === "Ended") return endedAgain(state, at, event.reason)
    return event._tag === "Paused" || lost(state, event) ? resumeFailed(state, at, reasonOf(event)) : unchanged(state)
  },
  updating: (state, event) => {
    const at = event.at
    if (event._tag === "Answered") return answered(state, at)
    if (event._tag === "Gone") return replacing({ ...state, isBound: false }, at)
    if (event._tag === "Paused") return resumeFailed(state, at, reasonOf(event))
    if (event._tag === "Ended") return endedAgain(state, at, event.reason)
    return lost(state, event) ? updateFailed(state, event) : unchanged(state)
  },
  failed: afterFailure,
  capacity: (state, event) => (retry(state, event) ? startAgain(state, event.at, { retryAt: null }) : unchanged(state)),
  stopped: (state, event) => (event._tag === "WorkArrived" ? startAgain(state, event.at) : unchanged(state)),
  replacing: unchanged,
  offline: unchanged,
}

const onDemand = (state: State, event: Event): Next => {
  const at = event.at
  if (state.phase === "ready") {
    if (event._tag === "Answered") return unchanged({ ...state, ...healthy, unansweredSince: null })
    if (event._tag === "Gone") return replacing(state, at)
    if (event._tag === "NoAnswer" || due(state, event)) return silent(state, at)
    if (event._tag === "Failed") {
      return state.failures + 1 < limitsMs.tries
        ? unchanged({
            ...state,
            attempt: state.attempt + 1,
            phaseSince: at,
            failures: state.failures + 1,
            failure: event.reason,
          })
        : giveUp(state, at, event.reason)
    }
    return unchanged(state)
  }
  if (state.phase === "failed" && retry(state, event)) {
    return {
      state: enterPhase(state, "ready", at, { failures: 0, failure: null, retryAt: null }),
      actions: [{ _tag: "TellChats" }],
    }
  }
  if (state.phase === "stopped" && event._tag === "WorkArrived")
    return { state: enterPhase(state, "ready", at), actions: [] }
  return unchanged(state)
}

// oxlint-disable-next-line ren/no-comments -- Ren makes the id of each line of a device, and a later line has a greater one: the relay closes the older line when a newer one opens. So a report of a greater id also ends every line before it, and a line that closed never opens again.
const connected = (state: State, event: Event): Next => {
  if (event._tag !== "LineOpened" && event._tag !== "LineClosed") return unchanged(state)
  const isNewer = !state.connectionId || event.connectionId > state.connectionId
  const connectionId = event.connectionId
  if (event._tag === "LineOpened") {
    if (!isNewer) return unchanged(state)
    return {
      state: enterPhase(state, "ready", event.at, { offlineSince: null, connectionId }),
      actions: state.phase === "ready" ? [] : [{ _tag: "TellChats" }],
    }
  }
  if (state.phase === "offline") return unchanged(isNewer ? { ...state, connectionId } : state)
  if (!isNewer && connectionId !== state.connectionId) return unchanged(state)
  return {
    state: enterPhase(state, "offline", event.at, { offlineSince: event.at, connectionId }),
    actions: [{ _tag: "TellChats" }],
  }
}

// oxlint-disable-next-line ren/no-comments -- What a start or an update says about itself. It never counts as a machine that Ren lost.
const isElsewhere = (state: State, event: Event) =>
  (event._tag === "UpdateFailed" && (state.phase !== "updating" || state.stopping)) ||
  (event._tag === "CannotStart" && (state.phase !== "booting" || state.stopping))

const stale = (state: State, event: Event) =>
  isElsewhere(state, event) ||
  event.generation !== state.generation ||
  ("attempt" in event && event.attempt !== state.attempt) ||
  (failure(event) && event.at <= (state.stoppingSince ?? state.phaseSince))

export const next = (state: State, event: Event): Next => {
  if (stale(state, event)) return unchanged(state)
  if (state.life === "Connected") return connected(state, event)
  if (state.phase === "replacing") return unchanged(state)
  if (state.stopping) return whileStopping(state, event)
  if (event._tag === "StopAsked")
    return state.phase === "stopped" ? unchanged(state) : askToStop(state, event.reason, event.at)
  return state.life === "Managed" ? managed[state.phase](state, event) : onDemand(state, event)
}

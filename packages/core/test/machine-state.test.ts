import { expect, test } from "bun:test"
import { MachineProvider } from "../src/machine-provider.js"
import { MachineState } from "../src/machine-state.js"

const initial = {
  kind: "brain",
  life: "Managed",
  phase: "creating",
  phaseSince: 0,
  generation: 1,
  isBound: false,
  hasPrevious: false,
  keepsWork: false,
  stopping: null,
  stoppingSince: null,
  keepAliveUntil: null,
  unansweredSince: null,
  offlineSince: null,
  failures: 0,
  failure: null,
  retries: 0,
  retryAt: null,
  lostAt: null,
} satisfies MachineState.State

const events = (at: number, generation: number): ReadonlyArray<MachineState.Event> => [
  ...(
    [
      "WorkArrived",
      "Created",
      "Answered",
      "Paused",
      "UpdateAsked",
      "Gone",
      "TimeLimitReached",
      "LineOpened",
      "LineClosed",
      "SettingsChanged",
      "StopEnded",
      "RetryAsked",
    ] as const
  ).map((_tag) => ({ _tag, at, generation })),
  ...(["none", "update", "replace"] as const).map((change) => ({ _tag: "Resumed", change, at, generation }) as const),
  ...(["move", "shutdown"] as const).map((reason) => ({ _tag: "StopAsked", reason, at, generation }) as const),
  { _tag: "NoAnswer", reason: "silent", at, generation },
  { _tag: "Failed", reason: "failed", at, generation },
  { _tag: "NoRoom", retryAfterMs: 300_000, at, generation },
]

const limits = MachineState.limitsMs
const ends = (state: MachineState.State) =>
  !state.stopping && ["ready", "stopped", "failed", "offline"].includes(state.phase)

const elapsed = (since: number | null, now: number, limit: number) => {
  if (since === null) return null
  return since === now ? 0 : -limit
}

// oxlint-disable-next-line ren/no-comments -- Partition clocks by the deadlines the next step can observe. Compare actual times and generations before folding equivalent states.
const normalize = (state: MachineState.State, now: number): MachineState.State => ({
  ...state,
  generation: 1,
  phaseSince: state.phaseSince === now ? 0 : -1,
  stoppingSince: elapsed(state.stoppingSince, now, limits.stop),
  keepAliveUntil: state.phase === "ready" && (state.keepAliveUntil ?? 0) > now ? limits.idle : null,
  unansweredSince: elapsed(state.unansweredSince, now, limits.silent),
  offlineSince: state.offlineSince === null ? null : 0,
  retryAt: state.retryAt === null ? null : Number(state.retryAt > now) * limits.retries[0],
  lostAt: state.lostAt === null || now - state.lostAt >= limits.relapse ? null : 0,
  retries: Math.min(state.retries, limits.retries.length),
})

const starters: Array<MachineState.State> = [
  initial,
  { ...initial, kind: "hand" },
  { ...initial, life: "OnDemand", phase: "ready" },
  { ...initial, life: "Connected", kind: "hand", phase: "offline", offlineSince: 0 },
]

const checkDeadlines = (state: MachineState.State) => {
  let current = state
  let at = 0
  while (!ends(current) || (current.unansweredSince !== null && current.phase === "ready")) {
    const deadline = MachineState.limitOf(current)
    if (deadline === null || at > 43_200_000) throw new Error(`No recovery from ${JSON.stringify(state)}`)
    at = Math.max(at + 1, deadline)
    const result =
      current.phase === "replacing"
        ? MachineState.enterReplacing(current, at, { movesWork: false })
        : MachineState.next(current, { _tag: "TimeLimitReached", generation: current.generation, at })
    if (Bun.deepEquals(result.state, current)) throw new Error(`Stuck at ${JSON.stringify(current)}`)
    current = result.state
  }
}

test.each(starters)("$life $kind: replay, generation fences and bounded recovery across reachable states", (first) => {
  const states = new Map([[JSON.stringify(first), first]])
  const inputs = [1, limits.silent, limits.relapse].flatMap((at) => events(at, 1))
  const stale = [0, 2].flatMap((generation) => events(1, generation))
  const phases: ReadonlyArray<string> = MachineProvider.phasesOf[first.life]
  const add = (from: MachineState.State, result: MachineState.Next, at: number) => {
    const state = result.state
    if (!phases.includes(state.phase)) throw new Error(`Unsupported phase ${state.phase}`)
    const retired = result.actions.filter((action) => action._tag === "RetireLogin")
    if (state.generation !== from.generation || retired.length) {
      expect(retired).toEqual([{ _tag: "RetireLogin", generation: from.generation }])
      expect(state.generation).toBe(from.generation + 1)
      expect(state.stopping).toBeNull()
    }
    if (state === from) return
    const normalized = normalize(state, at)
    const key = JSON.stringify(normalized)
    if (!states.has(key)) states.set(key, normalized)
  }
  for (const state of states.values()) {
    for (const event of stale) {
      const result = MachineState.next(state, event)
      if (result.state !== state || result.actions.length) throw new Error(JSON.stringify({ state, event, result }))
    }
    for (const event of inputs) {
      const once = MachineState.next(state, event)
      const twice = MachineState.next(once.state, event)
      if (!Bun.deepEquals(once.state, twice.state)) throw new Error(JSON.stringify({ state, event, once, twice }))
      add(state, once, event.at)
    }
    if (state.phase === "replacing") {
      const result = MachineState.enterReplacing(state, 1, { movesWork: false })
      expect(MachineState.enterReplacing(result.state, 1, { movesWork: false })).toEqual({
        state: result.state,
        actions: [],
      })
      expect(result.state.generation).toBe(2)
      add(state, result, 1)
    }
    checkDeadlines(state)
    if (state.phase === "failed" && !state.stopping) {
      expect(state.failure).toBeTruthy()
      expect(state.retryAt).not.toBeNull()
      expect(MachineState.next(state, { _tag: "RetryAsked", at: 1, generation: 1 }).state.phase).not.toBe("failed")
    }
  }
})

test("a delayed failure cannot retire a machine that has already answered", () => {
  const ready = { ...initial, phase: "ready", phaseSince: 10, keepAliveUntil: 100, isBound: true } as const
  expect(MachineState.next(ready, { _tag: "Gone", at: 9, generation: 1 })).toEqual({ state: ready, actions: [] })
  expect(MachineState.next(ready, { _tag: "NoAnswer", reason: "late", at: 10, generation: 1 })).toEqual({
    state: ready,
    actions: [],
  })
})

test("a planned replacement saves before retirement and a shutdown takes precedence", () => {
  const moving = MachineState.next(
    { ...initial, phase: "resuming", isBound: true },
    { _tag: "Resumed", change: "replace", at: 1, generation: 1 },
  )
  expect(moving.actions).toEqual([
    { _tag: "NoteBusyChats", reason: "replace" },
    { _tag: "AskToStop", reason: "move", until: 60_001 },
  ])
  const stopped = MachineState.next(moving.state, { _tag: "StopEnded", at: 2, generation: 1 })
  expect(stopped.state).toMatchObject({ generation: 1, phase: "replacing", keepsWork: true })
  const shutdown = MachineState.next(moving.state, { _tag: "StopAsked", reason: "shutdown", at: 2, generation: 1 })
  expect(MachineState.next(shutdown.state, { _tag: "TimeLimitReached", at: 60_001, generation: 1 }).state).toEqual(
    shutdown.state,
  )
  const done = MachineState.next(shutdown.state, { _tag: "TimeLimitReached", at: 60_002, generation: 1 })
  expect(done.state).toMatchObject({ generation: 2, phase: "stopped" })
  expect(done.actions).toContainEqual({ _tag: "InterruptChats", outcome: "shutdown" })
})

test("a second loss within thirty minutes fails the turn instead of continuing it again", () => {
  const state = { ...initial, phase: "replacing", lostAt: 0 } as const
  expect(MachineState.enterReplacing(state, limits.relapse - 1, { movesWork: false }).actions).toContainEqual({
    _tag: "InterruptChats",
    outcome: "failed",
  })
  expect(MachineState.enterReplacing(state, limits.relapse, { movesWork: false }).actions).toContainEqual({
    _tag: "InterruptChats",
    outcome: "interrupted",
  })
})

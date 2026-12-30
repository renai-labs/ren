import { expect, test } from "bun:test"
import { MachineProvider } from "../src/machine-provider.js"
import { MachineState } from "../src/machine-state.js"

const initial = {
  kind: "brain",
  life: "Managed",
  phase: "creating",
  phaseSince: 0,
  generation: 1,
  attempt: 0,
  connectionId: null,
  isBound: false,
  hasPrevious: false,
  takesWorkBack: false,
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
      "SettingsChanged",
      "StopEnded",
      "RetryAsked",
    ] as const
  ).map((_tag) => ({ _tag, at, generation, attempt: 0 })),
  { _tag: "LineOpened", at, generation, connectionId: "B" },
  { _tag: "LineClosed", at, generation, connectionId: "B" },
  ...(["none", "update", "replace"] as const).map(
    (change) => ({ _tag: "Resumed", change, at, generation, attempt: 0 }) as const,
  ),
  ...(["move", "shutdown"] as const).map((reason) => ({ _tag: "StopAsked", reason, at, generation }) as const),
  { _tag: "NoAnswer", reason: "silent", at, generation, attempt: 0 },
  { _tag: "Ended", reason: "ended", at, generation, attempt: 0 },
  { _tag: "Frozen", unansweredSince: 0, at, generation, attempt: 0 },
  { _tag: "Failed", reason: "failed", at, generation, attempt: 0 },
  { _tag: "CannotStart", reason: "checksum", at, generation, attempt: 0 },
  { _tag: "UpdateFailed", reason: "checksum", at, generation, attempt: 0 },
  { _tag: "NoRoom", retryAfterMs: 300_000, at, generation, attempt: 0 },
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
  attempt: 0,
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

const checkDeadlines = (state: MachineState.State, options: { movesWork: boolean }) => {
  let current = state
  let at = 0
  while (!ends(current) || (current.unansweredSince !== null && current.phase === "ready")) {
    const deadline = MachineState.limitOf(current)
    if (deadline === null || at > 43_200_000) throw new Error(`No recovery from ${JSON.stringify(state)}`)
    at = Math.max(at + 1, deadline)
    const result =
      current.phase === "replacing"
        ? MachineState.enterReplacing(current, at, options)
        : MachineState.next(current, {
            _tag: "TimeLimitReached",
            generation: current.generation,
            attempt: current.attempt,
            at,
          })
    if (Bun.deepEquals(result.state, current)) throw new Error(`Stuck at ${JSON.stringify(current)}`)
    current = result.state
  }
}

// oxlint-disable-next-line ren/no-comments -- An error of the provider says nothing about a machine that Ren has, and a failed update leaves the old code on it. Its files must survive both; only its wake after them can find it silent.
const checkKept = (state: MachineState.State, event: MachineState.Event, result: MachineState.Next) => {
  if (event._tag === "UpdateFailed" && state.phase !== "replacing") expect(result.state.phase).not.toBe("replacing")
  const isKept =
    (state.phase === "resuming" && event._tag === "Failed") ||
    (state.phase === "updating" && event._tag !== "Gone") ||
    (state.phase === "waking" && event._tag !== "Gone" && event._tag !== "NoAnswer")
  if (!isKept || state.stopping) return
  expect(result.state).toMatchObject({ generation: state.generation, isBound: state.isBound })
  expect(result.state.phase).not.toBe("replacing")
}

// oxlint-disable-next-line ren/no-comments -- What a run can meet one after the other, with no person, no new work and no wait between.
const answersOfRun = new Set<string>([
  "Created",
  "Answered",
  "Resumed",
  "NoAnswer",
  "Failed",
  "Paused",
  "Gone",
  "UpdateFailed",
  "CannotStart",
  "StopEnded",
])

const waits = (state: MachineState.State) => ends(state) || (!state.stopping && state.phase === "capacity")

// oxlint-disable-next-line ren/no-comments -- The same bad answers again and again must end in a phase that waits, not in a circle of provider calls.
const checkNoCircle = (states: ReadonlyMap<string, MachineState.State>, options: { movesWork: boolean }) => {
  const at = 1
  const nextOf = (state: MachineState.State) =>
    (state.phase === "replacing"
      ? [MachineState.enterReplacing(state, at, options)]
      : events(at, 1)
          .filter((event) => answersOfRun.has(event._tag))
          .map((event) => MachineState.next(state, event))
    ).flatMap((result) => (result.state === state ? [] : [JSON.stringify(normalize(result.state, at))]))
  const done = new Set<string>()
  const visit = (key: string, path: ReadonlyArray<string>): void => {
    if (path.includes(key))
      throw new Error(`A circle without a wait: ${[...path.slice(path.indexOf(key)), key].join(" > ")}`)
    const state = states.get(key)
    if (!state) throw new Error(`The walk did not reach ${key}`)
    if (done.has(key) || waits(state)) return
    for (const next of nextOf(state)) visit(next, [...path, key])
    done.add(key)
  }
  for (const key of states.keys()) visit(key, [])
}

test.each(starters.flatMap((first) => [false, true].map((movesWork) => ({ first, movesWork }))))(
  "$first.life $first.kind movesWork=$movesWork: replay, generation fences and bounded recovery",
  (options) => {
    const first = options.first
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
      // oxlint-disable-next-line ren/no-comments -- Else the old machine of a replace would run and cost money, and nobody would know it.
      if (from.hasPrevious && !state.hasPrevious && result.actions.length > 0)
        expect(result.actions).toContainEqual({ _tag: "DropPrevious" })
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
        checkKept(state, event, once)
        add(state, once, event.at)
      }
      if (state.phase === "replacing") {
        const result = MachineState.enterReplacing(state, 1, options)
        expect(MachineState.enterReplacing(result.state, 1, options)).toEqual({
          state: result.state,
          actions: [],
        })
        expect(result.state.generation).toBe(2)
        add(state, result, 1)
      }
      if (state.hasPrevious) add(state, { state: { ...state, hasPrevious: false }, actions: [] }, 0)
      checkDeadlines(state, options)
      if (state.phase === "failed" && !state.stopping) {
        expect(state.failure).toBeTruthy()
        // oxlint-disable-next-line ren/no-comments -- Only a machine that ends by itself has no time to try again: it waits for a person.
        expect(state.retryAt === null).toBe(state.failure === "ended")
        expect(MachineState.next(state, { _tag: "RetryAsked", at: 1, generation: 1 }).state.phase).not.toBe("failed")
      }
    }
    checkNoCircle(states, options)
  },
)

test("a delayed failure cannot retire a machine that has already answered", () => {
  const ready = { ...initial, phase: "ready", phaseSince: 10, keepAliveUntil: 100, isBound: true } as const
  expect(MachineState.next(ready, { _tag: "Gone", at: 9, generation: 1, attempt: 0 })).toEqual({
    state: ready,
    actions: [],
  })
  expect(MachineState.next(ready, { _tag: "NoAnswer", reason: "late", at: 10, generation: 1, attempt: 0 })).toEqual({
    state: ready,
    actions: [],
  })
})

test("a planned replacement saves before retirement and a shutdown takes precedence", () => {
  const moving = MachineState.next(
    { ...initial, phase: "resuming", isBound: true },
    { _tag: "Resumed", change: "replace", at: 1, generation: 1, attempt: 0 },
  )
  expect(moving.actions).toEqual([
    { _tag: "NoteBusyChats", reason: "replace" },
    { _tag: "AskToStop", reason: "move", until: 60_001 },
  ])
  const stopped = MachineState.next(moving.state, {
    _tag: "StopEnded",
    at: 2,
    generation: 1,
    attempt: moving.state.attempt,
  })
  expect(stopped.state).toMatchObject({ generation: 1, phase: "replacing", keepsWork: true })
  const shutdown = MachineState.next(moving.state, { _tag: "StopAsked", reason: "shutdown", at: 2, generation: 1 })
  expect(
    MachineState.next(shutdown.state, {
      _tag: "TimeLimitReached",
      at: 60_001,
      generation: 1,
      attempt: shutdown.state.attempt,
    }).state,
  ).toEqual(shutdown.state)
  const done = MachineState.next(shutdown.state, {
    _tag: "TimeLimitReached",
    at: 60_002,
    generation: 1,
    attempt: shutdown.state.attempt,
  })
  expect(done.state).toMatchObject({ generation: 2, phase: "stopped" })
  expect(done.actions).toContainEqual({ _tag: "InterruptChats", outcome: "shutdown" })
})

test("a late boot answer cannot finish a wake or a subsequent update attempt", () => {
  const boot = MachineState.next(initial, { _tag: "Created", generation: 1, attempt: 0, at: 1 }).state
  const answer = { _tag: "Answered", generation: 1, attempt: boot.attempt, at: 10 } as const
  const ready = MachineState.next(boot, answer).state
  const resuming = MachineState.next(ready, { _tag: "WorkArrived", generation: 1, at: 700_000 }).state
  const resumed = { _tag: "Resumed", generation: 1, attempt: resuming.attempt, at: 700_001 } as const
  const waking = MachineState.next(resuming, { ...resumed, change: "none" }).state
  expect(waking.phase).toBe("waking")
  expect(MachineState.next(waking, answer)).toEqual({ state: waking, actions: [] })
  const updating = MachineState.next(resuming, { ...resumed, change: "update" }).state
  const retry = MachineState.next(updating, {
    _tag: "Failed",
    generation: 1,
    attempt: updating.attempt,
    at: 700_002,
    reason: "unavailable",
  }).state
  expect(MachineState.next(retry, { ...answer, attempt: updating.attempt, at: 800_000 })).toEqual({
    state: retry,
    actions: [],
  })
})

test("a late move acknowledgement cannot shorten a stronger shutdown", () => {
  const move = MachineState.next(initial, { _tag: "StopAsked", generation: 1, at: 10, reason: "move" }).state
  const shutdown = MachineState.next(move, { _tag: "StopAsked", generation: 1, at: 20, reason: "shutdown" }).state
  for (const at of [15, 25]) {
    expect(MachineState.next(shutdown, { _tag: "StopEnded", generation: 1, attempt: move.attempt, at })).toEqual({
      state: shutdown,
      actions: [],
    })
  }
})

test("capacity preserves the failure budget through a retry", () => {
  const full = MachineState.next(
    { ...initial, failures: 2 },
    { _tag: "NoRoom", generation: 1, attempt: 0, at: 1, retryAfterMs: 10 },
  ).state
  const retry = MachineState.next(full, {
    _tag: "TimeLimitReached",
    generation: 1,
    attempt: full.attempt,
    at: 11,
  }).state
  const failed = MachineState.next(retry, {
    _tag: "Failed",
    generation: 1,
    attempt: retry.attempt,
    at: 12,
    reason: "boot failed",
  })
  expect(failed.state).toMatchObject({ phase: "failed", failures: 3 })
})

test("the connection id orders line reports even when the clocks disagree", () => {
  const offline = { ...initial, kind: "hand", life: "Connected", phase: "offline" } as const
  const first = MachineState.next(offline, { _tag: "LineOpened", connectionId: "A", generation: 1, at: 1 }).state
  const closed = { _tag: "LineClosed", connectionId: "A", generation: 1, at: 10 } as const
  const down = MachineState.next(first, closed).state
  const open = { _tag: "LineOpened", connectionId: "B", generation: 1, at: 20 } as const
  const second = MachineState.next(down, open).state
  expect(second.phase).toBe("ready")
  expect(MachineState.next(second, closed)).toEqual({ state: second, actions: [] })
  const switched = MachineState.next(first, open).state
  expect(MachineState.next(switched, { ...closed, at: 30 })).toEqual({ state: switched, actions: [] })
})

// oxlint-disable-next-line ren/no-comments -- The relay opens one line at a time for a device. When Ren answers no "online" report in time, and the line then closes, the "offline" report of that line can reach Ren before the late "online" one.
test("a line that closed before its opening arrived is offline, and stays so", () => {
  const online = { ...initial, kind: "hand", life: "Connected", phase: "ready", connectionId: "A" } as const
  const closed = MachineState.next(online, { _tag: "LineClosed", connectionId: "B", generation: 1, at: 20 })
  expect(closed.state).toMatchObject({ phase: "offline", connectionId: "B", offlineSince: 20 })
  expect(closed.actions).toEqual([{ _tag: "TellChats" }])
  const late = MachineState.next(closed.state, { _tag: "LineOpened", connectionId: "B", generation: 1, at: 10 })
  expect(late).toEqual({ state: closed.state, actions: [] })
  const next = MachineState.next(closed.state, { _tag: "LineOpened", connectionId: "C", generation: 1, at: 30 })
  expect(next.state).toMatchObject({ phase: "ready", connectionId: "C" })
  const silent = MachineState.next(closed.state, { _tag: "LineClosed", connectionId: "D", generation: 1, at: 40 })
  expect(silent.state).toMatchObject({ phase: "offline", connectionId: "D", offlineSince: 20 })
  expect(silent.actions).toEqual([])
})

// oxlint-disable-next-line ren/no-comments -- An outage of the provider says nothing about the sleeping machine, whose files are still there. Only a machine that is gone is replaced.
test("a provider that fails while a machine wakes keeps the machine, and a later try wakes it", () => {
  const asleep = { ...initial, phase: "resuming", isBound: true } as const
  const failed = [1, 2, 3].reduce((state: MachineState.State, at) => {
    return MachineState.next(state, { _tag: "Failed", generation: 1, attempt: state.attempt, at, reason: "500" }).state
  }, asleep)
  expect(failed).toMatchObject({ phase: "failed", generation: 1, isBound: true, failure: "500", retryAt: 600_003 })
  const again = MachineState.next(failed, { _tag: "WorkArrived", generation: 1, at: 600_003 })
  expect(again.state).toMatchObject({ phase: "resuming", failures: 0 })
  expect(again.actions).toEqual([{ _tag: "Resume" }])
  const gone = MachineState.next(asleep, { _tag: "Gone", generation: 1, attempt: asleep.attempt, at: 1 })
  expect(gone.state).toMatchObject({ phase: "replacing" })
})

test("a provider that fails during an update keeps the brain, and only a brain that is silent at its wake is replaced", () => {
  const updating = { ...initial, phase: "updating", isBound: true, failures: 2 } as const
  const event = { generation: 1, attempt: updating.attempt, at: 5, reason: "429" } as const
  const failed = MachineState.next(updating, { _tag: "Failed", ...event })
  expect(failed.state).toMatchObject({ phase: "failed", generation: 1, isBound: true, retryAt: 600_005 })
  expect(failed.actions).toEqual([{ _tag: "Report", reason: "429" }, { _tag: "TellChats" }])
  const waking = MachineState.next(updating, { _tag: "NoAnswer", ...event }).state
  expect(waking).toMatchObject({ phase: "waking", generation: 1, isBound: true })
  const silent = MachineState.next(waking, { _tag: "NoAnswer", ...event, attempt: waking.attempt, at: 6 })
  expect(silent.state.phase).toBe("replacing")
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

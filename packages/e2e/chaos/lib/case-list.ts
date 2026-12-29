export * as CaseList from "./case-list.js"

const machines = [
  "process with its own hand",
  "process with a cloud hand",
  "process with a personal device",
  "durable object with a cloud hand",
  "durable object with a personal device",
] as const

const programs = ["brain", "hand", "ren", "postgres", "egress", "model", "device relay", "claude container"] as const

const links = [
  "brain to ren",
  "brain to hand",
  "brain to model",
  "ren to brain",
  "ren to postgres",
  "device to relay",
] as const

const parts = [...programs, "brain storage", ...links] as const

const ofProgram = ["crash", "restart", "clock jump"] as const

const ofBoth = ["freeze"] as const

const ofLink = ["cut", "slow", "duplicate", "concurrent", "timeout"] as const

const faults = [...ofProgram, ...ofBoth, ...ofLink, "storage loss"] as const

const moments = [
  "idle",
  "starting",
  "model streaming",
  "command running",
  "syncing",
  "restoring",
  "moving to another hand",
] as const

export type Moment = Exclude<(typeof moments)[number], "moving to another hand">

interface Axes {
  readonly machines: (typeof machines)[number]
  readonly part: (typeof parts)[number]
  readonly fault: (typeof faults)[number]
  readonly moment: (typeof moments)[number]
}

export type Cause = `${Axes["fault"]} of ${Axes["part"]}`

export interface Case extends Axes {
  readonly cause: Cause
  readonly name: string
  readonly impossible: string | undefined
}

type Impossible = { readonly why: string } & { readonly [Axis in keyof Axes]?: ReadonlyArray<Axes[Axis]> }

const withDevice = ["process with a personal device", "durable object with a personal device"] as const

const impossible: ReadonlyArray<Impossible> = [
  { why: "not built: a personal device cannot be a hand", machines: withDevice },
  { why: "not built: only a personal device needs a relay", part: ["device relay", "device to relay"] },
  { why: "not built: `claude` runs inside the brain's machine", part: ["claude container"] },
  { why: "not built: a chat cannot move to another hand", moment: ["moving to another hand"] },
  {
    why: "storage does not run, so it can only be lost",
    part: ["brain storage"],
    fault: [...ofProgram, ...ofBoth, ...ofLink],
  },
  {
    why: "only the brain's storage is lost on its own; a hand that lost its files is a new hand",
    part: [...programs, ...links],
    fault: ["storage loss"],
  },
  { why: "a link has no process and no clock", part: links, fault: ofProgram },
  { why: "a fault of a link, not of a program", part: programs, fault: ofLink },
  {
    why: "no call to the model is sent at this moment",
    part: ["model", "brain to model"],
    moment: ["syncing", "restoring"],
  },
  { why: "nothing reads the clock of the model service", part: ["model"], fault: ["clock jump"] },
  {
    why: "the local runtime has no clock of its own to move",
    machines: ["durable object with a cloud hand"],
    part: ["brain"],
    fault: ["clock jump"],
  },
]

const covers = (rule: Impossible, axes: Axes) =>
  (rule.machines?.includes(axes.machines) ?? true) &&
  (rule.part?.includes(axes.part) ?? true) &&
  (rule.fault?.includes(axes.fault) ?? true) &&
  (rule.moment?.includes(axes.moment) ?? true)

const single = (axes: Axes): Case => {
  const cause = `${axes.fault} of ${axes.part}` as const
  return {
    ...axes,
    cause,
    name: `${axes.machines}: ${cause}, ${axes.moment}`,
    impossible: impossible.find((rule) => covers(rule, axes))?.why,
  }
}

export const singles = machines.flatMap((pair) =>
  parts.flatMap((part) =>
    faults.flatMap((fault) => moments.map((moment) => single({ machines: pair, part, fault, moment }))),
  ),
)

const recoveries = [
  "brain restarts",
  "machine is replaced",
  "chat restores",
  "sync catches up",
  "hand reconnects",
  "hand is replaced",
  "token is renewed",
  "device reconnects to the relay",
  "change of the brain continues",
  "change of the hand continues",
] as const

export type Recovery = (typeof recoveries)[number]

const noRecovery: ReadonlyArray<{
  readonly why: string
  readonly machines?: Axes["machines"]
  readonly recovery: Recovery
}> = [
  { why: "not built: only a personal device needs a relay", recovery: "device reconnects to the relay" },
  { why: "not built: a space cannot change its kind of brain", recovery: "change of the brain continues" },
  { why: "not built: a chat cannot move to another hand", recovery: "change of the hand continues" },
  {
    why: "the hand goes with the machine of its brain",
    machines: "process with its own hand",
    recovery: "hand is replaced",
  },
  {
    why: "a Durable Object keeps its generation, so nothing replaces it",
    machines: "durable object with a cloud hand",
    recovery: "machine is replaced",
  },
]

const whyNever = (pair: Axes["machines"], used: ReadonlyArray<Recovery>) =>
  withDevice.some((each) => each === pair)
    ? "not built: a personal device cannot be a hand"
    : noRecovery.find((rule) => used.includes(rule.recovery) && (rule.machines ?? pair) === pair)?.why

export const chains = machines.flatMap((pair) =>
  recoveries.flatMap((first) =>
    recoveries.map((second) => ({
      name: `${pair}: ${first}, then ${second}`,
      machines: pair,
      first,
      second,
      impossible: whyNever(pair, [first, second]),
    })),
  ),
)

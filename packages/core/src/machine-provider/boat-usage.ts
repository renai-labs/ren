export * as BoatUsage from "./boat-usage.js"

import { Auth } from "@ren/schema/auth"
import { Identifier } from "@ren/schema/identifier"
import { Machine } from "@ren/schema/machine"
import { Space } from "@ren/schema/space"
import { Workload } from "@ren/schema/workload"
import { DateTime, Duration, Effect, Number, Option, Ref, Schema } from "effect"
import { MachineProvider } from "../machine-provider.js"
import type { BoatClient } from "./boat-client.js"

export const sizes = {
  small: { vcpu: 2, memoryMiB: 4096, microUsdPerHour: 18_000 },
  default: { vcpu: 4, memoryMiB: 8192, microUsdPerHour: 36_000 },
  large: { vcpu: 8, memoryMiB: 16_384, microUsdPerHour: 72_000 },
  xlarge: { vcpu: 16, memoryMiB: 32_768, microUsdPerHour: 200_000 },
} as const satisfies Readonly<Record<BoatClient.Size, object>>

export const label = {
  owner: "ren_owner",
  machine: "ren_machine",
  sandbox: "ren_sandbox",
  kind: "ren_kind",
  id: "ren_id",
  generation: "ren_generation",
  organization: "ren_organization",
  space: "ren_space",
  launch: "ren_launch",
  build: "ren_build",
} as const

export const machineLabels = (labels: MachineProvider.Labels) => ({
  [label.kind]: labels.kind,
  [label.id]: labels.id,
  [label.generation]: String(labels.generation),
  [label.organization]: labels.organizationId,
  [label.space]: labels.spaceId,
})

export const sandboxLabel = (owner: string, sandboxId: string) => ({ [label.sandbox]: `${owner}/${sandboxId}` })

export const workloadOf = (labels: Readonly<Record<string, string>> | undefined) =>
  Schema.decodeUnknownOption(Workload.Info)({
    kind: labels?.[label.kind],
    id: labels?.[label.id],
    generation: globalThis.Number(labels?.[label.generation]),
  })

const Account = Schema.Struct({ [label.organization]: Auth.OrganizationID, [label.space]: Space.ID })

const settled = Duration.minutes(15)

const readAgain = Duration.hours(6)

// oxlint-disable-next-line ren/no-comments -- Boat answers for a deleted sandbox for 30 days.
const lookBack = Duration.days(30)

const failed = (error: { readonly message: string }) => new MachineProvider.Failed({ message: error.message })

interface Interval {
  readonly start: DateTime.Utc
  readonly end: DateTime.Utc
}

interface Billed {
  readonly interval: Interval
  readonly seconds: number
  readonly dollars: number
}

// oxlint-disable-next-line ren/no-comments -- The parts of a run in each clock hour. A part has its final length once its hour is over, so a machine that never stops has usage each hour, and a part has the same start, its id, in every read.
export const hoursOf = (period: BoatClient.Period, from: DateTime.Utc, until: DateTime.Utc) => {
  const end = period.end ? DateTime.min(period.end, until) : until
  const intervals: Array<Interval> = []
  let start = DateTime.max(period.start, from)
  while (DateTime.isLessThan(start, end)) {
    const next = DateTime.min(end, DateTime.addDuration(DateTime.startOf(start, "hour"), Duration.hours(1)))
    intervals.push({ start, end: next })
    start = next
  }
  return intervals
}

const secondsOf = (interval: Interval) => Duration.toSeconds(DateTime.distance(interval.start, interval.end))

const rangeOf = (from: DateTime.Utc, until: DateTime.Utc) =>
  `from ${DateTime.formatIso(from)} to ${DateTime.formatIso(until)}`

export const metered = Effect.fnUntraced(function* (client: BoatClient.Client, owner: string) {
  // oxlint-disable-next-line ren/no-comments -- The start of the oldest usage that no sweep could read. A new process does not know what the last one left, so it starts with all that Boat still has.
  const unread = yield* Ref.make(Option.some(DateTime.makeUnsafe(0)))
  const logged = yield* Ref.make(0)

  type Groups = Effect.Success<ReturnType<BoatClient.Client["usageByLabel"]>>["groups"]

  // oxlint-disable-next-line ren/no-comments -- Boat lists at most 1,000 values of a label, so a time with more of them is read in halves.
  const groupsOf = (
    name: string,
    from: DateTime.Utc,
    until: DateTime.Utc,
  ): Effect.Effect<Groups, MachineProvider.Failed> =>
    client.usageByLabel(name, from, until).pipe(
      Effect.mapError(failed),
      Effect.flatMap((answer) => {
        if (!answer.hasMore) return Effect.succeed(answer.groups)
        const length = DateTime.distance(from, until)
        if (Duration.isLessThanOrEqualTo(length, Duration.hours(1)))
          return Effect.fail(
            new MachineProvider.Failed({
              message: `Boat has too many values of ${name} ${rangeOf(from, until)} to list them`,
            }),
          )
        const middle = DateTime.startOf(DateTime.addDuration(from, Duration.times(length, 0.5)), "hour")
        return Effect.zipWith(groupsOf(name, from, middle), groupsOf(name, middle, until), (first, second) => [
          ...first,
          ...second,
        ])
      }),
    )

  // oxlint-disable-next-line ren/no-comments -- Boat's total for a sandbox must be what its runs add up to. When it is not, such as after a stop that Boat refused and does not bill, Boat says what each part cost.
  const billedOf = Effect.fnUntraced(function* (sandboxId: string, from: DateTime.Utc, until: DateTime.Utc) {
    const total = yield* client.usage(sandboxId, from, until)
    const periods = yield* client.periods(sandboxId, from, until)
    const intervals = periods.flatMap((period) => hoursOf(period, from, until))
    const weight = total.billingMultiplier
    const rounding = Math.max(1, weight)
    const atListPrice = intervals.map((interval): Billed => {
      const seconds = secondsOf(interval) * weight
      return { interval, seconds, dollars: seconds / total.secondsPerDollar }
    })
    const missingFrom = (billed: ReadonlyArray<Billed>) =>
      total.seconds - Number.sumAll(billed.map((part) => part.seconds))
    if (Math.abs(missingFrom(atListPrice)) <= rounding * (periods.length + 1))
      return { total, billed: atListPrice, missing: 0 }
    const asked = yield* Effect.forEach(intervals, (interval) =>
      Effect.map(client.usage(sandboxId, interval.start, interval.end), ({ seconds, dollars }): Billed => ({
        interval,
        seconds,
        dollars,
      })),
    )
    const missing = missingFrom(asked)
    return { total, billed: asked, missing: missing > rounding * (intervals.length + 1) ? missing : 0 }
  }, Effect.mapError(failed))

  const readSandbox = Effect.fnUntraced(function* (sandboxId: string, from: DateTime.Utc, until: DateTime.Utc) {
    const { total, billed, missing } = yield* billedOf(sandboxId, from, until)
    const workload = workloadOf(total.labels)
    const account = Schema.decodeUnknownOption(Account)(total.labels)
    if (Option.isNone(workload) || Option.isNone(account))
      return yield* new MachineProvider.Failed({ message: "its labels do not name a machine of Ren" })
    const size = sizes[total.sandboxType]
    const spans = billed.map(({ interval, seconds, dollars }): MachineProvider.MachineUsage => {
      const durationMs = Math.round((seconds / total.billingMultiplier) * 1000)
      return {
        id: `${sandboxId}:${DateTime.formatIso(interval.start)}`,
        workload: workload.value,
        organizationId: account.value[label.organization],
        spaceId: account.value[label.space],
        endedAt: interval.end,
        compute: {
          machine_id: Machine.ID.make(`mch_${Identifier.suffix(workload.value.id)}`),
          instance_id: sandboxId,
          part: "machine",
          duration_ms: durationMs,
          vcpu_ms: size.vcpu * durationMs,
          memory_mib_ms: size.memoryMiB * durationMs,
        },
        costMicroUsd: Math.round(dollars * 1_000_000),
      }
    })
    if (missing > 0)
      yield* Effect.logWarning(
        `Boat billed ${Math.round(missing)} seconds of sandbox ${sandboxId} ${rangeOf(from, until)} that none of its runs shows. They are not recorded; the next sweep reads them again.`,
      )
    return { spans, isWhole: missing === 0 }
  })

  const logWithoutMachine = Effect.fnUntraced(function* (
    owned: Groups,
    machines: Groups,
    from: DateTime.Utc,
    until: DateTime.Utc,
  ) {
    const secondsIn = (groups: Groups) => Number.sumAll(groups.map((group) => group.seconds))
    const dollarsIn = (groups: Groups) => Number.sumAll(groups.map((group) => group.dollars))
    const seconds = Math.round(secondsIn(owned) - secondsIn(machines))
    const before = yield* Ref.getAndSet(logged, seconds)
    if (seconds <= machines.length + 1 || seconds === before) return
    yield* Effect.logWarning(
      `Boat billed ${seconds} seconds ($${(dollarsIn(owned) - dollarsIn(machines)).toFixed(6)}) ${rangeOf(from, until)} for sandboxes of ${owner} that are no machine: builds of templates, and starts that failed. Ren records no cost for them.`,
    )
  })

  return {
    _tag: "Metered",
    source: "boat",
    read: Effect.fn("BoatUsage.read")(function* (since) {
      const now = yield* DateTime.now
      const until = DateTime.startOf(DateTime.subtractDuration(now, settled), "hour")
      const oldest = DateTime.startOf(DateTime.subtractDuration(now, lookBack), "hour")
      const starts = [
        ...Option.toArray(Option.map(since, (time) => DateTime.subtractDuration(time, readAgain))),
        ...Option.toArray(yield* Ref.get(unread)),
      ]
      const from = DateTime.max(
        oldest,
        DateTime.startOf(
          starts.reduce((first, time) => DateTime.min(first, time), until),
          "hour",
        ),
      )
      const inWindow = yield* groupsOf(label.sandbox, from, until)
      const machines = inWindow.filter((group) => group.value?.startsWith(`${owner}/`))
      const owned = (yield* groupsOf(label.owner, from, until)).filter((group) => group.value === owner)
      const sandboxIds = [...new Set(machines.map((group) => (group.value ?? "").slice(owner.length + 1)))]
      const answers = yield* Effect.forEach(
        sandboxIds,
        (sandboxId) =>
          readSandbox(sandboxId, from, until).pipe(
            Effect.catch((error) =>
              Effect.logWarning(
                `The usage of Boat sandbox ${sandboxId} ${rangeOf(from, until)} could not be read; the next sweep reads it again: ${error.message}`,
              ).pipe(Effect.as({ spans: [], isWhole: false })),
            ),
          ),
        { concurrency: 4 },
      )
      yield* logWithoutMachine(owned, machines, from, until)
      yield* Ref.set(unread, answers.every((answer) => answer.isWhole) ? Option.none() : Option.some(from))
      return answers
        .flatMap((answer) => answer.spans)
        .toSorted((first, second) => DateTime.Order(first.endedAt, second.endedAt))
    }),
  } satisfies MachineProvider.Metered
})

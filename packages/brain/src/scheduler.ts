export * as Scheduler from "./scheduler.js"

import { Context, Duration, Effect, Schema } from "effect"

export const Job = Schema.Literals(["save", "reconcile", "pull", "notes", "health"])
export type Job = typeof Job.Type

export const whenTriggered = "whenTriggered" as const
export type Next = Duration.Duration | typeof whenTriggered

export interface Interface {
  readonly job: (name: Job, run: Effect.Effect<Next>) => Effect.Effect<void>
  readonly trigger: (name: Job) => Effect.Effect<void>
}

export class Service extends Context.Service<Service, Interface>()("@ren/brain/Scheduler") {}

export const StoredTimes = Schema.fromJsonString(Schema.Record(Schema.String, Schema.Int))
export const storedTimesKey = "ren:jobs"

export const failedJobAgainMs = 30_000

const jobLimit = Duration.minutes(5)

export const failedAgain = Duration.millis(failedJobAgainMs)

export const once = (name: Job, run: Effect.Effect<Next>): Effect.Effect<Next> =>
  run.pipe(
    Effect.timeoutOrElse({
      duration: jobLimit,
      orElse: () =>
        Effect.logError(`The job ${name} did not end in ${Duration.format(jobLimit)}`).pipe(Effect.as(failedAgain)),
    }),
    Effect.catchDefect((defect) => Effect.logError(`The job ${name} failed`, defect).pipe(Effect.as(failedAgain))),
  )

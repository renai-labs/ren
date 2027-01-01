export * as ClaudeState from "./claude-state.js"

import { Context, type DateTime, type Effect, type Option } from "effect"

export interface Failure {
  readonly reason: string
  readonly retryAt: DateTime.Utc
}

// oxlint-disable-next-line ren/no-comments -- Only a brain whose `claude` runs in a container of its own has one: on a machine, `claude` starts next to the brain.
export interface Interface {
  readonly failure: Effect.Effect<Option.Option<Failure>>
  readonly retry: Effect.Effect<void>
}

export class Service extends Context.Service<Service, Interface>()("@ren/brain/ClaudeState") {}

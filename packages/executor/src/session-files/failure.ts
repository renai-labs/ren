export * as Failure from "./failure.js"

import { Effect, Schema } from "effect"

export class Failed extends Schema.TaggedError<Failed>()("SessionFiles.Failed", {
  message: Schema.String,
  code: Schema.optionalKey(Schema.String),
  exitCode: Schema.optionalKey(Schema.Int),
}) {}

export const codeOf = (cause: unknown) =>
  cause instanceof Error && "code" in cause && typeof cause.code === "string" ? cause.code : undefined

export const isDiskFull = (failure: Failed) =>
  failure.code === "ENOSPC" || failure.message.includes("No space left on device")

// oxlint-disable-next-line ren/no-comments -- A promise of the file system goes on after an interruption, so the caller waits for it: the next call must not meet a write of this one.
export const attempt = <A>(run: () => Promise<A>) =>
  Effect.uninterruptible(
    Effect.tryPromise({
      try: run,
      catch: (cause) => {
        const code = codeOf(cause)
        return new Failed({ message: cause instanceof Error ? cause.message : String(cause), ...(code && { code }) })
      },
    }),
  )

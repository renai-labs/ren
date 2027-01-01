export * as HandError from "./error.js"

import { DateTime, Duration, Effect, Record, Schema, Struct } from "effect"

export const Kind = Schema.Literals(["retry", "check", "final"]).annotate({ identifier: "HandError.Kind" })
export type Kind = typeof Kind.Type

export const kinds = {
  noHand: "final",
  deviceTypeRemoved: "final",
  deviceRemoved: "final",
  spaceRemoved: "final",
  incompatible: "final",
  clockWrong: "final",
  pipedCommand: "final",
  tooLarge: "final",
  renUnreachable: "retry",
  noToken: "retry",
  stillStarting: "retry",
  startFailed: "retry",
  noCapacity: "retry",
  offline: "retry",
  moving: "retry",
  noAnswer: "retry",
  tokenRefused: "retry",
  folderFailed: "retry",
  lostDuringCall: "check",
  lineDropped: "check",
  executorRestarted: "check",
  contactLost: "check",
  replaced: "check",
} as const satisfies Readonly<Record<string, Kind>>

export const Code = Schema.Literals(Record.keys(kinds)).annotate({ identifier: "HandError.Code" })
export type Code = typeof Code.Type

export interface Metadata extends Schema.Schema.Type<typeof Metadata> {}
export const Metadata = Schema.Struct({
  kind: Kind,
  code: Schema.String,
  retryAt: Schema.NullOr(Schema.DateTimeUtcFromString),
}).annotate({ identifier: "HandError.Metadata" })

export class Failed extends Schema.TaggedError<Failed>()("HandError.Failed", {
  code: Code,
  what: Schema.String,
  retryAt: Schema.NullOr(Schema.DateTimeUtc),
  // oxlint-disable-next-line ren/no-comments -- Only a spawn that failed can say this. Every other call can come after a command that ran, such as the read of its output.
  isNotStarted: Schema.optionalKey(Schema.Boolean),
}) {
  get kind(): Kind {
    return kinds[this.code]
  }

  override get message(): string {
    const what = this.isNotStarted ? `${this.what} The command did not run.` : this.what
    switch (this.kind) {
      case "retry":
        if (this.code === "offline") return `${what} Try again when the device is online.`
        if (this.code === "moving") return `${what} Try again after the move.`
        return `${what} Try again ${this.retryAt ? `at ${DateTime.formatIso(this.retryAt)}` : "now"}.`
      case "check":
        return `${this.what} The command may have run. Check before you run it again.`
      case "final":
        if (this.code === "pipedCommand")
          return `${this.what} The command did not run. Do not retry this form. Run the pipeline in a single shell command.`
        return `${what} Do not retry. Continue without file and shell tools, or tell the user.`
    }
  }
}

export const failed = (code: Code, what: string, retryAt: DateTime.Utc | null = null) =>
  new Failed({ code, what, retryAt })

export const notStarted = (failure: Failed) =>
  failure.kind === "check"
    ? failure
    : new Failed({ ...Struct.pick(failure, ["code", "what", "retryAt"]), isNotStarted: true })

export const retryAfter = Duration.seconds(30)

export const retryLater = (code: "renUnreachable" | "noToken" | "stillStarting" | "startFailed", what: string) =>
  Effect.flatMap(DateTime.now, (now) => Effect.fail(failed(code, what, DateTime.addDuration(now, retryAfter))))

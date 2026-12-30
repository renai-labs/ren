export * as HandError from "./error.js"

import { DateTime, Duration, Effect, Record, Schema } from "effect"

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
}) {
  get kind(): Kind {
    return kinds[this.code]
  }

  override get message(): string {
    switch (this.kind) {
      case "retry":
        if (this.code === "offline") return `${this.what} The command did not run. Try again when the device is online.`
        if (this.code === "moving") return `${this.what} The command did not run. Try again after the move.`
        return `${this.what} The command did not run. Try again ${this.retryAt ? `at ${DateTime.formatIso(this.retryAt)}` : "now"}.`
      case "check":
        return `${this.what} The command may have run. Check before you run it again.`
      case "final":
        if (this.code === "pipedCommand")
          return `${this.what} The command did not run. Do not retry this form. Run the pipeline in a single shell command.`
        return `${this.what} The command did not run. Do not retry. Continue without file and shell tools, or tell the user.`
    }
  }
}

export const failed = (code: Code, what: string, retryAt: DateTime.Utc | null = null) =>
  new Failed({ code, what, retryAt })

export const retryAfter = Duration.seconds(30)

export const retryLater = (code: "renUnreachable" | "noToken" | "stillStarting" | "startFailed", what: string) =>
  Effect.flatMap(DateTime.now, (now) => Effect.fail(failed(code, what, DateTime.addDuration(now, retryAfter))))

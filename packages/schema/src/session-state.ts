export * as SessionState from "./session-state.js"

import { Schema } from "effect"
import { Drive } from "./drive.js"

export interface Live extends Schema.Schema.Type<typeof Live> {}
export const Live = Schema.Struct({
  unsavedSince: Schema.NullOr(Schema.DateTimeUtc).annotate({
    description: "The oldest change that is not in Ren yet.",
  }),
  claude: Schema.NullOr(Schema.Struct({ reason: Schema.String, retryAt: Schema.DateTimeUtc })),
  files: Schema.Array(
    Schema.Struct({
      kind: Drive.Kind,
      path: Schema.String.annotate({ description: "The file’s path inside its drive." }),
      state: Schema.Literals(["saving", "waiting", "failed"]),
      reason: Schema.NullOr(Schema.String),
    }),
  ).annotate({ description: "The files that a device has and the drive does not have yet." }),
}).annotate({ identifier: "SessionState.Live", description: "What only the brain knows." })

export type Line =
  | { readonly state: "cannotStart"; readonly reason: string }
  | { readonly state: "startFailed"; readonly reason: string; readonly retryAt: Date | null }
  | { readonly state: "stopped" }
  | { readonly state: "startingLong" }
  | { readonly state: "brainChanging"; readonly to: string }
  | { readonly state: "reconnecting"; readonly retryAt: Date }
  | { readonly state: "unread"; readonly reason: string }
  | {
      readonly state: "deviceOffline"
      readonly name: string
      readonly since: Date
      readonly isWaiting: boolean
    }
  | { readonly state: "deviceRemoved"; readonly name: string }
  | { readonly state: "handFailed"; readonly reason: string; readonly retryAt: Date | null }
  | { readonly state: "noCapacity"; readonly retryAt: Date }
  | { readonly state: "handStartingLong" }
  | { readonly state: "notSaved"; readonly since: Date }
  | {
      readonly state: "moving"
      readonly name: string
      readonly folder: string | null
      readonly offline: { readonly name: string; readonly copiedAt: Date | null } | null
    }
  | { readonly state: "moveFailed"; readonly name: string; readonly reason: string }
  | { readonly state: "claudeFailed"; readonly retryAt: Date }
  | { readonly state: "driveFailed"; readonly files: ReadonlyArray<{ readonly path: string; readonly reason: string }> }
  | { readonly state: "copyFailed"; readonly name: string; readonly reason: string; readonly copiedAt: Date | null }

export const order = [
  "cannotStart",
  "startFailed",
  "stopped",
  "startingLong",
  "brainChanging",
  "reconnecting",
  "unread",
  "moving",
  "moveFailed",
  "deviceOffline",
  "deviceRemoved",
  "handFailed",
  "noCapacity",
  "handStartingLong",
  "notSaved",
  "claudeFailed",
  "driveFailed",
  "copyFailed",
] as const satisfies ReadonlyArray<Line["state"]>

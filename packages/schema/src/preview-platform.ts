export * as PreviewPlatform from "./preview-platform.js"

import { Schema } from "effect"

export const Name = Schema.Literals(["web", "ios", "android"]).annotate({ identifier: "PreviewPlatform.Name" })
export type Name = typeof Name.Type

export const labels: Readonly<Record<Name, string>> = { web: "Web", ios: "iOS", android: "Android" }

export const State = Schema.Literals(["checking", "ready", "setupRequired", "unsupported", "unableToVerify"]).annotate({
  identifier: "PreviewPlatform.State",
  description:
    "`setupRequired`: the computer can show the platform once `missing` is there. `unsupported`: no setup on this computer helps, or its machine template must be fixed. `unableToVerify`: the check did not end or could not be made.",
})
export type State = typeof State.Type

export interface Missing extends Schema.Schema.Type<typeof Missing> {}
export const Missing = Schema.Struct({
  name: Schema.String.annotate({ description: "What is missing, such as Android Emulator or Xcode." }),
  howTo: Schema.String.annotate({ description: "How a person or an agent adds it, and what only a person can do." }),
  sizeBytes: Schema.optionalKey(Schema.Int).annotate({
    description: "How much it downloads. Left out when the computer does not know it: never guess it.",
  }),
}).annotate({ identifier: "PreviewPlatform.Missing" })

export interface Readiness extends Schema.Schema.Type<typeof Readiness> {}
export const Readiness = Schema.Struct({
  platform: Name,
  state: State,
  detail: Schema.NullOr(Schema.String).annotate({ description: "One sentence for a person on why. Null when ready." }),
  missing: Schema.Array(Missing),
  template: Schema.optionalKey(Schema.String).annotate({
    description:
      "The name of the machine template that declares the platform but does not give what it needs. Only a fix of the template helps: install nothing.",
  }),
}).annotate({
  identifier: "PreviewPlatform.Readiness",
  description: "Whether a computer can show a running app on one platform.",
})

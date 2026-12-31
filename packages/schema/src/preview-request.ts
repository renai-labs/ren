export * as PreviewRequest from "./preview-request.js"

import { Schema } from "effect"
import { Identifier } from "./identifier.js"
import { PreviewPlatform } from "./preview-platform.js"

export const ID = Identifier.make("prq", "PreviewRequest.ID")
export type ID = typeof ID.Type

const words = (maximumLength: number) => Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(maximumLength))

export interface Step extends Schema.Schema.Type<typeof Step> {}
export const Step = Schema.Struct({
  name: words(80).annotate({
    description:
      "What Ren installs, such as Android Emulator, or what the person does, such as Install Xcode or Accept the Android SDK license.",
  }),
  detail: words(300).annotate({ description: "What it is for, or how the person does it." }),
  by: Schema.Literals(["ren", "person"]).annotate({ description: "Who does it." }),
  sizeBytes: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThan(0))).annotate({
    description: "How much it downloads. Only the number that preview_platforms gave: leave it out otherwise.",
  }),
}).annotate({ identifier: "PreviewRequest.Step" })

export interface Device extends Schema.Schema.Type<typeof Device> {}
export const Device = Schema.Struct({
  name: words(120).annotate({ description: "The name from list_devices." }),
  detail: words(120).annotate({ description: "Whose it is, or what kind of machine, and if using it can cost money." }),
  isOnline: Schema.Boolean,
}).annotate({ identifier: "PreviewRequest.Device" })

const Base = {
  platform: PreviewPlatform.Name,
  detail: Schema.optionalKey(words(300)).annotate({
    description: "One sentence on what is there already, or on what the last check found.",
  }),
}

export const Input = Schema.Union([
  Schema.Struct({
    ...Base,
    ask: Schema.Literal("install").annotate({ description: "May Ren install these parts on the chat’s device?" }),
    steps: Schema.Array(Step).check(Schema.isMinLength(1), Schema.isMaxLength(12)),
  }),
  Schema.Struct({
    ...Base,
    ask: Schema.Literal("manual").annotate({ description: "Steps that only the person can do, at the device." }),
    steps: Schema.Array(Step).check(Schema.isMinLength(1), Schema.isMaxLength(12)),
  }),
  Schema.Struct({
    ...Base,
    ask: Schema.Literal("device").annotate({ description: "On which other device should the platform run?" }),
    devices: Schema.Array(Device).check(Schema.isMinLength(1), Schema.isMaxLength(12)),
  }),
  Schema.Struct({
    ...Base,
    ask: Schema.Literal("withdraw").annotate({
      description: "Close the open request for this platform, because the person ended it in their own words.",
    }),
  }),
])
export type Input = typeof Input.Type

export const Info = Schema.Struct({ id: ID, request: Input }).annotate({
  identifier: "PreviewRequest.Info",
  description: "What the agent asks a person before it can show an app on a platform.",
})
export type Info = typeof Info.Type

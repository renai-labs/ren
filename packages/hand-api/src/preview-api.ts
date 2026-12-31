export * as PreviewApi from "./preview-api.js"

import { Preview } from "@ren/schema/preview"
import { PreviewPlatform } from "@ren/schema/preview-platform"
import { PreviewDevice } from "@ren/schema/preview-device"
import { Session } from "@ren/schema/session"
import { ErrorReporter, Schema } from "effect"
import { Rpc, RpcGroup } from "effect/rpc"

export const answerWithinMs = {
  "preview.attach": 120_000,
  "preview.act": 75_000,
  "preview.platforms": 45_000,
} as const

export const maxWaitMs = 30_000

export interface AttachInput extends Schema.Schema.Type<typeof AttachInput> {}
export const AttachInput = Schema.Struct({
  sessionID: Session.ID.annotate({ description: "The root chat whose app this is." }),
  port: Preview.Port,
  directory: Schema.String.annotate({ description: "The folder of the chat on this machine." }),
  path: Preview.Path.annotate({ description: "The page that proves that the app answers." }),
  waitMs: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: maxWaitMs })).annotate({
    description: "How long to wait for an app that still starts.",
  }),
  device: Schema.optionalKey(PreviewDevice.Reference).annotate({
    description: "The port serves an Expo Device Hub, and the preview shows this one device of it.",
  }),
  mayUseRunningDevice: Schema.optionalKey(Schema.Boolean).annotate({
    description: "The person agreed to show a device that this chat did not start.",
  }),
  onlyRunning: Schema.optionalKey(Schema.Boolean).annotate({
    description: "Nobody asked for this look, so a device that is off stays off.",
  }),
}).annotate({ identifier: "Executor.PreviewAttachInput" })

export interface Attached extends Schema.Schema.Type<typeof Attached> {}
export const Attached = Schema.Struct({
  runID: Preview.RunID.annotate({
    description: "Names the process that serves the port now. The same process keeps its id.",
  }),
  status: Schema.Int.annotate({ description: "What the app answered for the page." }),
  model: Schema.optionalKey(Schema.String).annotate({ description: "Of a device: its name and version, for people." }),
  isOwnDevice: Schema.optionalKey(Schema.Boolean).annotate({ description: "This chat started the device." }),
}).annotate({ identifier: "Executor.PreviewAttached" })

export class AttachError extends Schema.TaggedError<AttachError>()("PreviewAttachError", {
  reason: Schema.Literals(["notRunning", "notOwned", "noAnswer", "unsupported"]),
  message: Schema.String,
  readiness: Schema.optionalKey(PreviewPlatform.Readiness).annotate({
    description: "Why this computer cannot show the platform of the device, as its own check says.",
  }),
  needsConsent: Schema.optionalKey(Schema.Boolean).annotate({
    description: "This chat did not start the device that runs, so a person has to agree first.",
  }),
}) {
  override readonly [ErrorReporter.ignore] = true
}

export class ActError extends Schema.TaggedError<ActError>()("PreviewActError", {
  message: Schema.String,
}) {
  override readonly [ErrorReporter.ignore] = true
}

export class RunGoneError extends Schema.TaggedError<RunGoneError>()("PreviewRunGoneError", {
  runID: Preview.RunID,
}) {
  override readonly [ErrorReporter.ignore] = true
}

const Run = { runID: Preview.RunID }

export interface PlatformsInput extends Schema.Schema.Type<typeof PlatformsInput> {}
export const PlatformsInput = Schema.Struct({
  checkAgain: Schema.Boolean.annotate({
    description: "Drop what the machine found before, such as after an install.",
  }),
  waitMs: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: maxWaitMs })).annotate({
    description: "How long to wait for checks that still run. 0 answers at once with `checking` for each of them.",
  }),
}).annotate({ identifier: "Executor.PreviewPlatformsInput" })

export const Rpcs = RpcGroup.make(
  Rpc.make("preview.platforms", {
    payload: PlatformsInput,
    success: Schema.Array(PreviewPlatform.Readiness),
  }),
  Rpc.make("preview.attach", { payload: AttachInput, success: Attached, error: AttachError }),
  Rpc.make("preview.lease", {
    payload: {
      ...Run,
      grants: Schema.Array(
        Schema.Struct({
          id: Preview.GrantID,
          forMs: Schema.Int,
          person: Schema.optionalKey(Schema.Struct({ id: Schema.String, name: Schema.NullOr(Schema.String) })).annotate(
            { description: "Who looks, so that people see who controls a device." },
          ),
        }),
      ).annotate({
        description: "Every view that may reach the app, and for how long. A view that is not here ends at once.",
      }),
    },
    error: RunGoneError,
  }),
  Rpc.make("preview.stop", {
    payload: Run,
    success: Schema.Struct({
      hasStoppedApp: Schema.Boolean.annotate({
        description: "False: this chat did not start the app, so the app goes on.",
      }),
      hasStoppedDevice: Schema.optionalKey(Schema.Boolean).annotate({
        description: "Of a device. False: this chat did not start it, so it stays on.",
      }),
    }),
    error: RunGoneError,
  }),
  Rpc.make("preview.act", {
    payload: { ...Run, action: PreviewDevice.Action },
    success: Schema.Struct({ tree: Schema.optionalKey(PreviewDevice.Tree) }),
    error: Schema.Union([RunGoneError, ActError]),
  }),
)

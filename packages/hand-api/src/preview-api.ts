export * as PreviewApi from "./preview-api.js"

import { Preview } from "@ren/schema/preview"
import { PreviewPlatform } from "@ren/schema/preview-platform"
import { Session } from "@ren/schema/session"
import { ErrorReporter, Schema } from "effect"
import { Rpc, RpcGroup } from "effect/rpc"

export const answerWithinMs = { "preview.attach": 75_000, "preview.platforms": 45_000 } as const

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
}).annotate({ identifier: "Executor.PreviewAttachInput" })

export interface Attached extends Schema.Schema.Type<typeof Attached> {}
export const Attached = Schema.Struct({
  runID: Preview.RunID.annotate({
    description: "Names the process that serves the port now. The same process keeps its id.",
  }),
  status: Schema.Int.annotate({ description: "What the app answered for the page." }),
}).annotate({ identifier: "Executor.PreviewAttached" })

export class AttachError extends Schema.TaggedError<AttachError>()("PreviewAttachError", {
  reason: Schema.Literals(["notRunning", "notOwned", "noAnswer", "unsupported"]),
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
      grants: Schema.Array(Schema.Struct({ id: Preview.GrantID, forMs: Schema.Int })).annotate({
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
    }),
    error: RunGoneError,
  }),
)

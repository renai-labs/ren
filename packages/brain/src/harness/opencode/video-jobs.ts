export * as VideoJobs from "./video-jobs.js"

import { BlobStore } from "@opencode/core/blob-store"
import { Environment } from "@opencode/core/environment/index"
import { Job } from "@opencode/core/job"
import { KV } from "@opencode/core/kv"
import { Session } from "@opencode/core/session"
import { VideoGenerateTool } from "@opencode/core/tool/plugin/video-generate"
import { VideoGeneration } from "@opencode/core/video-generation"
import { Plugin } from "@opencode/plugin/effect"
import { VideoID } from "@opencode/schema/generate"
import { SessionMessage } from "@opencode/schema/session-message"
import type { Session as SessionSchema } from "@opencode/schema/session"
import type { Location } from "@opencode/schema/location"
import { Context, Duration, Effect, Option, Schema, type Scope, Struct } from "effect"
import path from "node:path"

const Running = Schema.Struct({
  status: Schema.Literal("running"),
  remote: Schema.NonEmptyString,
  model: Schema.Struct({ providerID: Schema.String, id: Schema.String }),
  created: Schema.Finite,
})

// oxlint-disable-next-line ren/no-comments -- What a chat keeps of a video job in its tool result, so that another machine can wait for the same job. `remote` is the job’s ID at the model’s endpoint, which Ren only passes back.
export const Kept = Schema.Struct({
  jobID: VideoID,
  path: Schema.NonEmptyString,
  remote: Schema.NonEmptyString,
  provider: Schema.NonEmptyString,
  modelID: Schema.NonEmptyString,
  created: Schema.Finite,
})
export interface Kept extends Schema.Schema.Type<typeof Kept> {}

export const keptOf = Schema.decodeUnknownOption(Kept)

// oxlint-disable-next-line ren/no-comments -- OpenCode stops asking for a video this long after its submission.
const deadline = Duration.hours(2)

export const isOpen = (job: Kept, now: number) => now - job.created < Duration.toMillis(deadline)

const rowOf = Schema.decodeUnknownOption(Running)

// oxlint-disable-next-line ren/no-comments -- OpenCode's own key of a video job (its video-generation.ts), pinned by the restore test.
const keyOf = (id: string) => `video:${id}`

export type Services = BlobStore.Service | Job.Service | KV.Service | Session.Service | VideoGeneration.Service

export interface Interface {
  readonly plugin: ReturnType<typeof Plugin.define>
  readonly resume: (
    chat: Location.Ref & { readonly id: SessionSchema.ID },
    files: Environment.Files,
    job: Kept,
    options: { readonly isRestoredAgain: boolean },
  ) => Effect.Effect<void>
}

const StartedJob = Schema.Struct({ jobID: VideoID, path: Schema.NonEmptyString })
const startedOf = Schema.decodeUnknownOption(StartedJob)

export const make = Effect.fn("VideoJobs.make")(function* (services: Context.Context<Services>) {
  const scope = yield* Effect.scope
  const kv = Context.get(services, KV.Service)
  const kept = Effect.fn("VideoJobs.kept")(function* (metadata: unknown) {
    const started = startedOf(metadata)
    if (Option.isNone(started)) return Option.none<Kept>()
    return Option.map(rowOf(yield* kv.get(keyOf(started.value.jobID))), (row): Kept => ({
      ...started.value,
      remote: row.remote,
      provider: row.model.providerID,
      modelID: row.model.id,
      created: row.created,
    }))
  })
  return {
    plugin: Plugin.define({
      id: "ren.video-jobs",
      effect: (context) =>
        context.tool.hook("execute.after", (event) =>
          Effect.gen(function* () {
            if (event.tool !== VideoGenerateTool.name || event.status !== "completed") return
            const job = yield* kept(event.result.metadata)
            if (Option.isSome(job))
              event.result = Struct.assign(event.result, {
                metadata: Struct.assign(event.result.metadata ?? {}, job.value),
              })
          }),
        ),
    }),
    resume: Effect.fn("VideoJobs.resume")(function* (chat, files, job, options) {
      // oxlint-disable-next-line ren/no-comments -- The restore that stopped half way began this wait, and a second one would tell the chat about the same video twice.
      if (options.isRestoredAgain && Boolean(yield* kv.get(keyOf(job.jobID)))) return
      yield* kv.set(keyOf(job.jobID), {
        status: "running",
        remote: job.remote,
        model: { providerID: job.provider, id: job.modelID },
        location: {
          directory: chat.directory,
          ...(chat.workspaceID && { workspaceID: chat.workspaceID }),
        },
        created: job.created,
        sessionID: chat.id,
        name: path.basename(job.path),
      })
      yield* VideoGenerateTool.track({
        jobs: Context.get(services, Job.Service),
        sessions: Context.get(services, Session.Service),
        videos: Context.get(services, VideoGeneration.Service),
        blobs: Context.get(services, BlobStore.Service),
        files,
        scope,
        notificationID: SessionMessage.ID.create(),
        sessionID: chat.id,
        videoID: job.jobID,
        path: job.path,
      })
    }),
  } satisfies Interface
}) satisfies (services: Context.Context<Services>) => Effect.Effect<Interface, never, Scope.Scope>

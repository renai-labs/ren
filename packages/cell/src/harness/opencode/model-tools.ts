export * as OpenCodeModelTools from "./model-tools.js"

import { NodeFileSystem } from "@effect/platform-node-shared"
import type { ToolEditor } from "@opencode/plugin/effect/tool"
import type { PermissionDomain } from "@opencode/plugin/effect/permission"
import type { HandConnections } from "@ren/brain/hand/connections"
import { Tool } from "@opencode/schema/tool"
import { ModelTypes } from "@ren/schema/model-types"
import { Session } from "@ren/schema/session"
import { Effect, Layer, Option, Ref, Schema, Struct } from "effect"
import { FetchHttpClient } from "effect/http"
import { basename } from "node:path"
import { Decisions } from "../../decisions.js"
import { ProviderHttp } from "../../provider-http.js"
import { Transcription } from "../../transcription.js"
import { WorkspaceFiles } from "../../workspace-files.js"
import type { HarnessConfig } from "../config.js"
import type { Harness } from "../harness.js"

export interface Input {
  readonly current: Ref.Ref<HarnessConfig.Snapshot>
  readonly sessionId: string
  readonly directory: string
  readonly connections: Option.Option<HandConnections.Interface>
  readonly keyFor: Harness.Refresh
  readonly permission: PermissionDomain
  readonly headers: (call: {
    readonly sessionID: string
    readonly agent: string
  }) => Effect.Effect<Record<string, string>>
}

const TranscribeInput = Transcription.Parameters.mapFields((fields) => ({
  ...fields,
  file: Schema.NonEmptyString.annotate({ description: "Workspace path of the audio file to transcribe." }),
}))

const available = (snapshot: HarnessConfig.Snapshot, type: ModelTypes.Type) =>
  snapshot.models.some((endpoint) =>
    endpoint.models.some((model) => model.type === ModelTypes.modelType[type] && !model.unconfirmed),
  )

const work: Readonly<Record<ModelTypes.Type, string>> = {
  image_generation: "making images",
  image_edit: "editing images",
  video_generation: "making videos",
  video_edit: "editing videos",
  audio_speech: "speech",
  audio_transcription: "transcription",
  decisions: "decisions",
  realtime: "realtime audio",
}

// oxlint-disable-next-line ren/no-comments -- A media tool runs only the model its settings set; nothing is picked in its place, and a call names none.
export const resolve = (
  snapshot: Pick<HarnessConfig.Snapshot, "models" | "closed">,
  type: ModelTypes.Type,
  ref: ModelTypes.ModelRef | undefined,
) => {
  if (!ref)
    return Effect.fail(
      new Tool.Error({
        message: `No model is set for ${work[type]}. An admin can choose one in Settings › Providers.`,
      }),
    )
  const endpoint = snapshot.models.find((each) => each.id === ref.providerId)
  const model = endpoint?.models.find((each) => each.id === ref.modelId)
  const refused = (reason: string) =>
    Effect.fail(
      new Tool.Error({
        message: `The model set for ${work[type]} (${ref.providerId}/${ref.modelId}) can’t run now: ${reason} Ren doesn’t use another model or connection. An admin can choose another in Settings › Providers.`,
      }),
    )
  if (!endpoint || !model)
    return refused(snapshot.closed[ref.providerId] ?? `${ref.providerId} doesn’t list ${ref.modelId} now.`)
  if (!ModelTypes.serves(model, type)) return refused(`the model can’t do ${work[type]}.`)
  if (model.unconfirmed) return refused("Ren can’t confirm that its connection pays for it.")
  return Effect.succeed({ endpoint, model, ref: `${endpoint.id}/${model.id}` })
}

const select = Effect.fn("OpenCodeModelTools.select")(function* (
  input: Pick<Input, "current" | "sessionId" | "keyFor">,
  type: ModelTypes.Type,
  agentName: string | undefined,
) {
  const current = yield* Ref.get(input.current)
  const chat = current.chats.get(input.sessionId)
  const agent =
    chat &&
    [chat.resolved.primary, ...chat.resolved.subagents].find(
      (agent) => agent.name === (agentName ?? chat.resolved.primary.name),
    )
  if (!agent) return yield* new Tool.Error({ message: "No executing agent is configured." })
  const found = yield* resolve(current, type, agent.defaultModels?.[type])
  return {
    agent: agent.name,
    provider: found.endpoint,
    model: found.model.gateway ?? found.model.id,
    key: ProviderHttp.key(found.endpoint, input.keyFor),
    ref: found.ref,
  }
})

export const register = (editor: ToolEditor, input: Input) => {
  const snapshot = Ref.getUnsafe(input.current)
  const files = Layer.provide(
    Option.match(input.connections, {
      onNone: () => WorkspaceFiles.layerLocal(input.directory),
      onSome: (connections) => WorkspaceFiles.layerEnvironment(connections, Session.ID.make(input.sessionId)),
    }),
    NodeFileSystem.layer,
  )
  if (available(snapshot, "audio_transcription"))
    editor.add({
      name: "audio_transcription",
      description: "Transcribe a workspace audio file with the transcription model set in Settings › Providers.",
      input: TranscribeInput,
      output: Transcription.Output,
      options: { codemode: true },
      execute: (args, context) =>
        Effect.gen(function* () {
          const selected = yield* select(input, "audio_transcription", context.agent)
          yield* input.permission.assert({
            action: "audio_transcription",
            resources: [selected.ref],
            sessionID: context.sessionID,
            agent: context.agent,
          })
          return {
            output: yield* Effect.gen(function* () {
              const workspace = yield* WorkspaceFiles.Service
              return yield* Transcription.transcribe(selected.provider, selected.key, {
                ...Struct.omit(args, ["file"]),
                model: selected.model,
                file: new File([yield* workspace.read(args.file)], basename(args.file)),
                headers: yield* input.headers(context),
              })
            }).pipe(Effect.provide(files)),
          }
        }).pipe(
          Effect.provide(FetchHttpClient.layer),
          Effect.scoped,
          Effect.mapError((error) => new Tool.Error({ message: error.message, error })),
        ),
    })
  if (available(snapshot, "decisions"))
    editor.add({
      name: "decisions",
      description:
        "Answer named predicate, choice, or score questions about input with the decisions model set in Settings › Providers. Refusals are returned per question.",
      input: Decisions.Parameters,
      output: Decisions.Output,
      options: { codemode: true },
      execute: (args, context) =>
        Effect.gen(function* () {
          const selected = yield* select(input, "decisions", context.agent)
          yield* input.permission.assert({
            action: "decisions",
            resources: [selected.ref],
            sessionID: context.sessionID,
            agent: context.agent,
          })
          return {
            output: yield* Decisions.decide(selected.provider, selected.key, {
              ...args,
              model: selected.model,
              headers: yield* input.headers(context),
            }),
          }
        }).pipe(
          Effect.provide(FetchHttpClient.layer),
          Effect.mapError((error) => new Tool.Error({ message: error.message, error })),
        ),
    })
}

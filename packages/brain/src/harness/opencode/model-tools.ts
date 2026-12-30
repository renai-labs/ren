export * as OpenCodeModelTools from "./model-tools.js"

import { AI, ai } from "@opencode/ai/effect"
import { openaiCompatible } from "@opencode/ai/providers/openai-compatible"
import type { Environment } from "@opencode/core/environment/index"
import { Mime } from "@opencode/core/mime"
import { Model } from "@opencode/core/model"
import { ClassifyTool } from "@opencode/core/tool/plugin/classify"
import { ImageGenerateTool } from "@opencode/core/tool/plugin/image-generate"
import { VideoGenerateTool } from "@opencode/core/tool/plugin/video-generate"
import type { Plugin } from "@opencode/plugin/effect"
import type { ToolEditor } from "@opencode/plugin/effect/tool"
import { TranscriptionResult } from "@opencode/schema/generate"
import { Provider } from "@opencode/schema/provider"
import { Tool } from "@opencode/schema/tool"
import { ModelTypes } from "@ren/schema/model-types"
import { Effect, Option, Redacted, Ref, Result, Schema, Struct } from "effect"
import { Base64 } from "effect/encoding"
import { HttpClientRequest } from "effect/http"
import path from "node:path"
import type { HarnessConfig } from "../config.js"
import type { Harness } from "../harness.js"

interface CallOf {
  readonly sessionID: string
  readonly agent: string
}

export interface Input {
  readonly current: Ref.Ref<HarnessConfig.Snapshot>
  readonly sessionId: string
  readonly directory: string
  readonly files: Effect.Effect<Environment.Files, Harness.NotFound>
  readonly keyFor: Harness.Refresh
  readonly permission: Plugin.Context["permission"]
  readonly transcribe: Plugin.Context["experimental"]["generate"]["transcription"]
  readonly headers: (call: CallOf) => Effect.Effect<Record<string, string>>
}

const TranscribeInput = Schema.Struct({
  file: Schema.NonEmptyString.annotate({ description: "Workspace path of the audio file to transcribe." }),
  language: Schema.optionalKey(Schema.NonEmptyString).annotate({
    description: "The language spoken in the audio, as an ISO 639-1 code such as en.",
  }),
  prompt: Schema.optionalKey(Schema.NonEmptyString).annotate({
    description: "Names and terms in the audio, for a model that takes a hint.",
  }),
})

const SpeakInput = Schema.Struct({
  text: Schema.NonEmptyString.annotate({ description: "What to say." }),
  voice: Schema.NonEmptyString.annotate({
    description:
      "The model’s own name for the voice, such as alloy, coral or onyx on OpenAI, hannah or troy on Groq, or English_expressive_narrator on MiniMax.",
  }),
  format: Schema.optionalKey(Schema.Literals(["mp3", "wav", "opus", "aac", "flac"])).annotate({
    description: "Leave out unless someone asks for a format: the model picks one that it can make.",
  }),
  speed: Schema.optionalKey(Schema.Finite.check(Schema.isBetween({ minimum: 0.25, maximum: 4 }))),
  instructions: Schema.optionalKey(Schema.NonEmptyString).annotate({
    description: "How to say it, such as the tone or the pace, for a model that takes instructions.",
  }),
  path: Schema.optionalKey(Schema.NonEmptyString).annotate({
    description: "Workspace path of the audio file to write. Defaults to a new file under .ren/audio.",
  }),
})

const audioExtensions: Readonly<Record<string, string>> = {
  "audio/mpeg": "mp3",
  "audio/wav": "wav",
  "audio/ogg": "ogg",
  "audio/aac": "aac",
  "audio/flac": "flac",
}

const work: Readonly<Record<ModelTypes.Type, string>> = {
  image_generation: "Making images",
  image_edit: "Editing images",
  video_generation: "Making videos",
  video_edit: "Editing videos",
  audio_speech: "Making speech",
  audio_transcription: "Transcribing audio",
  decisions: "Making decisions",
  realtime: "Realtime audio",
}

const place = "Settings → Models"

type Catalog = Pick<HarnessConfig.Snapshot, "models" | "closed">

const lookup = (catalog: Catalog, ref: ModelTypes.ModelRef) => {
  const endpoint = catalog.models.find((each) => each.id === ref.providerId)
  return { endpoint, model: endpoint?.models.find((each) => each.id === ref.modelId) }
}

const find = (catalog: Catalog, operation: ModelTypes.Type, ref: ModelTypes.ModelRef | undefined) => {
  if (!ref || ModelTypes.isNone(ref))
    return Result.fail(`${work[operation]} is off. An admin can turn it on in ${place}.`)
  const { endpoint, model } = lookup(catalog, ref)
  const broken = (reason: string) => Result.fail(`${reason} An admin can fix it in ${place}.`)
  if (!endpoint || !model)
    return broken(catalog.closed[ref.providerId] ?? `${ref.providerId} doesn’t list ${ref.modelId} now.`)
  const name = model.name ?? model.id
  if (!ModelTypes.serves(model, operation)) return broken(`${name} doesn’t support ${work[operation].toLowerCase()}.`)
  if (model.unconfirmed) return broken(`Ren can’t run ${name} on this connection yet.`)
  return Result.succeed({ endpoint, model, ref: `${ref.providerId}/${ref.modelId}` })
}

const defaultsOf = (snapshot: Pick<HarnessConfig.Snapshot, "chats">, sessionId: string) =>
  snapshot.chats.get(sessionId)?.resolved.primary.defaultModels ?? {}

// oxlint-disable-next-line ren/no-comments -- The one thing an agent is told of its models. Undefined when no work has a model: then there is no tool. A model that can’t run keeps its tool, whose answer says why.
const usesOf = (
  input: Pick<Input, "current" | "sessionId">,
  operations: ReadonlyArray<ModelTypes.Type>,
): string | undefined => {
  const snapshot = Ref.getUnsafe(input.current)
  const defaults = defaultsOf(snapshot, input.sessionId)
  const [first, second] = operations.flatMap((operation) => {
    const ref = defaults[operation]
    if (!ref || ModelTypes.isNone(ref)) return []
    return [{ operation, name: lookup(snapshot, ref).model?.name ?? ref.modelId }]
  })
  if (!first) return
  const when = (chosen: typeof first) =>
    chosen.operation === "image_edit" ? `${chosen.name} when you pass images` : chosen.name
  const names = second && second.name !== first.name ? `${when(first)}, or ${when(second)}` : when(first)
  return `Uses ${names}, chosen by the organization.`
}

const resolve = Effect.fnUntraced(function* (input: Pick<Input, "current" | "sessionId">, operation: ModelTypes.Type) {
  const snapshot = yield* Ref.get(input.current)
  const found = find(snapshot, operation, defaultsOf(snapshot, input.sessionId)[operation])
  if (Result.isFailure(found)) return yield* new Tool.Error({ message: `Nothing ran. ${found.failure}` })
  return found.success
})

const claimed =
  (input: Pick<Input, "headers">, call: CallOf) =>
  <A, E, R>(run: Effect.Effect<A, E, R>) =>
    Effect.flatMap(input.headers(call), (claims) =>
      run.pipe(AI.withMiddleware((request, send) => send(HttpClientRequest.setHeaders(request, claims)))),
    )

const hasImages = Schema.is(Schema.Struct({ images: Schema.NonEmptyArray(Schema.String) }))

interface Native {
  readonly description: string
  readonly input: Tool.ValueSchema
  readonly operations: ReadonlyArray<ModelTypes.Type>
  readonly operationOf: (args: unknown) => ModelTypes.Type
  readonly file?: { readonly folder: string; readonly prefix: string; readonly extension: string }
}

const native: Readonly<Record<string, Native>> = {
  [ImageGenerateTool.name]: {
    description: ImageGenerateTool.description,
    input: ImageGenerateTool.Input.mapFields(Struct.omit(["model"])),
    operations: ["image_generation", "image_edit"],
    operationOf: (args) => (hasImages(args) ? "image_edit" : "image_generation"),
    file: { folder: "images", prefix: "image", extension: "" },
  },
  [VideoGenerateTool.name]: {
    description: VideoGenerateTool.description,
    input: VideoGenerateTool.Input.mapFields(Struct.omit(["model"])),
    operations: ["video_generation"],
    operationOf: () => "video_generation",
    file: { folder: "videos", prefix: "video", extension: ".mp4" },
  },
  [ClassifyTool.name]: {
    description: ClassifyTool.description,
    input: ClassifyTool.Input.mapFields(Struct.omit(["model"])),
    operations: ["decisions"],
    operationOf: () => "decisions",
  },
}

export const nativeNames = Object.keys(native)

const bind = (editor: ToolEditor, input: Input) => {
  for (const [name, tool] of Object.entries(native)) {
    const uses = usesOf(input, tool.operations)
    if (!uses) {
      editor.remove(name)
      continue
    }
    // oxlint-disable-next-line ren/no-comments -- OpenCode has the tool only while some connection lists a model of its type.
    if (!editor.get(name))
      editor.add({
        name,
        description: tool.description,
        input: tool.input,
        options: { codemode: true },
        execute: () => Effect.fail(new Tool.Error({ message: "Nothing ran. The model isn’t ready yet. Try again." })),
      })
    editor.update(name, (found) => {
      const run = found.execute
      found.description = `${tool.description}\n${uses}`
      found.input = tool.input
      found.execute = (args, context) =>
        Effect.gen(function* () {
          const operation = tool.operationOf(args)
          const selected = yield* resolve(input, operation)
          const file = tool.file
          const target =
            file &&
            path.resolve(input.directory, ".ren", file.folder, `${file.prefix}_${crypto.randomUUID()}${file.extension}`)
          return yield* run({ ...(target && { path: target }), ...args, model: selected.ref }, context).pipe(
            claimed(input, context),
          )
        })
    })
  }
}

export const register = (editor: ToolEditor, input: Input) => {
  bind(editor, input)
  // oxlint-disable-next-line ren/no-comments -- OpenCode's own tools ask this for a file outside the chat's folder, and the limits of a cloud hand answer it.
  const reach = (file: string, call: Pick<Tool.Context, "sessionID" | "agent">) => {
    const isInside = path.relative(input.directory, file).split("/").at(0) !== ".."
    return isInside
      ? Effect.void
      : input.permission.assert({
          action: "external_directory",
          resources: [path.join(path.dirname(file), "*")],
          sessionID: call.sessionID,
          agent: call.agent,
        })
  }
  const transcribes = usesOf(input, ["audio_transcription"])
  if (transcribes)
    editor.add({
      name: "audio_transcription",
      description: `Transcribe a workspace audio file. ${transcribes}`,
      input: TranscribeInput,
      output: TranscriptionResult,
      options: { codemode: true },
      execute: (args, context) =>
        Effect.gen(function* () {
          const selected = yield* resolve(input, "audio_transcription")
          yield* input.permission.assert({
            action: "audio_transcription",
            resources: [selected.ref],
            sessionID: context.sessionID,
            agent: context.agent,
          })
          const source = path.resolve(input.directory, args.file)
          yield* reach(source, context)
          const files = yield* input.files
          const { bytes } = yield* files.read(source)
          // oxlint-disable-next-line ren/no-comments -- MP4 and WebM name the container: a voice recording in one looks like a video.
          const mime = Mime.detectMedia(bytes)?.replace(/^video\//u, "audio/")
          if (!mime?.startsWith("audio/"))
            return yield* new Tool.Error({ message: `Nothing ran. ${args.file} is not an audio file.` })
          return {
            output: yield* input
              .transcribe({
                ...Struct.pick(args, ["language", "prompt"]),
                model: Model.Ref.make({
                  providerID: Provider.ID.make(selected.endpoint.id),
                  id: Model.ID.make(selected.model.id),
                }),
                audio: { data: Base64.encode(bytes), mime },
              })
              .pipe(
                claimed(input, context),
                Effect.mapError((error) => (error instanceof Error ? error : new Error(String(error)))),
              ),
          }
        }).pipe(Effect.mapError((error) => new Tool.Error({ message: error.message, error }))),
    })
  const speaks = usesOf(input, ["audio_speech"])
  if (speaks)
    editor.add({
      name: "generate_speech",
      description: `Speak a text and save the audio in the workspace. Only call this when someone asks for speech or audio. Each call costs money: do not repeat one that worked. ${speaks}`,
      input: SpeakInput,
      output: Schema.Struct({ path: Schema.String, mime: Schema.String }),
      options: { codemode: true },
      execute: (args, context) =>
        Effect.gen(function* () {
          const selected = yield* resolve(input, "audio_speech")
          yield* input.permission.assert({
            action: "generate_speech",
            resources: [selected.ref],
            sessionID: context.sessionID,
            agent: context.agent,
          })
          const stem = path.resolve(input.directory, `.ren/audio/speech_${crypto.randomUUID()}`)
          const asked = args.path && path.resolve(input.directory, args.path)
          if (asked) yield* reach(asked, context)
          yield* input.permission.assert({
            action: "edit",
            resources: [asked ?? `${stem}.${args.format ?? "mp3"}`],
            sessionID: context.sessionID,
            agent: context.agent,
          })
          const endpoint = selected.endpoint
          const key = Option.getOrElse(yield* input.keyFor(endpoint.id), () => endpoint.apiKey).key
          // oxlint-disable-next-line ren/no-comments -- OpenCode gives plugins no speech call, so its speech client runs here.
          const spoken = yield* ai.speech
            .generate({
              ...Struct.pick(args, ["text", "voice", "format", "speed", "instructions"]),
              model: openaiCompatible({
                baseURL: endpoint.baseUrl,
                apiKey: Redacted.value(key),
                ...(endpoint.headers && { headers: endpoint.headers }),
              }).speech(selected.model.gateway ?? selected.model.id),
            })
            .pipe(claimed(input, context))
          const bytes = yield* ai.bytes(spoken.audio)
          const mime = Mime.detectMedia(bytes) ?? spoken.audio.mediaType
          const target = asked ?? `${stem}.${audioExtensions[mime] ?? args.format ?? "mp3"}`
          const files = yield* input.files
          yield* files.write(target, bytes)
          return { output: { path: target, mime } }
        }).pipe(
          Effect.provide(AI.layerFetch),
          Effect.mapError((error) => new Tool.Error({ message: error.message, error })),
        ),
    })
}

export * as ArtifactDevelopment from "./artifact-development.js"

import { Tool } from "@opencode/schema/tool"
import type { HandClient } from "@ren/hand-api/hand-client"
import { Artifact } from "@ren/schema/artifact"
import { Effect, Option, Schema } from "effect"
import { Hex } from "effect/encoding"
import { basename, join } from "node:path"

const root = ".ren/artifacts"

const wrangler = "wrangler@4.149.0"

const Record = Schema.Struct({
  directory: Schema.String,
  baseDeploymentId: Schema.NullOr(Artifact.DeploymentID),
})
type Record = typeof Record.Type

const RecordFile = Schema.fromJsonString(Record)

const encoder = new TextEncoder()

const decoder = new TextDecoder()

const recordPath = (folder: string, id: Artifact.ID) => join(folder, root, id, "base.json")

const readText = (client: HandClient.Client, path: string) =>
  client["files.read"]({ path }).pipe(
    Effect.map((file) => Option.some(decoder.decode(file.bytes))),
    Effect.catchTag("FileNotFoundError", () => Effect.succeed(Option.none<string>())),
  )

// oxlint-disable-next-line ren/no-comments -- Beside the files, never between them: every file in the folder of an artifact is published.
export const remember = (client: HandClient.Client, folder: string, id: Artifact.ID, record: Record) =>
  client["files.write"]({
    path: recordPath(folder, id),
    bytes: encoder.encode(Schema.encodeSync(RecordFile)(record)),
  })

export const recall = (client: HandClient.Client, folder: string, id: Artifact.ID) =>
  Effect.map(readText(client, recordPath(folder, id)), Option.flatMap(Schema.decodeUnknownOption(RecordFile)))

const quoted = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`

const objectsOf = Effect.fnUntraced(function* (client: HandClient.Client, directory: string) {
  const manifest = yield* readText(client, join(directory, Artifact.manifestPath))
  if (Option.isNone(manifest)) return {}
  const read = yield* Schema.decodeUnknownEffect(Artifact.ManifestFile)(manifest.value).pipe(
    Effect.mapError((error) => new Tool.Error({ message: `${Artifact.manifestPath} is not valid: ${error.message}` })),
  )
  return read.durableObjects ?? {}
})

// oxlint-disable-next-line ren/no-comments -- Two drafts can have folders of the same name, such as `dist`, or be of the same artifact. Each has its own configuration and database.
const draftOf = (directory: string) =>
  Effect.map(
    Effect.promise(() => crypto.subtle.digest("SHA-256", encoder.encode(directory))),
    (digest) => `${basename(directory)}-${Hex.encode(new Uint8Array(digest)).slice(0, 16)}`,
  )

// oxlint-disable-next-line ren/no-comments -- The runtime that serves published artifacts, on the folder itself, so an edit shows at once. Its database is a new one in the chat's folder, never the live data.
export const prepare = Effect.fnUntraced(function* (
  client: HandClient.Client,
  input: { readonly folder: string; readonly directory: string; readonly port: number },
) {
  const found = yield* client["files.stat"]({ path: input.directory }).pipe(Effect.option)
  if (Option.isNone(found)) return yield* new Tool.Error({ message: `${input.directory} does not exist.` })
  const objects = yield* objectsOf(client, input.directory)
  const worker = join(input.directory, Artifact.workerPath)
  const hasWorker = Option.isSome(yield* client["files.stat"]({ path: worker }).pipe(Effect.option))
  if (!hasWorker && Object.keys(objects).length > 0)
    return yield* new Tool.Error({
      message: `${Artifact.manifestPath} names Durable Objects, but there is no ${Artifact.workerPath} that exports them.`,
    })
  const own = join(input.folder, root, yield* draftOf(input.directory))
  if (own.startsWith(join(input.directory, "/")))
    return yield* new Tool.Error({ message: "Keep the files of the artifact in a folder of their own." })
  const config = join(own, "wrangler.json")
  const data = join(own, "data")
  yield* client["files.write"]({
    path: config,
    bytes: encoder.encode(
      JSON.stringify(
        {
          name: "artifact",
          compatibility_date: Artifact.compatibilityDate,
          ...(hasWorker && { main: worker, no_bundle: true }),
          assets: { directory: input.directory, ...(hasWorker && { binding: "ASSETS" }) },
          durable_objects: {
            bindings: Object.entries(objects).map(([name, className]) => ({ name, class_name: className })),
          },
          migrations: [...new Set(Object.values(objects))].map((className) => ({
            tag: className,
            new_sqlite_classes: [className],
          })),
        },
        undefined,
        2,
      ),
    ),
  })
  const command = [
    "WRANGLER_SEND_METRICS=false CI=1 BROWSER=none npx --yes",
    wrangler,
    "dev --config",
    quoted(config),
    `--ip 127.0.0.1 --port ${input.port} --inspector-port 0 --live-reload --persist-to`,
    quoted(data),
  ].join(" ")
  return { command, data }
})

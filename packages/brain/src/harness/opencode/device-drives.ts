export * as OpenCodeDeviceDrives from "./device-drives.js"

import { AbsolutePath } from "@opencode/client/effect"
import type { Plugin } from "@opencode/plugin/effect"
import { Tool } from "@opencode/schema/tool"
import { DriveApi } from "@ren/hand-api/drive-api"
import { DriveCopy } from "@ren/hand-api/drive-copy"
import { Drive } from "@ren/schema/drive"
import type { Session } from "@ren/schema/session"
import type { SessionMessage } from "@ren/schema/session/message"
import { Deferred, Duration, Effect, Option, Predicate, Schema, Scope, Semaphore } from "effect"
import { resolve } from "node:path"
import type { HandConnections } from "../../hand/connections.js"
import { DriveFiles } from "../../reference/drive-files.js"
import { OpenCodeCopies } from "./copies.js"
import { OpenCodeHandTools } from "./hand-tools.js"

// oxlint-disable-next-line ren/no-comments -- A tool waits this long for the names of the drive's files. The copy itself never holds up a chat.
const namesWithin = Duration.seconds(5)

const writes = new Set(["edit", "write", "patch"])

const HasPath = Schema.Struct({ path: Schema.String })

const instructions = (folder: string, others: ReadonlyArray<string>) =>
  [
    `The drive of this space is the folder ${folder} on this device. Ren saves each file there by itself: within seconds while you work, and within some minutes later. Put each file that a person wants to keep there. Everything outside of it stays only on this device.`,
    `- The files are copied in the background. ${folder}/.ren-files.txt has the names of all files, and says which ones are not here yet. Read such a file with the read tool before a shell command uses it.`,
    "- A file or folder whose name starts with a dot, such as .git or .env, is never copied, in either direction. The same is true for a few other files that a program can run by itself.",
    "- To delete a file in the drive, use drive_remove. A file that you delete in the folder stays in the drive and comes back.",
    "- If a file has “(from <device>)” in its name, somebody changed the same file at the same time. Both versions are kept.",
    ...others.map((other) => `- ${other} has the files of the organization. It is only for reading.`),
  ].join("\n")

interface OnHand {
  readonly connections: HandConnections.Interface
  readonly sessionId: Session.ID
}

// oxlint-disable-next-line ren/no-comments -- The drives of a chat on a person's own device. On a hand in the cloud they are mounts, and references.ts has them.
export const make = Effect.fnUntraced(function* (input: {
  readonly context: Pick<Plugin.Context, "tool" | "session" | "permission" | "reference">
  // oxlint-disable-next-line ren/no-comments -- None in a folder that has no chat, and for a chat without a hand.
  readonly hand: Option.Option<OnHand>
  readonly folder: string
  readonly drives: () => Drive.OnDevice | undefined
}) {
  const scope = yield* Effect.scope
  const hand = Option.getOrUndefined(input.hand)
  // oxlint-disable-next-line ren/no-comments -- The one opening of each drive in this turn, from its start. A tool that comes meanwhile waits for the same result. One that failed is not here, so the next tool tries again.
  const openings = new Map<Drive.Kind, Deferred.Deferred<void, DriveCopy.Failed>>()
  const made: { copy: DriveCopy.Interface | undefined } = { copy: undefined }
  const making = yield* Semaphore.make(1)
  const failures = new Map<string, string>()

  const folders = () => {
    const found = hand && input.drives()
    if (!found) return []
    return found.drives.map((drive) => ({
      kind: drive.kind,
      access: drive.access,
      description: drive.description,
      folder: DriveApi.folderOf(input.folder, { spaceId: found.spaceId, kind: drive.kind }),
    }))
  }
  const spaceFolder = () => folders().find((each) => each.kind === "space")?.folder
  const placeOf = (path: string) => {
    const absolute = resolve(input.folder, path)
    return folders()
      .filter((each) => absolute.startsWith(`${each.folder}/`))
      .map((each) => ({ kind: each.kind, access: each.access, path: absolute.slice(each.folder.length + 1) }))
      .at(0)
  }

  const copy = Effect.gen(function* () {
    if (made.copy) return made.copy
    const drives = input.drives()
    const links = hand?.connections.links
    if (!drives || !links) return yield* new DriveCopy.Failed({ message: "This chat has no drive on this device." })
    made.copy = yield* DriveCopy.make({
      spaceId: drives.spaceId,
      client: Effect.map(hand.connections.connect(hand.sessionId), (connection) => connection.client),
      ren: links(hand.sessionId),
    }).pipe(Effect.provideService(Scope.Scope, scope))
    yield* made.copy.turnStarted
    return made.copy
  }).pipe(making.withPermits(1))

  const open = Effect.fnUntraced(function* (kind: Drive.Kind) {
    const drive = folders().find((each) => each.kind === kind)
    if (!drive) return
    const going = openings.get(kind)
    if (going) return yield* Deferred.await(going)
    const opening = yield* Deferred.make<void, DriveCopy.Failed>()
    openings.set(kind, opening)
    yield* Effect.flatMap(copy, (made) => made.open(drive)).pipe(
      Effect.onError(() =>
        Effect.sync(() => {
          if (openings.get(kind) === opening) openings.delete(kind)
        }),
      ),
      Deferred.into(opening),
      Effect.withErrorReporting,
      Effect.forkIn(scope),
    )
    yield* Deferred.await(opening)
  })

  const openAll = Effect.suspend(() =>
    Effect.forEach(folders(), (each) => Effect.exit(open(each.kind)), { concurrency: 2, discard: true }),
  ).pipe(Effect.timeoutOption(namesWithin))

  yield* input.context.reference.transform((editor) => {
    for (const each of folders())
      editor.add(`drive:${each.kind}`, {
        type: "local",
        path: AbsolutePath.make(each.folder),
        ...(each.description && { description: each.description }),
      })
  })
  yield* input.context.session.hook("prompt", () =>
    Effect.suspend(() => {
      openings.clear()
      return made.copy ? made.copy.turnStarted : Effect.void
    }),
  )
  yield* input.context.session.hook("context", (event) =>
    Effect.sync(() => {
      const folder = spaceFolder()
      if (!folder) return
      const others = folders().filter((each) => each.kind !== "space")
      event.system.push({
        type: "text",
        text: instructions(
          folder,
          others.map((each) => each.folder),
        ),
      })
    }),
  )
  yield* input.context.permission.hook("evaluate", (event) =>
    Effect.sync(() => {
      if (event.effect === "deny") return
      const places = event.resources.map(placeOf)
      if (writes.has(event.action) && places.some((place) => place?.access === "read")) {
        event.effect = "deny"
        event.message = `${event.resources.join(", ")} is in a read-only drive.`
        return
      }
      if (event.action === "external_directory" && places.every(Predicate.isNotUndefined)) event.effect = "allow"
    }),
  )
  yield* input.context.tool.hook("execute.before", (event) =>
    Effect.gen(function* () {
      if (!OpenCodeHandTools.names.includes(event.tool) || folders().length === 0) return
      yield* openAll
      const asked = Option.getOrUndefined(Schema.decodeUnknownOption(HasPath)(event.input))
      const place = asked && placeOf(asked.path)
      if (!place) return
      yield* Effect.flatMap(copy, (made) => made.fetch(place.kind, place.path)).pipe(
        Effect.catch((error) =>
          Effect.sync(
            () =>
              void failures.set(
                event.id,
                `The newest version of ${place.path} is not on this device yet: ${error.message}`,
              ),
          ),
        ),
      )
    }),
  )
  yield* input.context.tool.hook("execute.after", (event) =>
    Effect.sync(() => {
      const notes = [
        ...Option.toArray(Option.fromNullishOr(failures.get(event.id))),
        ...(made.copy?.takeNotices() ?? []),
      ]
      failures.delete(event.id)
      if (notes.length > 0) OpenCodeCopies.addNote(event, notes.join("\n"))
    }),
  )
  yield* input.context.tool.transform((editor) => {
    if (!spaceFolder()) return
    editor.add({
      name: "drive_remove",
      description:
        "Delete one file from the drive of this space, for everybody. Use it only when the person asks to delete the file.",
      input: Schema.Struct({
        path: Schema.NonEmptyString.annotate({ description: "The path of the file on this device." }),
      }),
      output: Schema.Struct({ removed: Schema.String }),
      options: { codemode: false },
      execute: (args) =>
        Effect.gen(function* () {
          const place = placeOf(args.path)
          if (place?.kind !== "space")
            return yield* new Tool.Error({ message: `${args.path} is not in the drive of this space.` })
          yield* open("space").pipe(
            Effect.andThen(copy),
            Effect.flatMap((made) => made.remove("space", place.path)),
            Effect.mapError((error) => new Tool.Error({ message: error.message })),
          )
          return { output: { removed: place.path } }
        }),
    })
  })

  const withClient = <A>(
    use: (client: HandConnections.Connection["client"], hand: OnHand) => Effect.Effect<A, DriveFiles.Refused>,
  ) =>
    Option.match(input.hand, {
      onNone: () => Effect.fail(new DriveFiles.Refused({ message: "This chat has no device." })),
      onSome: (found) =>
        found.connections.connect(found.sessionId).pipe(
          Effect.mapError((error) => new DriveFiles.Refused({ message: error.message })),
          Effect.flatMap((connection) => use(connection.client, found)),
          Effect.scoped,
        ),
    })

  // oxlint-disable-next-line ren/no-comments -- Where a file that a person attached goes: into the folder of the chat, under its message, so that two files with one name both stay.
  const attachedAt = (file: { readonly path: string; readonly name: string }) =>
    `${input.folder}/attachments/${file.path.split("/").at(-2) ?? "files"}/${file.path.split("/").at(-1) ?? file.name}`

  return {
    isHere: () => folders().length > 0,
    turnEnded: Effect.suspend(() => (made.copy ? made.copy.turnEnded : Effect.void)),
    files: () => made.copy?.files() ?? [],
    attachedAt,
    attach: (files: ReadonlyArray<Session.DriveFile>) =>
      withClient((client, found) =>
        DriveFiles.attachAt(
          client,
          {
            pathOf: attachedAt,
            prepare: Effect.forEach(
              files,
              (file) =>
                Effect.gen(function* () {
                  const links = found.connections.links
                  if (!links) return
                  const path = attachedAt(file)
                  const isThere = yield* client["files.stat"]({ path }).pipe(Effect.isSuccess)
                  if (isThere) return
                  const reply = yield* links(found.sessionId).link({
                    direction: "download",
                    kind: "space",
                    path: file.path,
                  })
                  if (reply.type === "link")
                    yield* client["files.download"]({
                      path,
                      link: { url: reply.link.url, headers: reply.link.headers },
                    })
                }).pipe(
                  Effect.mapError(
                    (error) =>
                      new DriveFiles.Refused({
                        message: `${file.name} could not be copied to this device: ${error.message}`,
                      }),
                  ),
                ),
              { concurrency: 4, discard: true },
            ),
          },
          files,
        ),
      ),
    show: (source: string) =>
      withClient((client, found) =>
        Effect.gen(function* () {
          const place = placeOf(source)
          const name = source.slice(source.lastIndexOf("/") + 1)
          const path = place?.kind === "space" ? place.path : `${Drive.outputsOf(found.sessionId)}/${name}`
          const failed = (error: { readonly _tag: string; readonly message?: string }) =>
            new DriveFiles.Refused({
              message: `${source} could not be put in the space’s drive: ${error.message ?? error._tag}`,
            })
          const info = yield* client["files.stat"]({ path: source }).pipe(Effect.mapError(failed))
          if (info.type !== "file") return yield* new DriveFiles.Refused({ message: `${source} is not a file` })
          if (info.sizeBytes > Drive.maxFileBytes)
            return yield* new DriveFiles.Refused({
              message: `${name} is larger than the space’s drive takes (100 MiB)`,
            })
          yield* open("space").pipe(Effect.mapError(failed))
          const copied = yield* copy.pipe(Effect.mapError(failed))
          // oxlint-disable-next-line ren/no-comments -- A file in the folder is saved by itself.
          if (place?.kind !== "space") yield* copied.put("space", path, source).pipe(Effect.mapError(failed))
          // oxlint-disable-next-line ren/no-comments -- A person opens the card at once, from another device, so the file must be in the drive and under this name.
          const saved = yield* copied.confirm("space", path).pipe(Effect.mapError(failed))
          return {
            path: saved,
            name,
            mime: Drive.typeOf(saved),
            size: info.sizeBytes,
          } satisfies SessionMessage.DriveFile
        }),
      ),
  }
})

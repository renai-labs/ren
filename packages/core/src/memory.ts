export * as Memory from "./memory.js"

import { Database } from "@ren/db/database"
import type { Auth } from "@ren/schema/auth"
import { Drive } from "@ren/schema/drive"
import { Memory } from "@ren/schema/memory"
import type { Space } from "@ren/schema/space"
import { and, eq, isNull, or, sql } from "drizzle-orm"
import { Context, Effect, Layer } from "effect"
import { Access } from "./access.js"
import { FileSystemProvider } from "./file-system/provider.js"
import type { Actor } from "./actor.js"
import { MemoryPolicy } from "./memory/policy.js"
import { Primitive } from "./primitive.js"
import { SpaceQueries } from "./space/queries.js"

export interface Interface {
  readonly list: (
    actor: Actor.Info,
    input: Memory.ListInput,
  ) => Effect.Effect<ReadonlyArray<string>, Primitive.NotFound>
  readonly read: (actor: Actor.Info, input: Memory.PathInput) => Effect.Effect<Memory.File, Primitive.NotFound>
  readonly write: (
    actor: Actor.Info,
    input: Memory.WriteInput,
  ) => Effect.Effect<void, Primitive.NotFound | Primitive.Forbidden | Primitive.Invalid | Primitive.Conflict>
  readonly edit: (
    actor: Actor.Info,
    input: Memory.EditInput,
  ) => Effect.Effect<Memory.File, Primitive.NotFound | Primitive.Forbidden | Primitive.Invalid>
  readonly delete: (
    actor: Actor.Info,
    input: Memory.PathInput,
  ) => Effect.Effect<void, Primitive.NotFound | Primitive.Forbidden>
  readonly fileSystem: FileSystemProvider.Interface
}

export class Service extends Context.Service<Service, Interface>()("@ren/core/Memory") {}

export const root = Memory.root

const missing = (path: string) => new Primitive.NotFound({ message: `The memory has no file ${path}.` })

const encoder = new TextEncoder()

const sizeOf = (content: string) => encoder.encode(content).length

const mimeOf = (path: string) => {
  const type = Drive.typeOf(path)
  return type === "application/octet-stream" ? "text/markdown" : type
}

// oxlint-disable-next-line ren/no-comments -- The root files that a brain’s chats get, from the organization’s memory and its space’s.
export const roots = Effect.fnUntraced(function* (
  db: Database.Interface["db"],
  owner: { readonly organizationId: Auth.OrganizationID; readonly spaceId: Space.ID },
) {
  const rows = yield* db
    .select({
      organizationId: Database.Schema.memory.organization_id,
      spaceId: Database.Schema.memory.space_id,
      content: sql<string | null>`${Database.Schema.memory.files} ->> ${Memory.root}`,
    })
    .from(Database.Schema.memory)
    .where(
      or(
        eq(Database.Schema.memory.organization_id, owner.organizationId),
        eq(Database.Schema.memory.space_id, owner.spaceId),
      ),
    )
  const root = (ownerId: string) => {
    const content = rows.find((row) => (row.spaceId ?? row.organizationId) === ownerId)?.content
    return content
      ? { content: content.slice(0, Memory.injectedLength), truncated: content.length > Memory.injectedLength }
      : null
  }
  return { spaceId: owner.spaceId, organization: root(owner.organizationId), space: root(owner.spaceId) }
})

// oxlint-disable-next-line ren/no-comments -- The paths that a new file cannot take: one that exists, or one that a file or folder of the memory is in the way of.
export const taken = (files: Memory.Files, path: string) =>
  Object.keys(files).some((each) => each === path || each.startsWith(`${path}/`) || path.startsWith(`${each}/`))

// oxlint-disable-next-line ren/no-comments -- A caller that already checked the space writes files that do not exist yet, in its own transaction, and keeps every file that is there.
export const seed = Effect.fnUntraced(function* (
  transaction: Database.Transaction,
  spaceId: Space.ID,
  files: Memory.Files,
) {
  yield* transaction
    .insert(Database.Schema.memory)
    .values({ space_id: spaceId })
    .onConflictDoNothing({ target: Database.Schema.memory.space_id })
  const where = eq(Database.Schema.memory.space_id, spaceId)
  const current =
    (yield* transaction
      .select({ files: Database.Schema.memory.files })
      .from(Database.Schema.memory)
      .where(where)
      .for("update")).at(0)?.files ?? {}
  const added = Object.entries(files).filter(([path]) => !taken(current, path))
  if (added.length)
    yield* transaction
      .update(Database.Schema.memory)
      .set({ files: { ...current, ...Object.fromEntries(added) }, updated_at: sql`now()` })
      .where(where)
  return added.map(([path]) => path)
})

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const database = yield* Database.Service
    const access = yield* Access.Service

    const find = Effect.fnUntraced(function* (
      transaction: Database.Transaction,
      actor: Actor.Info,
      spaceId: Space.ID | undefined,
    ) {
      const resource = spaceId
        ? yield* Effect.gen(function* () {
            const space = (yield* transaction
              .select({ membershipId: SpaceQueries.membership.id })
              .from(Database.Schema.space)
              .leftJoin(SpaceQueries.membership, SpaceQueries.membershipOf(actor))
              .where(
                and(
                  eq(Database.Schema.space.id, spaceId),
                  eq(Database.Schema.space.organization_id, actor.organizationId),
                  isNull(Database.Schema.space.archived_at),
                ),
              )).at(0)
            if (!space) return yield* new Primitive.NotFound({ message: "Space not found." })
            return MemoryPolicy.space({
              isMember: Boolean(space.membershipId),
              isElsewhere: Boolean(actor.agent && actor.agent.spaceId !== spaceId),
            })
          })
        : MemoryPolicy.organization({ isAgent: Boolean(actor.agent) })
      if (!access.isAllowed({ actor, action: MemoryPolicy.actions.read, resource }))
        return yield* new Primitive.NotFound({ message: spaceId ? "Space not found." : "Memory not found." })
      const row = (yield* transaction
        .select({ files: Database.Schema.memory.files })
        .from(Database.Schema.memory)
        .where(
          spaceId
            ? eq(Database.Schema.memory.space_id, spaceId)
            : eq(Database.Schema.memory.organization_id, actor.organizationId),
        )).at(0)
      return {
        files: row?.files ?? {},
        canWrite: access.isAllowed({ actor, action: MemoryPolicy.actions.write, resource }),
      }
    })

    const read = (actor: Actor.Info, spaceId: Space.ID | undefined) =>
      database.transaction((transaction) => find(transaction, actor, spaceId))

    // oxlint-disable-next-line ren/no-comments -- Each write locks its memory’s row, so two writes to different files of one memory both land.
    const change = <E>(
      actor: Actor.Info,
      spaceId: Space.ID | undefined,
      apply: (files: Memory.Files) => Effect.Effect<Memory.Files, E>,
    ) =>
      database.transaction((transaction) =>
        Effect.gen(function* () {
          const found = yield* find(transaction, actor, spaceId)
          if (!found.canWrite)
            return yield* new Primitive.Forbidden({
              message: spaceId
                ? "An agent edits only the memory of the space its chat is in."
                : "Only organization admins edit the organization’s memory. Agents only read it.",
            })
          const owner = spaceId
            ? eq(Database.Schema.memory.space_id, spaceId)
            : eq(Database.Schema.memory.organization_id, actor.organizationId)
          yield* transaction
            .insert(Database.Schema.memory)
            .values(spaceId ? { space_id: spaceId } : { organization_id: actor.organizationId })
            .onConflictDoNothing({
              target: spaceId ? Database.Schema.memory.space_id : Database.Schema.memory.organization_id,
            })
          const locked = (yield* transaction
            .select({ files: Database.Schema.memory.files })
            .from(Database.Schema.memory)
            .where(owner)
            .for("update")).at(0)
          const files = yield* apply(locked?.files ?? {})
          yield* transaction
            .update(Database.Schema.memory)
            .set({ files, updated_at: sql`now()` })
            .where(owner)
          return files
        }),
      )

    const remove = Effect.fn("Memory.delete")(function* (actor: Actor.Info, input: Memory.PathInput) {
      yield* change(actor, input.spaceId, (files) =>
        Object.hasOwn(files, input.path)
          ? Effect.succeed(Object.fromEntries(Object.entries(files).filter(([path]) => path !== input.path)))
          : Effect.fail(missing(input.path)),
      )
    })

    return Service.of({
      list: Effect.fn("Memory.list")(function* (actor: Actor.Info, input: Memory.ListInput) {
        return Object.keys((yield* read(actor, input.spaceId)).files)
          .filter((path) => path.startsWith(input.prefix ?? ""))
          .toSorted()
      }),
      read: Effect.fn("Memory.read")(function* (actor: Actor.Info, input: Memory.PathInput) {
        const files = (yield* read(actor, input.spaceId)).files
        if (!Object.hasOwn(files, input.path)) return yield* missing(input.path)
        return { path: input.path, content: files[input.path] ?? "" }
      }),
      write: Effect.fn("Memory.write")(function* (actor: Actor.Info, input: Memory.WriteInput) {
        yield* change(actor, input.spaceId, (files) =>
          Effect.gen(function* () {
            const clash = Object.keys(files).find(
              (path) => path.startsWith(`${input.path}/`) || input.path.startsWith(`${path}/`),
            )
            if (clash)
              return yield* new Primitive.Invalid({
                message: `${clash} is in the way: a path is a file or a folder, not both.`,
              })
            if (input.mode === "create" && Object.hasOwn(files, input.path))
              return yield* new Primitive.Conflict({ message: `${input.path} already exists.` })
            return { ...files, [input.path]: input.content }
          }),
        )
      }),
      edit: Effect.fn("Memory.edit")(function* (actor: Actor.Info, input: Memory.EditInput) {
        const files = yield* change(actor, input.spaceId, (files) =>
          Effect.gen(function* () {
            if (!Object.hasOwn(files, input.path)) return yield* missing(input.path)
            const current = files[input.path] ?? ""
            const count = current.split(input.oldString).length - 1
            if (count === 0)
              return yield* new Primitive.Invalid({ message: "oldString is not in the file.", field: "oldString" })
            if (count > 1 && !input.replaceAll)
              return yield* new Primitive.Invalid({
                message: `oldString occurs ${count} times. Add context to make it unique, or set replaceAll.`,
                field: "oldString",
              })
            const next = input.replaceAll
              ? current.replaceAll(input.oldString, () => input.newString)
              : current.replace(input.oldString, () => input.newString)
            return { ...files, [input.path]: next }
          }),
        )
        return { path: input.path, content: files[input.path] ?? "" }
      }),
      delete: remove,
      fileSystem: {
        list: Effect.fn("Memory.fileSystem.list")(function* (actor: Actor.Info, input: FileSystemProvider.ListInput) {
          const found = yield* read(actor, input.spaceId)
          const folder = FileSystemProvider.folderOf(input.folder)
          const under = folder ? `${folder}/` : ""
          const names = Object.keys(found.files).flatMap((path) =>
            path.startsWith(under) ? [path.slice(under.length)] : [],
          )
          const folders = [
            ...new Set(names.flatMap((name) => (name.includes("/") ? [name.slice(0, name.indexOf("/") + 1)] : []))),
          ].map((name) => ({ path: `${under}${name}`, type: "directory" as const }))
          const files = names
            .filter((name) => !name.includes("/"))
            .map((name) => {
              const path = `${under}${name}`
              return { path, type: "file" as const, size: sizeOf(found.files[path] ?? ""), mime: mimeOf(path) }
            })
          return {
            entries: FileSystemProvider.sorted([...folders, ...files]),
            cursor: null,
            actions: found.canWrite ? (["write", "remove"] as const) : [],
          }
        }),
        read: Effect.fn("Memory.fileSystem.read")(function* (actor: Actor.Info, input: FileSystemProvider.PathInput) {
          const files = (yield* read(actor, input.spaceId)).files
          if (!Object.hasOwn(files, input.path)) return yield* missing(input.path)
          const content = files[input.path] ?? ""
          return {
            path: input.path,
            mime: mimeOf(input.path),
            size: sizeOf(content),
            encoding: "utf8" as const,
            content,
            truncated: false,
          }
        }),
        remove,
      },
    })
  }),
)

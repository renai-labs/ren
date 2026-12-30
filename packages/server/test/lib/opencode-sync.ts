export * as OpenCodeSyncTest from "./opencode-sync.js"

import { expect } from "bun:test"
import { Database } from "bun:sqlite"
import { OpenCodeRows } from "@ren/opencode-transcript/opencode-rows"
import { OpenCodeSync } from "@ren/opencode-transcript/opencode-sync"
import { SqliteStore } from "@ren/opencode-transcript/sqlite-store"
import { Shared, type StubModel, SyncClient } from "@ren/brain/testing"
import { BrainTest } from "@ren/brain/testing/brain"
import { Seed } from "@ren/core/testing"
import type { Auth } from "@ren/schema/auth"
import { Brain } from "@ren/schema/brain"
import type { Session as RenSession } from "@ren/schema/session"
import { Sync } from "@ren/schema/sync"
import { Clock, Effect, Logger, References, Schema } from "effect"
import { FetchHttpClient, HttpServer } from "effect/http"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { brainToken } from "./app.js"
import { Proxy } from "./proxy.js"
import { SyncTest } from "./sync.js"

export const stub = Shared.stub()

export const folder = Effect.acquireRelease(
  Effect.promise(() => mkdtemp(join(tmpdir(), "opencode-sync-"))),
  (path) => Effect.promise(() => rm(path, { recursive: true, force: true })),
)

export const tokenFor = Effect.fnUntraced(function* (sid: RenSession.ID, org: Auth.OrganizationID, seconds: number) {
  const now = Math.floor((yield* Clock.currentTimeMillis) / 1000)
  return yield* brainToken(Brain.ofSession(sid), org, { exp: now + seconds })
})

const sessionColumns = Object.keys(Sync.OpenCodeSessionRow.fields).join(", ")

const messageColumns = Object.keys(Sync.OpenCodeMessageRow.fields).join(", ")

const local = (db: Database, root: RenSession.ID) => {
  const sessions = Schema.decodeUnknownSync(Schema.Array(Sync.OpenCodeSessionRow))(
    db.query(`select ${sessionColumns} from session_v2`).all(),
  )
  const parents = new Map(sessions.map((session) => [session.id, session.parent_id]))
  const rootOf = (id: RenSession.ID): RenSession.ID => {
    const parent = parents.get(id)
    return parent ? rootOf(parent) : id
  }
  const scoped = new Set(sessions.filter((session) => rootOf(session.id) === root).map((session) => session.id))
  return {
    sessions: SyncTest.sortRows(
      sessions.filter((session) => scoped.has(session.id)),
      (session) => session.id,
    ),
    messages: SyncTest.sortRows(
      Schema.decodeUnknownSync(Schema.Array(Sync.OpenCodeMessageRow))(
        db.query(`select ${messageColumns} from session_message`).all(),
      )
        .filter((message) => scoped.has(message.session_id))
        .map((message) =>
          Effect.runSync(
            OpenCodeRows.withParts(
              message,
              db
                .query<{ data: string }, [string]>(
                  "select data from session_part where message_id = ? order by ordinal",
                )
                .all(message.id)
                .map((part) => part.data),
            ),
          ),
        ),
      SyncTest.messageKey,
    ),
  }
}

// oxlint-disable-next-line ren/no-comments -- Adds copies of a message, with its parts, at the end of its chat.
export const copyMessage = (db: Database, from: string, ids: ReadonlyArray<string>) => {
  const insert = (table: string, key: string, changed: Readonly<Record<string, string>>) => {
    const columns = db
      .query<{ name: string }, []>(`pragma table_info(${table})`)
      .all()
      .map((column) => column.name)
    return db.query(
      `insert into ${table} (${columns.join(", ")}) select ${columns.map((column) => changed[column] ?? column).join(", ")} from ${table} where ${key} = ?2`,
    )
  }
  const message = insert("session_message", "id", {
    id: "?1",
    seq: "(select max(seq) + 1 from session_message)",
  })
  const parts = insert("session_part", "message_id", { message_id: "?1" })
  db.transaction(() => {
    for (const id of ids) {
      message.run(id, from)
      parts.run(id, from)
    }
    db.run(
      "update event_sequence set seq = max(seq, (select max(seq) from session_message where session_id = aggregate_id)) where aggregate_id in (select session_id from session_message)",
    )
  })()
}

export const paths = (requests: ReadonlyArray<Proxy.Request>) => requests.map((request) => request.path)

export const checkpoints = "/host/sync/checkpoints"

export const uploads = (id: string) => `/host/sync/sessions/${id}/uploads`

export const isStart = (id: string) => (request: Proxy.Request) => request.path === uploads(id)

export const isBatch = (id: string) => (request: Proxy.Request) =>
  request.path.startsWith(`${uploads(id)}/`) && request.path.endsWith("/messages")

export const isCommit = (id: string) => (request: Proxy.Request) =>
  request.path.startsWith(`${uploads(id)}/`) && request.path.endsWith("/commit")

const Uploaded = Schema.fromJsonString(Schema.Struct({ messages: Schema.Array(Sync.OpenCodeMessageRow) }))

export const uploadedIds = (requests: ReadonlyArray<Proxy.Request>, id: string) =>
  requests
    .filter(isBatch(id))
    .flatMap((request) => Schema.decodeUnknownSync(Uploaded)(new TextDecoder().decode(request.body)).messages)
    .map((message) => message.id)

export const nth = (count: number, match: (request: Proxy.Request) => boolean) => {
  const seen = { count: 0 }
  return (request: Proxy.Request) => match(request) && ++seen.count === count
}

export const logs = () => {
  const messages: Array<string> = []
  const annotations: Array<Readonly<Record<string, unknown>>> = []
  return {
    messages,
    annotations,
    layer: Logger.layer([
      Logger.make((options) => {
        messages.push([options.message].flat().map(String).join(" "))
        annotations.push(options.fiber.getRef(References.CurrentLogAnnotations))
      }),
    ]),
  }
}

export const renId = Schema.decodeUnknownSync(Sync.Checkpoint.fields.id)

const chats = (kept: Set<RenSession.ID>): OpenCodeSync.Chats => ({
  current: Effect.sync(() => new Set(kept)),
  change: (change) =>
    Effect.sync(() => {
      for (const id of change.remove ?? []) kept.delete(id)
      for (const id of change.add ?? []) kept.add(id)
    }),
})

export const setup = Effect.fnUntraced(function* (
  input: { readonly id?: RenSession.ID; readonly isStarted?: boolean } = {},
) {
  const open = Effect.fnUntraced(function* (id?: RenSession.ID, snapshot?: Database) {
    const file = join(yield* folder, "opencode.db")
    if (snapshot) snapshot.run("vacuum into ?", [file])
    const brain = yield* SyncTest.isolated(BrainTest.make({ database: file, ...(id && { id }) }))
    const db = new Database(file)
    yield* Effect.addFinalizer(() => Effect.sync(() => db.close()))
    return {
      brain,
      db,
      store: yield* SqliteStore.make(file),
      host: { restoring: new Set<RenSession.ID>(), notWhole: new Set<RenSession.ID>() },
    }
  })
  const first = yield* open(input.id)
  const root = first.brain.id
  const driver = first.brain.driver
  if (input.isStarted ?? true) yield* first.brain.start({ interactive: false, title: "Sync" })
  const owner = yield* Seed.owner()
  yield* Seed.session(owner, { sessionId: root })
  const server = yield* HttpServer.HttpServer
  const proxy = yield* Proxy.make(HttpServer.formatAddress(server.address))
  const token = { value: yield* tokenFor(root, owner.organizationId, 600) }
  const syncOf =
    (opened: Effect.Success<ReturnType<typeof open>>) =>
    (
      input: {
        readonly store?: OpenCodeSync.Store
        readonly version?: string
        readonly generation?: number
        readonly remote?: (remote: OpenCodeSync.Remote) => OpenCodeSync.Remote
      } = {},
    ) =>
      SyncClient.make(
        proxy.url,
        Effect.sync(() => token.value),
      ).pipe(
        Effect.flatMap((remote) =>
          OpenCodeSync.make({
            remote: input.remote?.(remote) ?? remote,
            generation: input.generation ?? 1,
            store: input.store ?? opened.store,
            version: input.version ?? "2.0.27",
            restoring: chats(opened.host.restoring),
            notWhole: chats(opened.host.notWhole),
          }),
        ),
        Effect.provide(FetchHttpClient.layer),
      )
  const replacement = Effect.map(open(root), (opened) => ({ ...opened, sync: syncOf(opened) }))
  const copy = Effect.map(open(root, first.db), (opened) => ({ ...opened, sync: syncOf(opened) }))
  const create = (parentId?: RenSession.ID) => driver.create({ ...(parentId && { parentId }) })
  const turn = Effect.fnUntraced(function* (id: RenSession.ID, script: StubModel.Script = stub.script()) {
    yield* driver.prompt(id, `Go ${script.marker}`)
    yield* Effect.promise(() => script.called())
    yield* driver.wait(id)
  })
  const expectEqual = Effect.gen(function* () {
    const expected = local(first.db, root)
    expect(yield* SyncTest.remote(root)).toEqual(expected)
    return expected
  })
  return {
    ...first,
    owner,
    root,
    proxy,
    token,
    driver,
    sync: syncOf(first),
    replacement,
    copy,
    create,
    turn,
    expectEqual,
  }
})

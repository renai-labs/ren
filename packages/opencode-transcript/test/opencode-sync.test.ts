import { expect, test } from "bun:test"
import { Session } from "@ren/schema/session"
import { Sync } from "@ren/schema/sync"
import { Deferred, Effect, Fiber, Ref } from "effect"
import { OpenCodeSync } from "../src/opencode-sync.js"

const session = (id: Session.ID, parentId: Session.ID | null = null): Sync.OpenCodeSessionRow => ({
  id,
  parent_id: parentId,
  project_id: "prj_1",
  workspace_id: null,
  slug: id,
  directory: `/workspace/${id}`,
  path: null,
  title: null,
  version: "1",
  summary_additions: null,
  summary_deletions: null,
  summary_files: null,
  metadata: null,
  cost: 0,
  tokens_input: 0,
  tokens_output: 0,
  tokens_reasoning: 0,
  tokens_cache_read: 0,
  tokens_cache_write: 0,
  permission: null,
  agent: null,
  model: null,
  time_created: 1,
  time_updated: 1,
  time_idle: null,
  time_viewed: null,
  idle_outcome: null,
  time_archived: null,
  time_suspended: null,
})

const message = (sessionId: Session.ID, id: string, seq: number): Sync.OpenCodeMessageRow => ({
  id,
  session_id: sessionId,
  type: "user",
  seq,
  data: "{}",
})

const chat = (row: Sync.OpenCodeSessionRow, firstPage?: Sync.MessagePage): Sync.RestoredChat => ({
  id: row.id,
  harness: "opencode",
  harnessVersion: null,
  parentId: row.parent_id,
  revertMessageId: null,
  session: row,
  ...(firstPage && { firstPage }),
  inbox: [],
})

const reader = { read: <A>(evaluate: (query: OpenCodeSync.Query) => A): A => evaluate(() => []) }

const make = Effect.fnUntraced(function* (options: {
  readonly tree: ReadonlyArray<Sync.RestoredChat>
  readonly pages: ReadonlyMap<Session.ID, ReadonlyArray<ReadonlyArray<Sync.OpenCodeMessageRow>>>
  readonly onMessages?: (id: Session.ID) => Effect.Effect<void>
}) {
  const calls = yield* Ref.make<ReadonlyArray<string>>([])
  const record = (call: string) => Ref.update(calls, (all) => [...all, call])
  const pageOf = new Map(
    [...options.pages].flatMap(([id, pages]) =>
      pages.map((page, index) => [`${id}:${page.at(-1)?.id ?? ""}`, index] as const),
    ),
  )
  const remote: OpenCodeSync.Remote = {
    checkpoints: Effect.succeed([]),
    startUpload: () => Effect.die(new Error("restore must not start an upload")),
    uploadMessages: () => Effect.die(new Error("restore must not upload")),
    commit: () => Effect.die(new Error("restore must not commit")),
    restore: (sessionId) =>
      record(`restore:${sessionId}`).pipe(
        Effect.as(options.tree.filter((each) => each.id === sessionId || each.parentId === sessionId)),
      ),
    messages: (id, after, limit) =>
      record(`messages:${id}`).pipe(
        Effect.andThen(options.onMessages?.(id) ?? Effect.void),
        Effect.map(() => {
          const all = options.pages.get(id) ?? []
          const index = after ? (pageOf.get(`${id}:${after.id}`) ?? -1) + 1 : 0
          const page = all[index] ?? []
          const last = page.at(-1)
          const next = index + 1 < all.length && last ? { seq: last.seq, id: last.id } : null
          return { messages: page.slice(0, limit), next }
        }),
      ),
  }
  const sync = yield* OpenCodeSync.make({
    remote,
    reader,
    version: "test",
    restoring: Effect.succeed(new Set()),
    mark: () => Effect.void,
  })
  return { sync, calls }
})

const restore = (
  sync: OpenCodeSync.Interface,
  sessionId: Session.ID,
  options: {
    readonly present?: ReadonlySet<Session.ID>
    readonly imported?: Array<{ readonly id: Session.ID; readonly messages: ReadonlyArray<string> }>
  } = {},
) => {
  const imported = new Set<Session.ID>(options.present ?? [])
  return sync.restore({
    sessionId,
    exists: (id) => Effect.succeed(imported.has(id)),
    start: () => Effect.die(new Error("restore must not start a chat that has a transcript")),
    import: (data) =>
      Effect.sync(() => {
        imported.add(data.chat.id)
        options.imported?.push({ id: data.chat.id, messages: data.messages.map((row) => row.id) })
      }),
  })
}

test("a restore of a parent and its child, each with more than one page, imports every message in order", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const parent = session(Session.ID.create())
      const child = session(Session.ID.create(), parent.id)
      const imported: Array<{ readonly id: Session.ID; readonly messages: ReadonlyArray<string> }> = []
      const { sync } = yield* make({
        tree: [chat(parent), chat(child)],
        pages: new Map([
          [
            parent.id,
            [[message(parent.id, "msg_1", 1), message(parent.id, "msg_2", 2)], [message(parent.id, "msg_3", 3)]],
          ],
          [child.id, [[message(child.id, "msg_4", 1)], [message(child.id, "msg_5", 2), message(child.id, "msg_6", 3)]]],
        ]),
      })
      yield* restore(sync, parent.id, { imported })
      expect(imported).toEqual([
        { id: parent.id, messages: ["msg_1", "msg_2", "msg_3"] },
        { id: child.id, messages: ["msg_4", "msg_5", "msg_6"] },
      ])
    }),
  ))

test("a restore uses the carried messages and only requests the remaining pages", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const parent = session(Session.ID.create())
      const child = session(Session.ID.create(), parent.id)
      const first = message(parent.id, "msg_1", 1)
      const second = message(parent.id, "msg_2", 1)
      const imported: Array<{ readonly id: Session.ID; readonly messages: ReadonlyArray<string> }> = []
      const subject = yield* make({
        tree: [
          chat(parent, { messages: [first], next: { seq: first.seq, id: first.id } }),
          chat(child, { messages: [], next: null }),
        ],
        pages: new Map([[parent.id, [[first], [second]]]]),
      })
      yield* restore(subject.sync, parent.id, { imported })
      expect(yield* Ref.get(subject.calls)).toEqual([`restore:${parent.id}`, `messages:${parent.id}`])
      expect(imported).toEqual([
        { id: parent.id, messages: [first.id, second.id] },
        { id: child.id, messages: [] },
      ])
    }),
  ))

test("a restore of a chat that is already present imports nothing and asks Ren nothing", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const parent = session(Session.ID.create())
      const imported: Array<{ readonly id: Session.ID; readonly messages: ReadonlyArray<string> }> = []
      const { sync, calls } = yield* make({
        tree: [chat(parent)],
        pages: new Map([[parent.id, [[message(parent.id, "msg_1", 1)]]]]),
      })
      yield* restore(sync, parent.id, { present: new Set([parent.id]), imported })
      expect(imported).toEqual([])
      expect(yield* Ref.get(calls)).toEqual([])
    }),
  ))

test("a restore that is fetching pages does not hold the sync step's semaphore", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const parent = session(Session.ID.create())
      const entered = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      const { sync } = yield* make({
        tree: [chat(parent)],
        pages: new Map([[parent.id, [[message(parent.id, "msg_1", 1)]]]]),
        onMessages: () => Deferred.succeed(entered, undefined).pipe(Effect.andThen(Deferred.await(release))),
      })
      const running = yield* Effect.forkChild(restore(sync, parent.id))
      yield* Deferred.await(entered)
      const step = yield* sync.step().pipe(Effect.timeout("1 second"))
      expect(step).toEqual({ drained: true })
      yield* Deferred.succeed(release, undefined)
      yield* Fiber.join(running)
    }),
  ))

import { describe, expect, setDefaultTimeout } from "bun:test"
import { Shared } from "@ren/brain/testing"
import { Database } from "@ren/db/database"
import { Testing } from "@ren/db/testing"
import { Brain } from "@ren/schema/brain"
import { Machine } from "@ren/schema/machine"
import { eq } from "drizzle-orm"
import { Deferred, Effect, Fiber, Layer, Option, Schedule, Schema } from "effect"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { BrainLifecycle } from "../src/brain-lifecycle.js"
import { MachineProvider } from "../src/machine-provider.js"
import { Machines } from "../src/machines.js"
import { Models } from "../src/models.js"
import { testEffect } from "./lib/effect.js"
import { Host } from "./lib/host.js"
import { ModelsStub } from "./lib/models-stub.js"
import { Seed } from "./lib/seed.js"

setDefaultTimeout(30_000)

const it = testEffect(Testing.layer)

const configured = Shared.access({ stub: Shared.apiKey("sk-lifecycle") }, "http://127.0.0.1:9")

const models = Layer.succeed(
  Models.Service,
  ModelsStub.of({
    catalog: () => Effect.succeed(Models.catalog(configured)),
    providers: () => Effect.succeed(Models.registrations(Models.catalog(configured))),
    closed: () => Effect.succeed({}),
    baseUrls: Effect.succeed([]),
    brainAccess: () => Effect.succeed(configured),
  }),
)

// oxlint-disable-next-line ren/no-comments -- Its machines are only rows of the database: a test serves the brain of one itself.
const provider = MachineProvider.make({
  id: MachineProvider.ID.make("memory"),
  title: "Memory",
  description: "Machines that a test serves.",
  egress: [],
  canMount: false,
  brain: { _tag: "HasOwnHand", ownHand: () => ({ url: "http://own.test", renUrl: "http://own.test", root: "/w" }) },
  config: Schema.Struct({}),
  binding: Schema.Struct({ url: Schema.String }),
  keepAlive: () => Effect.void,
  life: {
    _tag: "Managed",
    create: () => Effect.succeed({ binding: { url: "http://127.0.0.1:9" }, url: "http://127.0.0.1:9" }),
    resume: (binding) => Effect.succeed({ url: binding.url }),
    destroy: () => Effect.void,
    status: () => Effect.succeed("running"),
    list: Effect.succeed([]),
  },
})

const stackWith = (config: Record<string, string>) =>
  Layer.unwrap(
    Effect.gen(function* () {
      const root = yield* Effect.acquireRelease(
        Effect.promise(() => mkdtemp(join(tmpdir(), "ren-core-lifecycle-"))),
        (path) => Effect.promise(() => rm(path, { recursive: true, force: true })),
      )
      return Host.stack({
        port: 9,
        root,
        config,
        models,
        hands: Host.noTemplates,
        sandbox: Machines.layer([Effect.succeed(provider)]),
        keepBrains: true,
      })
    }),
  )

const stack = stackWith({})

// oxlint-disable-next-line ren/no-comments -- A chat in a turn on an awake brain that `fetch` serves.
const awake = Effect.fnUntraced(function* (fetch: (request: Request) => Response | Promise<Response>) {
  const server = yield* Effect.acquireRelease(
    Effect.sync(() => Bun.serve({ hostname: "127.0.0.1", port: 0, idleTimeout: 0, fetch })),
    (each) => Effect.promise(() => each.stop(true)),
  )
  const owner = yield* Seed.owner()
  const subject = yield* Seed.subject(owner.organizationId, owner.spaceId)
  yield* Seed.updateMachine(subject.brainId, {
    phase: "ready",
    provider: "memory",
    binding: { url: server.url.origin },
    url: server.url.origin,
    keep_alive_until: new Date(Date.now() + 600_000),
  })
  return subject
})

const continuing = Effect.gen(function* () {
  const database = yield* Database.Service
  const notes = Database.Schema.session_note
  return yield* database.db.select({ sessionId: notes.session_id }).from(notes).where(eq(notes.continues, true))
})

describe("the chats of a brain that stops", () => {
  it.live("the late answer of a move does not continue a chat that a shutdown ended meanwhile", () =>
    Effect.gen(function* () {
      const asked = yield* Deferred.make<void>()
      const late = Promise.withResolvers<Response>()
      const reasons: Array<string | null> = []
      const subject = yield* awake((request) => {
        const url = new URL(request.url)
        if (url.pathname !== "/ren/stop") return new Response(null, { status: 404 })
        reasons.push(url.searchParams.get("reason"))
        if (url.searchParams.get("reason") === "shutdown") return Response.json({ drained: true })
        Deferred.doneUnsafe(asked, Effect.void)
        return late.promise
      })
      const lifecycle = yield* BrainLifecycle.Service
      const move = yield* lifecycle.stop(subject.brainId, "move").pipe(Effect.forkChild)
      yield* Deferred.await(asked)
      expect(yield* lifecycle.stop(subject.brainId, "shutdown")).toEqual([])
      late.resolve(Response.json({ drained: true, interrupted: [subject.sessionId] }))
      yield* Fiber.join(move)
      expect(reasons).toContain("shutdown")
      expect(yield* continuing).toEqual([])
    }).pipe(Effect.provide(stack)),
  )
})

describe("a brain that lost an answer", () => {
  it.live("is asked again although it pulls, so its next answer ends the silence", () =>
    Effect.gen(function* () {
      const subject = yield* awake(() =>
        Response.json({
          brain: Brain.ID.create(),
          generation: 1,
          version: "test",
          isOpen: true,
          holders: 0,
          waitingSince: null,
          nextReconcileAt: null,
        }),
      )
      const database = yield* Database.Service
      yield* database.db.update(Database.Schema.brain).set({ last_pulled_at: new Date(Date.now() + 3_600_000) })
      yield* Seed.updateMachine(subject.brainId, { unanswered_since: new Date(Date.now() - 60_000) })
      const machine = Database.Schema.machine
      const since = yield* database.db
        .select({ at: machine.unanswered_since })
        .from(machine)
        .where(eq(machine.id, Machine.ofBrain(subject.brainId)))
        .pipe(
          Effect.repeat({ until: (rows) => !rows.at(0)?.at, schedule: Schedule.spaced("50 millis") }),
          Effect.timeoutOption("5 seconds"),
        )
      expect(Option.isSome(since)).toBe(true)
    }).pipe(Effect.provide(stackWith({ BRAIN_PULL_TIMEOUT: "300 millis" }))),
  )
})

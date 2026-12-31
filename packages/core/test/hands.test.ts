import { Machines } from "../src/machines.js"
import { FetchHttpClient, HttpClient, HttpClientError, HttpClientResponse, HttpServer } from "effect/http"
import { Executor, TestHand } from "@ren/executor/testing"
import { HandClient } from "@ren/hand-api/hand-client"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Bundles } from "../src/bundles.js"
import { describe, expect } from "bun:test"
import { HandApi } from "@ren/hand-api/hand-api"
import { HandToken } from "@ren/hand-api/hand-token"
import { Signature } from "@ren/schema/signature"
import { Database } from "@ren/db/database"
import { Testing } from "@ren/db/testing"
import type { Auth } from "@ren/schema/auth"
import { Brain } from "@ren/schema/brain"
import { Identifier } from "@ren/schema/identifier"
import { Session } from "@ren/schema/session"
import { Bundle } from "@ren/schema/bundle"
import type { SessionHand } from "@ren/schema/session-hand"
import { Hand } from "@ren/schema/hand"
import { Machine } from "@ren/schema/machine"
import { MachineTemplate } from "@ren/schema/machine-template"
import type { Space } from "@ren/schema/space"
import { and, eq, inArray, sql } from "drizzle-orm"
import {
  ConfigProvider,
  Context,
  DateTime,
  Deferred,
  Duration,
  Effect,
  Exit,
  Fiber,
  Layer,
  Option,
  Redacted,
  Ref,
  Schedule,
  Schema,
  Scope,
  Struct,
} from "effect"
import { SqlClient, Statement } from "effect/sql"
import { TestClock } from "effect/testing"
import { BrainRegistry } from "../src/brain-registry.js"
import { CredentialCallers } from "../src/credential-callers.js"
import { MachineNetwork } from "../src/machine-network.js"
import { MachineRows } from "../src/machine-rows.js"
import { HandChoices } from "../src/hand-choices.js"
import { MachineProvider } from "../src/machine-provider.js"
import { Hands } from "../src/hands.js"
import { DurableRunner } from "../src/durable-runner.js"
import { BrainProviders } from "./lib/brain-providers.js"
import { testEffect } from "./lib/effect.js"
import { TestBundles } from "./lib/bundles.js"
import { TestProvider } from "./lib/hand-provider.js"
import { TestMachineEgress } from "./lib/machine-egress.js"
import { Seed } from "./lib/seed.js"
import { MachineEgress } from "../src/machine-egress.js"
import { Signer } from "../src/signer.js"

const it = testEffect(Testing.layer)

const keys = await Effect.runPromise(Effect.all([Signature.generate("new"), Signature.generate("old")]))

const signingKeys = JSON.stringify(
  keys.map((pair) => ({
    id: pair.privateKey.id,
    key: Schema.encodeSync(Schema.Uint8ArrayFromBase64Url)(pair.privateKey.key),
  })),
)

const handsWith = Effect.fnUntraced(function* (
  config: Readonly<Record<string, string>> = {},
  options: Parameters<typeof TestProvider.make>[0] = {},
  ren: {
    readonly hasEgress?: boolean
    readonly runningVersion?: string
    readonly onInstall?: (machineId: Machine.ID, version: string) => Effect.Effect<void>
    // oxlint-disable-next-line ren/no-comments -- The executor can update itself: gives the version that runs after the update.
    readonly onUpdate?: (
      input: HandApi.UpdateInput,
      running: string,
    ) => Effect.Effect<string, HandApi.UpdateFailedError>
    readonly network?: Layer.Layer<MachineNetwork.Service>
    readonly http?: typeof FetchHttpClient.layer
    // oxlint-disable-next-line ren/no-comments -- The machines of an earlier server, for a server that starts with another provider first.
    readonly after?: {
      readonly probe: Effect.Success<ReturnType<typeof TestProvider.make>>
      readonly first: MachineProvider.Provider
    }
  } = {},
) {
  const scope = yield* Effect.scope
  const addresses = new Map<Machine.ID, string>()
  const made = yield* TestProvider.make({
    ...options,
    ...(config.BUNDLE_BUCKET && {
      place: (machineId: Machine.ID, variables: Readonly<Record<string, string>>, generation: number) =>
        Effect.gen(function* () {
          const workspace = yield* Effect.acquireRelease(
            Effect.promise(() => mkdtemp(join(tmpdir(), "ren-hand-test-"))),
            (folder) => Effect.promise(() => rm(folder, { recursive: true, force: true })),
          )
          const parts = Schema.decodeUnknownSync(Bundle.Downloads)(variables.REN_BUNDLES ?? "[]")
          const version =
            ren.runningVersion ??
            Bundle.executorVersion(Bundle.treeOf(parts, "executor"), Bundle.versionsOf(parts).starter)
          const running = { version }
          const onUpdate = ren.onUpdate
          const executor = Layer.effect(
            Executor.Service,
            Effect.gen(function* () {
              const service = yield* Executor.Service
              const update = (input: HandApi.UpdateInput) =>
                onUpdate
                  ? Effect.map(onUpdate(input, running.version), (updated) => {
                      running.version = updated
                    })
                  : service.update(input)
              return Executor.Service.of({
                ...service,
                get hello() {
                  return Struct.assign(service.hello, {
                    version: running.version,
                    ...(onUpdate && { abilities: ["update"] }),
                  })
                },
                update,
              })
            }),
          ).pipe(Layer.provide(Executor.layer))
          const context = yield* Layer.build(
            TestHand.layer({
              machineId,
              workspace,
              version,
              executor,
              generation,
              publicKeys: [keys[0].publicKey, keys[1].publicKey],
            }),
          )
          if (ren.onInstall) yield* ren.onInstall(machineId, version)
          const url = HttpServer.formatAddress(Context.get(context, HttpServer.HttpServer).address)
          addresses.set(machineId, url)
          return { url }
        }).pipe(Scope.provide(scope), Effect.orDie),
      endpoint: (machineId: Machine.ID) => Effect.succeed({ url: addresses.get(machineId) ?? "" }),
    }),
  })
  const probe = ren.after?.probe ?? made
  const first = ren.after ? [Effect.succeed(ren.after.first)] : []
  const transport = config.BUNDLE_BUCKET ? FetchHttpClient.layer : Layer.succeed(HttpClient.HttpClient, probe.executor)
  const context = yield* Layer.build(
    Layer.fresh(
      Hands.layer.pipe(
        Layer.provide(DurableRunner.layerMemory),
        Layer.provide([ren.http ?? transport, ren.network ?? MachineNetwork.layerNone]),
        Layer.provide(Bundles.layer),
        Layer.provide(Signer.layerLocal),
        Layer.provide(ren.hasEgress ? Layer.empty : MachineEgress.layerNone),
        Layer.provideMerge(TestMachineEgress.layer),
      ),
    ).pipe(
      Layer.provide(Machines.layer([...first, Effect.succeed(probe.provider)])),
      Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ ENVIRONMENT_KEYS: signingKeys, ...config }))),
    ),
  )
  return {
    hands: Context.get(context, Hands.Service),
    callers: Context.get(context, CredentialCallers.Service),
    probe,
  }
})

const subjectIn = Effect.fnUntraced(function* (organizationId: Auth.OrganizationID) {
  return yield* Seed.subject(organizationId, yield* Seed.team(organizationId))
})

// oxlint-disable-next-line ren/no-comments -- These executors have no files, so the test ends the move of the work, as WorkMoves does.
const afterReplace = <A, E, R>(access: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    expect(yield* Effect.flip(access)).toMatchObject({ _tag: "Hands.Starting" })
    yield* sql`update session_hand set is_work_pending = false`
    yield* sql`update machine set previous = null`
    return yield* access
  })

const contended = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient
  yield* sql<{ observed: boolean }>`select exists(select 1 from pg_stat_activity where datname = current_database()
    and (wait_event_type = 'Lock' or (state = 'idle' and lower(query) = 'rollback'))) as observed`.pipe(
    Effect.repeat({ until: (rows) => Boolean(rows.at(0)?.observed) }),
  )
})

const builds = Effect.fnUntraced(function* (
  template: MachineTemplate.ID,
  built: { readonly image: string; readonly label: string; readonly system?: string },
) {
  const database = yield* Database.Service
  yield* database.db
    .update(Database.Schema.machine_template)
    .set({
      image: built.image,
      config: { label: built.label },
      image_config: { label: built.label },
      image_system: built.system ?? null,
    })
    .where(eq(Database.Schema.machine_template.id, template))
})

// oxlint-disable-next-line ren/no-comments -- Every hand is past its keep-alive, so the next access wakes it.
const sleeps = Effect.gen(function* () {
  const database = yield* Database.Service
  yield* database.db
    .update(Database.Schema.machine)
    .set({ keep_alive_until: new Date(0) })
    .where(eq(Database.Schema.machine.kind, "hand"))
})

const handsOf = Effect.fnUntraced(function* (environmentTemplateId: MachineTemplate.ID) {
  const database = yield* Database.Service
  return yield* database.db
    .select({
      machineId: Database.Schema.machine.id,
      sessions: sql<number>`(select count(*)::int from ${Database.Schema.session_hand} where ${Database.Schema.session_hand.machine_id} = ${Database.Schema.machine.id})`,
    })
    .from(Database.Schema.machine)
    .where(eq(Database.Schema.machine.template_id, environmentTemplateId))
})

const bindingOf = Effect.fnUntraced(function* (session: { readonly sessionId: Session.ID }) {
  const database = yield* Database.Service
  const found = (yield* database.db
    .select({
      machineId: Database.Schema.machine.id,
      reservedUntil: Database.Schema.session_hand.reserved_until,
    })
    .from(Database.Schema.session_hand)
    .leftJoin(Database.Schema.machine, eq(Database.Schema.machine.id, Database.Schema.session_hand.machine_id))
    .where(eq(Database.Schema.session_hand.session_id, session.sessionId))).at(0)
  if (!found) return yield* Effect.die(new Error(`Session ${session.sessionId} has no binding`))
  return found
})

const handIds = Effect.gen(function* () {
  const database = yield* Database.Service
  const machine = Database.Schema.machine
  const rows = yield* database.db.select({ id: machine.id }).from(machine).where(eq(machine.kind, "hand"))
  return rows.map((row) => row.id)
})

const isHand = eq(Database.Schema.machine.kind, "hand")

describe("Hands", () => {
  it.live("a frozen hand that must refuse a retired brain gives an answer in time, and its silence counts", () =>
    Effect.gen(function* () {
      const client = yield* SqlClient.SqlClient
      const asked: Array<string> = []
      // oxlint-disable-next-line ren/no-comments -- A frozen machine takes the refusal and never answers it; the check that follows gets no answer either.
      const frozen = Layer.succeed(
        HttpClient.HttpClient,
        HttpClient.make((request) => {
          asked.push(request.url)
          return asked.length === 1
            ? Effect.never
            : Effect.fail(
                new HttpClientError.HttpClientError({
                  reason: new HttpClientError.TransportError({ request, description: "the machine is frozen" }),
                }),
              )
        }),
      )
      const subject = yield* handsWith({}, {}, { http: frozen })
      const owner = yield* Seed.owner()
      const chat = yield* Seed.subject(owner.organizationId, owner.spaceId)
      const template = yield* Seed.machineTemplate(owner.organizationId)
      const id = yield* Seed.hand(owner.spaceId, template, {
        phase: "ready",
        url: "http://frozen.test",
        keep_alive_until: new Date(Date.now() + 60_000),
      })
      yield* Seed.bind(chat, template)
      const refusals = [{ brain: Brain.ID.create(), before: 1, confirmedAt: null }]
      yield* client`update machine set refusals = ${JSON.stringify(refusals)}::jsonb,
        binding = ${JSON.stringify({ machineId: id })}::jsonb where id = ${id}`
      const answered = yield* subject.hands.access(chat, Seed.noOwnHand).pipe(Effect.flip, Effect.timeout("4 seconds"))
      expect(answered._tag).toBe("Hands.Starting")
      const silent = yield* client<{ readonly silent: boolean }>`
        select unanswered_since is not null as silent from machine where id = ${id}`.pipe(
        Effect.repeat({ until: (rows) => Boolean(rows.at(0)?.silent), schedule: Schedule.spaced("20 millis") }),
        Effect.timeout("4 seconds"),
      )
      expect(silent).toEqual([{ silent: true }])
    }),
  )

  it.live("a shutdown keeps and reports a hand whose provider this Ren does not register", () =>
    Effect.gen(function* () {
      const subject = yield* handsWith()
      const owner = yield* Seed.owner()
      const template = yield* Seed.machineTemplate(owner.organizationId, { provider: "gone" })
      const machine = { phase: "ready", binding: { machineId: "one" } } as const
      const id = yield* Seed.hand(owner.spaceId, template, machine)
      expect(yield* subject.hands.shutdown(owner.spaceId)).toEqual([
        `Hand machine ${id} was kept, because this Ren does not register its provider gone`,
      ])
      expect((yield* handsOf(template)).map((hand) => hand.machineId)).toEqual([id])
    }),
  )

  it.live("a hand refuses the retired brain before another chat can use it", () =>
    Effect.gen(function* () {
      const client = yield* SqlClient.SqlClient
      const subject = yield* handsWith({}, {}, { http: FetchHttpClient.layer })
      const owner = yield* Seed.owner()
      const first = yield* Seed.subject(owner.organizationId, owner.spaceId)
      const second = yield* Seed.subject(owner.organizationId, owner.spaceId)
      const template = yield* Seed.machineTemplate(owner.organizationId)
      const id = yield* Seed.hand(owner.spaceId, template, {
        phase: "ready",
        keep_alive_until: new Date(Date.now() + 60_000),
      })
      const root = yield* Effect.acquireRelease(
        Effect.promise(() => mkdtemp(join(tmpdir(), "hand-"))),
        (dir) => Effect.promise(() => rm(dir, { recursive: true, force: true })),
      )
      const server = yield* Layer.build(
        TestHand.layer({ machineId: id, generation: 1, workspace: root, publicKeys: [keys[0].publicKey] }),
      )
      const url = yield* TestHand.url.pipe(Effect.provide(server))
      yield* client`update machine set url = ${url} where id = ${id}`
      yield* Seed.bind(first, template)
      yield* Seed.bind(second, template)
      const old = yield* subject.hands.access(first, Seed.noOwnHand)
      const hello = (token: Redacted.Redacted) =>
        HandClient.make({ url: old.url, token: Effect.succeed(Redacted.value(token)) }).pipe(
          Effect.flatMap((api) => api["executor.hello"]()),
          Effect.provide(FetchHttpClient.layer),
        )
      expect((yield* hello(old.token)).machineId).toBe(id)
      yield* Seed.updateMachine(first.brainId, { generation: 2 })
      yield* client`update machine set url = 'http://127.0.0.1:1' where id = ${id}`
      expect((yield* subject.hands.access(second, Seed.noOwnHand).pipe(Effect.flip))._tag).toBe("Hands.Starting")
      yield* client`update machine set url = ${url} where id = ${id}`
      const next = yield* subject.hands.access(second, Seed.noOwnHand)
      expect((yield* hello(next.token)).machineId).toBe(id)
      expect((yield* hello(old.token).pipe(Effect.flip))._tag).toBe("UnauthorizedError")
      const again = yield* subject.hands.access({ ...first, generation: 2 }, Seed.noOwnHand)
      expect((yield* hello(again.token)).machineId).toBe(id)
      expect(yield* client`select refusals from machine where id = ${id}`).toEqual([{ refusals: [] }])
    }),
  )

  it.live("a hand refuses each token of a brain generation that retires in the second after it began", () =>
    Effect.gen(function* () {
      const client = yield* SqlClient.SqlClient
      const subject = yield* handsWith()
      const organizationId = yield* Seed.organization()
      const session = yield* subjectIn(organizationId)
      yield* Seed.bind(session, yield* Seed.machineTemplate(organizationId))
      const accessAt = (generation: number) =>
        subject.hands.access({ ...session, generation }, Seed.noOwnHand).pipe(
          Effect.flatMap((access) => HandToken.verify([keys[0].publicKey], Redacted.value(access.token))),
          Effect.map((claims) => Option.getOrThrow(claims).iat ?? 0),
        )
      yield* accessAt(1)
      const retire = client`update machine set generation = generation + 1 where id = ${Machine.ofBrain(session.brainId)}`
      const id = (yield* bindingOf(session)).machineId
      const refused = client<{ readonly before: number }>`
        select (refusals -> 0 ->> 'before')::int as before from machine where id = ${id}`.pipe(
        Effect.map((rows) => rows.at(0)?.before ?? 0),
      )
      yield* retire
      const first = yield* refused
      yield* client`update machine set refusals = '[]' where id = ${id}`
      const issued = yield* accessAt(2)
      expect(issued).toBeGreaterThan(first)
      yield* retire
      expect(yield* refused).toBeGreaterThanOrEqual(issued)
      yield* client`update machine set refusals = '[]' where id = ${id}`
      const last = yield* accessAt(3)
      yield* client`update brain set machine_id = null where id = ${session.brainId}`
      yield* client`delete from machine where id = ${Machine.ofBrain(session.brainId)}`
      expect(yield* refused).toBeGreaterThanOrEqual(last)
    }),
  )

  for (const hand of [
    { name: "from before the refusals", key: keys[0], answered: "Success", left: 0 },
    { name: "without the key of Ren's tokens", key: keys[1], answered: "Failure", left: 1 },
  ] as const)
    it.live(`a refusal that a hand ${hand.name} answers with 401 leaves ${hand.left} open`, () =>
      Effect.gen(function* () {
        const client = yield* SqlClient.SqlClient
        const http = Layer.effect(
          HttpClient.HttpClient,
          Effect.map(
            HttpClient.HttpClient,
            HttpClient.transform((answer, request) =>
              request.body._tag === "Uint8Array" &&
              new TextDecoder().decode(request.body.body).includes("executor.refuseBrain")
                ? Effect.succeed(
                    HttpClientResponse.fromWeb(
                      request,
                      Response.json({ _tag: "UnauthorizedError", message: "Authentication required" }, { status: 401 }),
                    ),
                  )
                : answer,
            ),
          ),
        ).pipe(Layer.provide(FetchHttpClient.layer))
        const subject = yield* handsWith({}, {}, { http })
        const owner = yield* Seed.owner()
        const chat = yield* Seed.subject(owner.organizationId, owner.spaceId)
        const template = yield* Seed.machineTemplate(owner.organizationId)
        const id = yield* Seed.hand(owner.spaceId, template, {
          phase: "ready",
          keep_alive_until: new Date(Date.now() + 60_000),
        })
        const workspace = yield* Effect.acquireRelease(
          Effect.promise(() => mkdtemp(join(tmpdir(), "hand-"))),
          (dir) => Effect.promise(() => rm(dir, { recursive: true, force: true })),
        )
        const server = yield* Layer.build(
          TestHand.layer({ machineId: id, generation: 1, workspace, publicKeys: [hand.key.publicKey] }),
        )
        const refusals = JSON.stringify([{ brain: Brain.ID.create(), before: 1, confirmedAt: null }])
        yield* client`update machine set url = ${yield* TestHand.url.pipe(Effect.provide(server))},
          refusals = ${refusals}::jsonb where id = ${id}`
        yield* Seed.bind(chat, template)
        const access = yield* subject.hands.access(chat, Seed.noOwnHand).pipe(Effect.result)
        expect(access._tag).toBe(hand.answered)
        expect(yield* client`select jsonb_array_length(refusals) as left from machine where id = ${id}`).toEqual([
          { left: hand.left },
        ])
      }),
    )

  it.live("a colocated hand holds the authenticated generation through signing and rejects a retired caller", () =>
    Effect.gen(function* () {
      const database = yield* Database.Service
      const subject = yield* handsWith()
      const session = yield* subjectIn(yield* Seed.organization())
      const client = yield* SqlClient.SqlClient
      const hand = {
        brainId: session.brainId,
        generation: session.generation,
        hasOldId: false,
        url: "http://localhost",
        renUrl: "http://own.test",
        readySince: new Date(),
        workspace: "/workspace",
        egress: false,
        canMount: false,
      } satisfies Hands.Hand
      yield* database.transaction((transaction) =>
        HandChoices.give(transaction, [session.sessionId], { placement: "colocated" }),
      )
      const access = subject.hands.access(session, Effect.succeed(hand))
      const locked = yield* Deferred.make<void>()
      const resume = yield* Deferred.make<void>()
      const issuing = yield* access.pipe(
        Effect.provideService(Statement.CurrentTransformer, (statement) =>
          statement.compile()[0].includes("clock_timestamp()")
            ? Deferred.succeed(locked, undefined).pipe(Effect.andThen(Deferred.await(resume)), Effect.as(statement))
            : Effect.succeed(statement),
        ),
        Effect.forkChild,
      )
      yield* Deferred.await(locked)
      const blocked =
        yield* client`select 1 from machine where id = ${Machine.ofBrain(session.brainId)} for update nowait`.pipe(
          Effect.flip,
          Effect.ensuring(Deferred.succeed(resume, undefined)),
        )
      expect(blocked.reason._tag).toBe("LockTimeoutError")
      const issued = yield* Fiber.join(issuing)
      expect(
        Option.getOrThrow(yield* HandToken.verify([keys[0].publicKey], Redacted.value(issued.token))).brainGeneration,
      ).toBe(1)
      yield* Seed.updateMachine(session.brainId, { generation: 2 })
      expect((yield* access.pipe(Effect.flip))._tag).toBe("GenerationRetiredError")
      expect(
        (yield* subject.hands.access(session, Effect.succeed({ ...hand, generation: 2 })).pipe(Effect.flip))._tag,
      ).toBe("GenerationRetiredError")
    }),
  )

  for (const change of ["the chat gets another hand", "a new machine replaces the hand"] as const)
    it.live(`an access that waited while ${change} gives no token of the former one`, () =>
      Effect.gen(function* () {
        const client = yield* SqlClient.SqlClient
        const database = yield* Database.Service
        const subject = yield* handsWith()
        const organizationId = yield* Seed.organization()
        const session = yield* subjectIn(organizationId)
        const next = yield* Seed.machineTemplate(organizationId)
        yield* Seed.bind(session, yield* Seed.machineTemplate(organizationId))
        const access = subject.hands.access(session, Seed.noOwnHand)
        yield* access
        const former = (yield* bindingOf(session)).machineId
        const waits = yield* Deferred.make<void>()
        const resume = yield* Deferred.make<void>()
        const late = yield* access.pipe(
          Effect.provideService(Statement.CurrentTransformer, (statement) =>
            statement.compile()[0].startsWith('select "refusals"')
              ? Deferred.succeed(waits, undefined).pipe(Effect.andThen(Deferred.await(resume)), Effect.as(statement))
              : Effect.succeed(statement),
          ),
          Effect.flip,
          Effect.forkChild,
        )
        yield* Deferred.await(waits)
        yield* change === "the chat gets another hand"
          ? database.transaction((transaction) =>
              transaction
                .update(Database.Schema.session_hand)
                .set({ state: "leaving" })
                .where(eq(Database.Schema.session_hand.session_id, session.sessionId))
                .pipe(
                  Effect.andThen(
                    HandChoices.give(transaction, [session.sessionId], {
                      placement: "remote",
                      machineTemplateId: next,
                    }),
                  ),
                ),
            )
          : client`update machine set generation = generation + 1 where id = ${former}`
        yield* Deferred.succeed(resume, undefined)
        expect((yield* Fiber.join(late))._tag).toBe("Hands.Starting")
      }).pipe(Effect.timeout("4 seconds")),
    )

  it.live("a chat gets its hand again when the cleanup deletes its expired one at the same moment", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const subject = yield* handsWith()
      const organizationId = yield* Seed.organization()
      const template = yield* Seed.machineTemplate(organizationId)
      const session = yield* subjectIn(organizationId)
      yield* Seed.bind(session, template)
      const access = subject.hands.access(session, Seed.noOwnHand)
      yield* access
      yield* sql`update session_hand set reserved_until = now() - interval '1 day'`
      yield* sql`update machine set keep_alive_until = null`
      const waits = yield* Deferred.make<void>()
      const resume = yield* Deferred.make<void>()
      const cleaning = yield* subject.hands.cleanup.pipe(
        Effect.provideService(Statement.CurrentTransformer, (statement) =>
          statement.compile()[0].startsWith('delete from "machine"')
            ? Deferred.succeed(waits, undefined).pipe(Effect.andThen(Deferred.await(resume)), Effect.as(statement))
            : Effect.succeed(statement),
        ),
        Effect.forkChild,
      )
      yield* Deferred.await(waits)
      const taking = yield* access.pipe(Effect.forkChild)
      yield* contended
      yield* Deferred.succeed(resume, undefined)
      yield* Fiber.join(cleaning)
      yield* Fiber.join(taking)
      expect((yield* bindingOf(session)).machineId).not.toBeNull()
      expect((yield* handsOf(template)).map((hand) => hand.sessions)).toEqual([1])
    }).pipe(Effect.timeout("4.5 seconds")),
  )

  it.live("two chats of one brain get access to different hands: its own machine and a machine of a template", () =>
    Effect.gen(function* () {
      const subject = yield* handsWith()
      const organizationId = yield* Seed.organization()
      const first = yield* subjectIn(organizationId)
      const creator = yield* Seed.user()
      const second = {
        ...first,
        sessionId: yield* Seed.session({ ...first, createdBy: creator.id }),
      }
      const own = {
        brainId: first.brainId,
        generation: 1,
        hasOldId: false,
        url: "http://own-machine.test",
        renUrl: "http://own.test",
        readySince: new Date(),
        workspace: "/home/user/workspace",
        egress: false,
        canMount: true,
      } satisfies Hands.Hand
      const database = yield* Database.Service
      yield* database.transaction((transaction) =>
        HandChoices.give(transaction, [first.sessionId], { placement: "colocated" }),
      )
      yield* Seed.bind(second, yield* Seed.machineTemplate(organizationId))
      const accesses = yield* Effect.forEach([first, second], (chat) => subject.hands.access(chat, Effect.succeed(own)))
      const claims = yield* Effect.forEach(accesses, (access) =>
        Effect.map(HandToken.verify([keys[0].publicKey], Redacted.value(access.token)), Option.getOrThrow),
      )
      const machineId = String((yield* bindingOf(second)).machineId)
      expect(claims.map((claim) => (claim.typ === "hand" ? String(claim.machine) : undefined))).toEqual([
        Machine.ofBrain(first.brainId),
        machineId,
      ])
      expect(accesses.map((access) => [String(access.machineId), access.directory, access.canGetKeys])).toEqual([
        [Machine.ofBrain(first.brainId), `/home/user/workspace/${first.sessionId}`, true],
        [machineId, `/workspace/${second.sessionId}`, true],
      ])
      expect(accesses.map((access) => access.abilities?.includes(Machine.Ability.drivesMount))).toEqual([true, false])
      const hands = yield* subject.hands.find([first.sessionId, second.sessionId], Option.some(own))
      expect([first, second].map((chat) => hands.get(chat.sessionId))).toMatchObject([
        { placement: "colocated", machineId: Machine.ofBrain(first.brainId), folder: accesses[0]?.directory },
        { placement: "remote", machineId, folder: accesses[1]?.directory, name: "Sandbox", status: "ready" },
      ])
    }),
  )

  it.live("a person's own device goes only to code that names `delivered`, and with no key", () =>
    Effect.gen(function* () {
      const subject = yield* handsWith()
      const owner = yield* Seed.owner()
      const session = yield* Seed.subject(owner.organizationId, owner.spaceId)
      const root = "/Users/ada/.ren/chats"
      const device = yield* Seed.laptop(owner, { url: "http://laptop.test", root, spaceIds: [owner.spaceId] })
      yield* Seed.onDevice(session.sessionId, device.machineId)
      const access = (features?: ReadonlyArray<string>) =>
        subject.hands.access(session, Seed.noOwnHand, features && { features })
      expect(yield* access(["delivered"])).toMatchObject({
        directory: `${root}/${session.sessionId}`,
        sharedDirectory: "/Users/ada/.ren",
        url: new URL("http://laptop.test"),
        machineId: device.machineId,
        canGetKeys: false,
        egress: false,
        abilities: ["shell", "files"],
      })
      for (const features of [undefined, [], ["notes"]])
        expect((yield* access(features).pipe(Effect.flip)).message).toBe(
          "Ren must update this chat before it can use Ada’s MacBook.",
        )
    }),
  )

  it.live("a device that is offline, no longer allowed or removed gives no access and says why", () =>
    Effect.gen(function* () {
      const subject = yield* handsWith()
      const client = yield* SqlClient.SqlClient
      const owner = yield* Seed.owner()
      const session = yield* Seed.subject(owner.organizationId, owner.spaceId)
      const device = yield* Seed.laptop(owner, {
        url: "http://laptop.test",
        root: "/chats",
        spaceIds: [owner.spaceId],
      })
      yield* Seed.onDevice(session.sessionId, device.machineId)
      const refusal = Effect.map(
        subject.hands.access(session, Seed.noOwnHand, { features: ["delivered"] }).pipe(Effect.flip),
        (error) => [error._tag, error.message],
      )
      const status = Effect.map(
        subject.hands.find([session.sessionId], Option.none()),
        (found) => found.get(session.sessionId)?.status,
      )
      yield* client`update machine set phase = 'offline', offline_since = '2026-12-30 08:00' where id = ${device.machineId}`
      expect([yield* refusal, yield* status]).toEqual([
        ["Hands.Offline", "Ada’s MacBook is offline since 2026-12-30T08:00:00.000Z."],
        "offline",
      ])
      const isWaiting = Effect.map(subject.hands.describe(session.sessionId, Option.none()), (info) =>
        info.state.status === "offline" ? info.state.isWaiting : undefined,
      )
      const waited = (hours: number) =>
        Effect.andThen(
          client`update session_hand set waiting_since = (now() at time zone 'utc') - make_interval(hours => ${hours})
            where session_id = ${session.sessionId}`,
          isWaiting,
        )
      expect([yield* isWaiting, yield* waited(1), yield* waited(25)]).toEqual([false, true, false])
      // oxlint-disable-next-line ren/no-comments -- The device names the machine, not the chat's own copy of its id.
      yield* client`update session_hand set machine_id = null where session_id = ${session.sessionId}`
      expect(yield* status).toBe("offline")
      yield* client`update machine set phase = 'ready' where id = ${device.machineId}`
      yield* client`delete from member where user_id = ${owner.createdBy}`
      expect([yield* refusal, yield* status]).toEqual([
        ["Hands.NotFound", "This space can no longer use Ada’s MacBook."],
        "removed",
      ])
      yield* Seed.member(owner.organizationId, owner.createdBy, "member")
      yield* client`delete from device_space where device_id = ${device.id}`
      expect([yield* refusal, yield* status]).toEqual([
        ["Hands.NotFound", "This space can no longer use Ada’s MacBook."],
        "removed",
      ])
      yield* client`update device set removed_at = now() where id = ${device.id}`
      expect([yield* refusal, yield* status]).toEqual([
        ["Hands.NotFound", "Ada’s MacBook was removed from Ren."],
        "removed",
      ])
    }),
  )

  it.live("a removal of the space while Ren opens the device gives no token", () =>
    Effect.gen(function* () {
      const subject = yield* handsWith()
      const client = yield* SqlClient.SqlClient
      const owner = yield* Seed.owner()
      const session = yield* Seed.subject(owner.organizationId, owner.spaceId)
      const device = yield* Seed.laptop(owner, {
        url: "http://laptop.test",
        root: "/chats",
        spaceIds: [owner.spaceId],
      })
      yield* Seed.onDevice(session.sessionId, device.machineId)
      const signing = yield* Deferred.make<void>()
      const resume = yield* Deferred.make<void>()
      const opening = yield* subject.hands.access(session, Seed.noOwnHand, { features: ["delivered"] }).pipe(
        Effect.provideService(Statement.CurrentTransformer, (statement) =>
          statement.compile()[0].includes("clock_timestamp()")
            ? Deferred.succeed(signing, undefined).pipe(Effect.andThen(Deferred.await(resume)), Effect.as(statement))
            : Effect.succeed(statement),
        ),
        Effect.flip,
        Effect.forkChild,
      )
      yield* Deferred.await(signing)
      yield* client`delete from device_space where device_id = ${device.id}`
      yield* Deferred.succeed(resume, undefined)
      expect((yield* Fiber.join(opening)).message).toBe("This space can no longer use Ada’s MacBook.")
    }),
  )

  it.live("a renewal releases the first chat when shutdown holds the second, then renews both", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const subject = yield* handsWith()
      const organizationId = yield* Seed.organization()
      const template = yield* Seed.machineTemplate(organizationId)
      const first = yield* subjectIn(organizationId)
      const second = yield* subjectIn(organizationId)
      yield* Seed.bind(first, template)
      yield* Seed.bind(second, template)
      yield* sql`update session_hand set reserved_until = now() + interval '1 hour'`
      const held = yield* Deferred.make<void>()
      const finish = yield* Deferred.make<void>()
      const stop = sql.withTransaction(
        Effect.gen(function* () {
          yield* sql`update agent_session set continue_message_id = null where id = ${second.sessionId}`
          yield* Deferred.succeed(held, undefined)
          yield* Deferred.await(finish)
          yield* sql`update agent_session set continue_message_id = null where id = ${first.sessionId}`
        }),
      )
      yield* Effect.all(
        [
          stop,
          Deferred.await(held).pipe(Effect.andThen(subject.hands.renew([second.sessionId, first.sessionId]))),
          contended.pipe(Effect.andThen(Deferred.succeed(finish, undefined))),
        ],
        { concurrency: 3 },
      ).pipe(Effect.timeout("4 seconds"))
      expect(
        yield* sql`select count(*)::int as renewed from session_hand where reserved_until > now() + interval '2 days'`,
      ).toEqual([{ renewed: 2 }])
    }),
  )

  it.live("a lock failure outside the hand and template locks keeps the database error", () =>
    Effect.gen(function* () {
      const client = yield* SqlClient.SqlClient
      const database = yield* Database.Service
      const session = yield* subjectIn(yield* Seed.organization())
      const held = yield* Deferred.make<void>()
      const finish = yield* Deferred.make<void>()
      const holding = yield* client
        .withTransaction(
          client`select 1 from agent_session where id = ${session.sessionId} for update`.pipe(
            Effect.andThen(Deferred.succeed(held, undefined)),
            Effect.andThen(Deferred.await(finish)),
          ),
        )
        .pipe(Effect.forkChild)
      yield* Deferred.await(held)
      const attempts = yield* Ref.make(0)
      const result = yield* MachineRows.writeHands(database, (transaction) =>
        Ref.update(attempts, (n) => n + 1).pipe(
          Effect.andThen(
            transaction.execute(sql`select 1 from agent_session where id = ${session.sessionId} for update nowait`),
          ),
        ),
      ).pipe(Effect.exit, Effect.ensuring(Deferred.succeed(finish, undefined)))
      yield* Fiber.join(holding)
      expect(Exit.hasDies(result)).toBe(true)
      expect(yield* Ref.get(attempts)).toBe(1)
    }),
  )

  it.live("a cancelled batch stops after rolling back the contested locks", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const database = yield* Database.Service
      const organizationId = yield* Seed.organization()
      const first = yield* subjectIn(organizationId)
      const second = yield* subjectIn(organizationId)
      const held = yield* Deferred.make<void>()
      const finish = yield* Deferred.make<void>()
      const holding = yield* sql
        .withTransaction(
          sql`select 1 from agent_session where id = ${second.sessionId} for update`.pipe(
            Effect.andThen(Deferred.succeed(held, undefined)),
            Effect.andThen(Deferred.await(finish)),
          ),
        )
        .pipe(Effect.forkChild)
      yield* Deferred.await(held)
      const failed = yield* Deferred.make<string>()
      const attempts = yield* Ref.make(0)
      const batch = yield* MachineRows.writeHands(database, (transaction) =>
        Effect.gen(function* () {
          yield* Ref.update(attempts, (n) => n + 1)
          yield* MachineRows.lockHands(transaction, [first.sessionId, second.sessionId]).pipe(
            Effect.tapError((error) => Deferred.succeed(failed, String(error.cause))),
          )
        }),
      ).pipe(Effect.provide(TestClock.layer()), Effect.forkChild)
      const reason = yield* Deferred.await(failed).pipe(Effect.timeout("2 seconds"))
      yield* Fiber.interrupt(batch)
      yield* Deferred.succeed(finish, undefined)
      yield* Fiber.join(holding)
      expect(reason).toContain("LockTimeoutError")
      expect(Exit.hasInterrupts(yield* Fiber.await(batch))).toBe(true)
      expect(yield* Ref.get(attempts)).toBe(1)
      yield* sql`select id from agent_session for update nowait`
    }),
  )

  it.live("only the current hand receives a reservation or provides a directory", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const subject = yield* handsWith()
      const organizationId = yield* Seed.organization()
      const session = yield* subjectIn(organizationId)
      const template = yield* Seed.machineTemplate(organizationId)
      yield* sql`insert into session_hand (id, session_id, state, template_id, reserved_until)
        values ('shd_prior', ${session.sessionId}, 'leaving', ${template}, now() + interval '1 hour')`
      yield* subject.hands.renew([session.sessionId])
      expect(yield* subject.hands.find([session.sessionId], Option.none())).toEqual(new Map())
      expect(yield* sql`select reserved_until < now() + interval '2 hours' as unchanged from session_hand`).toEqual([
        { unchanged: true },
      ])
    }),
  )

  it.live("each chat of one brain has its own hand: a folder on a cloud machine, on the brain's or on a device", () =>
    Effect.gen(function* () {
      const database = yield* Database.Service
      const subject = yield* handsWith()
      const organizationId = yield* Seed.organization()
      const spaceId = yield* Seed.team(organizationId)
      const owner = yield* Seed.user()
      const machineTemplateId = yield* Seed.machineTemplate(organizationId)
      const deviceId = yield* Seed.device(
        { organizationId, userId: owner.id },
        { name: "Ada’s MacBook", spaceIds: [spaceId] },
      )
      const choices = [
        { placement: "remote", machineTemplateId },
        { placement: "colocated" },
        { placement: "device", deviceId },
        { placement: "none" },
      ] satisfies ReadonlyArray<SessionHand.Choice>
      const chats = yield* Effect.forEach(choices, (choice) =>
        Effect.gen(function* () {
          const session = yield* subjectIn(organizationId)
          yield* database.transaction((transaction) => HandChoices.give(transaction, [session.sessionId], choice))
          return session.sessionId
        }),
      )
      const own = {
        brainId: Brain.ID.create(),
        generation: 1,
        hasOldId: false,
        url: "http://localhost",
        renUrl: "http://own.test",
        readySince: new Date(),
        workspace: "/home/user/workspace",
        egress: true,
        canMount: true,
      } satisfies Hands.Hand
      const found = yield* subject.hands.find(chats, Option.some(own))
      expect(chats.map((id) => [found.get(id)?.placement, found.get(id)?.folder])).toEqual([
        ["remote", `/workspace/${chats[0]}`],
        ["colocated", `/home/user/workspace/${chats[1]}`],
        ["device", `/Users/ada/.ren/chats/${chats[2]}`],
        ["none", null],
      ])
      expect(yield* Ref.get(subject.probe.provisions)).toEqual([])
    }),
  )

  it.live("a hand machine from before the machine table keeps its old id in its token until it is replaced", () =>
    Effect.gen(function* () {
      const database = yield* Database.Service
      const subject = yield* handsWith()
      const organizationId = yield* Seed.organization()
      const template = yield* Seed.machineTemplate(organizationId)
      const session = yield* subjectIn(organizationId)
      const oldId = Hand.ID.create()
      const machineId = yield* Seed.hand(session.spaceId, template, {
        old_id: oldId,
        binding: { machineId: Machine.ofHand(oldId) },
        url: "http://old-hand.test",
        phase: "ready",
        generation: 3,
        keep_alive_until: new Date(Date.now() + 60 * 60_000),
      })
      yield* Seed.bind(session, template)
      yield* database.db
        .update(Database.Schema.session_hand)
        .set({ machine_id: machineId, reserved_until: new Date(Date.now() + 60 * 60_000) })
        .where(eq(Database.Schema.session_hand.session_id, session.sessionId))
      const access = yield* subject.hands.access(session, Seed.noOwnHand)
      expect([access.url.href, access.generation]).toEqual(["http://old-hand.test/", 3])
      expect(yield* HandToken.verify([keys[0].publicKey], Redacted.value(access.token))).toEqual(
        Option.some(
          expect.objectContaining({
            typ: "environment",
            environment: oldId,
            generation: 3,
            iat: expect.any(Number),
            brainGeneration: 1,
            brain: Brain.ofSession(session.sessionId),
          }),
        ),
      )
      expect(yield* Ref.get(subject.probe.provisions)).toEqual([])
      yield* Ref.set(subject.probe.gone, new Set([machineId]))
      yield* database.db
        .update(Database.Schema.machine)
        .set({ keep_alive_until: null })
        .where(eq(Database.Schema.machine.id, machineId))
      const next = yield* subject.hands.access(session, Seed.noOwnHand)
      expect([next.generation, yield* Ref.get(subject.probe.provisions)]).toEqual([4, [machineId]])
      expect(yield* HandToken.verify([keys[0].publicKey], Redacted.value(next.token))).toEqual(
        Option.some(expect.objectContaining({ typ: "hand", machine: machineId, generation: 4, brainGeneration: 1 })),
      )
    }),
  )

  it.live(
    "the first access makes a hand and a token for the session's brain, signed with the first key; the next reuses it",
    () =>
      Effect.gen(function* () {
        const subject = yield* handsWith()
        const organizationId = yield* Seed.organization()
        const environmentTemplateId = yield* Seed.machineTemplate(organizationId)
        const session = yield* subjectIn(organizationId)
        yield* Seed.bind(session, environmentTemplateId)
        const before = Date.now()
        const access = yield* subject.hands.access(session, Seed.noOwnHand)
        const after = Date.now()
        const again = yield* subject.hands.access(session, Seed.noOwnHand)
        const provisions = yield* Ref.get(subject.probe.provisions)
        expect(provisions.length).toBe(1)
        expect([access.directory, access.generation]).toEqual([`/workspace/${session.sessionId}`, 1])
        expect(again.url.href).toBe(access.url.href)
        const claims = yield* HandToken.verify([keys[0].publicKey], Redacted.value(access.token))
        expect(Option.map(claims, (found) => [found.kid, HandToken.machineOf(found), found.brain])).toEqual(
          Option.some(["new", ...provisions, Brain.ofSession(session.sessionId)]),
        )
        expect(DateTime.toEpochMillis(access.expiresAt) - before).toBeGreaterThan(14 * 60_000)
        expect(DateTime.toEpochMillis(access.expiresAt) - after).toBeLessThanOrEqual(15 * 60_000)
      }),
  )

  it.live("a hand token never lives longer than a hand refuses a retired brain, whatever the setting", () =>
    Effect.gen(function* () {
      const subject = yield* handsWith({ ENVIRONMENT_TOKEN_LIFETIME: "1 hour" })
      const organizationId = yield* Seed.organization()
      const session = yield* subjectIn(organizationId)
      yield* Seed.bind(session, yield* Seed.machineTemplate(organizationId))
      const access = yield* subject.hands.access(session, Seed.noOwnHand)
      expect(DateTime.toEpochMillis(access.expiresAt) - Date.now()).toBeLessThanOrEqual(15 * 60_000)
    }),
  )

  it.live(
    "a remote hand goes through Ren's egress with its own proxy login when its provider can, and its access says so; without an egress it gets none (C2)",
    () =>
      Effect.gen(function* () {
        const egressOf = Effect.fnUntraced(function* (options: {
          readonly canEgress: boolean
          readonly hasEgress: boolean
        }) {
          const subject = yield* handsWith({}, { egress: options.canEgress }, { hasEgress: options.hasEgress })
          const organizationId = yield* Seed.organization()
          const session = yield* subjectIn(organizationId)
          yield* Seed.bind(session, yield* Seed.machineTemplate(organizationId))
          const access = yield* subject.hands.access(session, Seed.noOwnHand)
          const proxy = Option.flatMap(
            Option.fromNullishOr((yield* Ref.get(subject.probe.networks)).at(0)),
            (network) => MachineProvider.proxyOf(network.egressTraffic),
          )
          const verified = Option.isSome(proxy)
            ? yield* subject.callers.verify({
                kind: "ProxyLogin",
                username: proxy.value.username,
                password: proxy.value.password,
              })
            : undefined
          return { sharedDirectory: access.sharedDirectory, egress: access.egress, verified }
        })
        expect(yield* egressOf({ canEgress: true, hasEgress: true })).toEqual({
          sharedDirectory: "/workspace/.ren",
          egress: true,
          verified: {
            ok: true,
            caller: {
              workload: { kind: "hand", id: expect.any(String), generation: 1 },
              organizationId: expect.any(String),
            },
          },
        })
        expect(yield* egressOf({ canEgress: false, hasEgress: true })).toMatchObject({
          egress: false,
          verified: undefined,
        })
        expect(yield* egressOf({ canEgress: true, hasEgress: false })).toMatchObject({
          egress: false,
          verified: undefined,
        })
      }),
  )

  it.live("a limited remote hand also reaches Ren's server, where it fetches Ren's code at its start", () =>
    Effect.gen(function* () {
      const database = yield* Database.Service
      const subject = yield* handsWith(
        { REN_URL: "https://ren.example.com" },
        { canLimitHosts: true },
        { network: MachineNetwork.layerNone },
      )
      const organizationId = yield* Seed.organization()
      const session = yield* subjectIn(organizationId)
      const environmentTemplateId = yield* Seed.machineTemplate(organizationId)
      yield* database.db
        .update(Database.Schema.machine_template)
        .set({
          networking: {
            type: "limited",
            allowPackageManagers: false,
            allowMcpServers: false,
            allowedHosts: ["api.example.com"],
          },
        })
        .where(eq(Database.Schema.machine_template.id, environmentTemplateId))
      yield* Seed.bind(session, environmentTemplateId)
      yield* subject.hands.access(session, Seed.noOwnHand)
      expect((yield* Ref.get(subject.probe.networks)).map((network) => network.hosts)).toEqual([
        Option.some(["api.example.com", "ren.example.com"]),
      ])
    }),
  )

  it.live("a chat's background process keeps its remote hand awake, as it keeps the brain", () =>
    Effect.gen(function* () {
      const database = yield* Database.Service
      const subject = yield* handsWith()
      const organizationId = yield* Seed.organization()
      const session = yield* subjectIn(organizationId)
      yield* Seed.bind(session, yield* Seed.machineTemplate(organizationId))
      yield* subject.hands.access(session, Seed.noOwnHand)
      const machineId = (yield* database.db
        .select({ id: Database.Schema.session_hand.machine_id })
        .from(Database.Schema.session_hand)
        .where(eq(Database.Schema.session_hand.session_id, session.sessionId))).at(0)?.id
      if (!machineId) return yield* Effect.die(new Error("The session has no environment"))
      yield* database.db
        .update(Database.Schema.machine)
        .set({ keep_alive_until: new Date(Date.now() + 60_000) })
        .where(eq(Database.Schema.machine.id, machineId))
      yield* Ref.set(subject.probe.keptAlive, [])
      yield* subject.hands.keepAwake([session.sessionId], new Date())
      expect(yield* Ref.get(subject.probe.keptAlive)).toEqual([machineId])
    }),
  )

  it.live("a hand pinned to an older system receives only frozen downloads, including after a wake", () =>
    Effect.gen(function* () {
      const database = yield* Database.Service
      const bucket = yield* TestBundles.bucket
      const parts = Bundle.kinds.map((kind) => ({ kind, version: "1".repeat(16), sha256: "a".repeat(64) }))
      const bundles = Bundle.legacy.map((kind) => ({ kind, version: "2".repeat(16), sha256: "b".repeat(64) }))
      yield* bucket.put(Bundle.manifestKey, JSON.stringify({ parts, bundles }))
      const subject = yield* handsWith(bucket.config, { systemImage: "base:new" }, { runningVersion: "0.0.0" })
      const organizationId = yield* Seed.organization()
      const session = yield* subjectIn(organizationId)
      const template = yield* Seed.machineTemplate(organizationId)
      yield* builds(template, { image: "custom:old", label: "seeded", system: "base:old" })
      yield* Seed.bind(session, template)
      const first = yield* subject.hands.access(session, Seed.noOwnHand)
      yield* database.db
        .update(Database.Schema.machine)
        .set({ keep_alive_until: new Date(0) })
        .where(eq(Database.Schema.machine.kind, "hand"))
      const woke = yield* subject.hands.access(session, Seed.noOwnHand)
      expect(woke.generation).toBe(first.generation)
      const links = yield* Ref.get(subject.probe.downloads)
      expect(
        links.map((text) => Schema.decodeUnknownSync(Bundle.Downloads)(text).map((part) => [part.kind, part.version])),
      ).toEqual([
        [
          ["dependencies", "2".repeat(16)],
          ["executor", "2".repeat(16)],
        ],
      ])
    }),
  )

  it.live(
    "during a rollback a new image boots and wakes on the frozen hand, then takes the repaired release in place",
    () =>
      Effect.gen(function* () {
        const database = yield* Database.Service
        const bucket = yield* TestBundles.bucket
        const bundles = Bundle.legacy.map((kind) => ({ kind, version: "1".repeat(16), sha256: "a".repeat(64) }))
        const parts = Bundle.kinds.map((kind) => ({ kind, version: "2".repeat(16), sha256: "b".repeat(64) }))
        const legacyServer = {
          revision: 7,
          sha256: new Bun.CryptoHasher("sha256").update(JSON.stringify(bundles)).digest("hex"),
        }
        const rollback = { parts, bundles, partsRun: 17, legacyRun: 18, legacyServer }
        yield* bucket.put(Bundle.manifestKey, JSON.stringify(rollback))
        const installed: Array<string> = []
        const subject = yield* handsWith(
          bucket.config,
          { systemImage: "base:new", canBootstrap: true },
          { onInstall: (_, version) => Effect.sync(() => void installed.push(version)) },
        )
        const organizationId = yield* Seed.organization()
        const session = yield* subjectIn(organizationId)
        yield* Seed.bind(session, yield* Seed.machineTemplate(organizationId))
        const first = yield* subject.hands.access(session, Seed.noOwnHand)
        const wake = Effect.gen(function* () {
          yield* database.db
            .update(Database.Schema.machine)
            .set({ keep_alive_until: new Date(0) })
            .where(eq(Database.Schema.machine.kind, "hand"))
          expect((yield* subject.hands.access(session, Seed.noOwnHand)).generation).toBe(first.generation)
        })
        yield* wake
        const frozen = Bundle.treeOf(bundles, "executor")
        expect(installed).toEqual([frozen])
        const repair = Bundle.kinds.map((kind) => {
          const shared = kind === "dependencies" || kind === "executor"
          return {
            kind,
            version: shared ? "1".repeat(16) : "3".repeat(16),
            sha256: shared ? "a".repeat(64) : "c".repeat(64),
          }
        })
        yield* bucket.put(Bundle.manifestKey, JSON.stringify({ ...rollback, parts: repair, partsRun: 19 }))
        yield* wake
        const fixed = Bundle.executorVersion(Bundle.treeOf(repair, "executor"), "3".repeat(16))
        expect(installed).toEqual([frozen, fixed])
        yield* bucket.put(
          Bundle.manifestKey,
          JSON.stringify({ ...rollback, parts: repair, partsRun: 19, legacyRun: 20 }),
        )
        yield* wake
        expect(installed).toEqual([frozen, fixed, frozen])
        expect(yield* Ref.get(subject.probe.destroyed)).toEqual([])
      }),
  )

  it.live("publishing the first starter does not destroy a hand created in the middle of the rollout", () =>
    Effect.gen(function* () {
      const database = yield* Database.Service
      const bucket = yield* TestBundles.bucket
      const bundles = Bundle.legacy.map((kind) => ({ kind, version: "1".repeat(16), sha256: "a".repeat(64) }))
      const parts = Bundle.kinds.map((kind) => ({ kind, version: "2".repeat(16), sha256: "b".repeat(64) }))
      yield* bucket.put(Bundle.manifestKey, JSON.stringify({ bundles }))
      const recorded: Array<string | undefined> = []
      const subject = yield* handsWith(
        bucket.config,
        { systemImage: "base:new", canBootstrap: true },
        {
          onInstall: (id, version) =>
            Effect.gen(function* () {
              if (!version.startsWith("3")) return
              const row = (yield* database.db
                .select()
                .from(Database.Schema.machine)
                .where(eq(Database.Schema.machine.id, id))
                .pipe(Effect.orDie)).at(0)
              recorded.push(row?.bundles?.executor)
            }),
        },
      )
      const organizationId = yield* Seed.organization()
      const session = yield* subjectIn(organizationId)
      yield* Seed.bind(session, yield* Seed.machineTemplate(organizationId))
      const first = yield* subject.hands.access(session, Seed.noOwnHand)
      yield* bucket.put(Bundle.manifestKey, JSON.stringify({ parts, bundles }))
      yield* database.db
        .update(Database.Schema.machine)
        .set({ keep_alive_until: new Date(0) })
        .where(eq(Database.Schema.machine.kind, "hand"))
      const woke = yield* subject.hands.access(session, Seed.noOwnHand)
      expect(woke.generation).toBe(first.generation)
      expect(yield* Ref.get(subject.probe.destroyed)).toEqual([])
      const row = (yield* database.db
        .select()
        .from(Database.Schema.machine)
        .where(eq(Database.Schema.machine.kind, "hand"))).at(0)
      expect(row?.bundles).toMatchObject({
        dependencies: "2".repeat(16),
        executor: "2".repeat(16),
        starter: "2".repeat(16),
      })
      yield* database.db
        .update(Database.Schema.machine)
        .set({ bundles: { executor: "1".repeat(16), dependencies: "1".repeat(16) }, keep_alive_until: new Date(0) })
        .where(eq(Database.Schema.machine.kind, "hand"))
      yield* bucket.publish(parts.map((part) => ({ kind: part.kind, sha256: part.sha256, version: "3".repeat(16) })))
      const replay = yield* subject.hands.access(session, Seed.noOwnHand)
      expect(replay.generation).toBe(first.generation)
      expect(recorded).toEqual(["2".repeat(16)])
      expect(yield* Ref.get(subject.probe.destroyed)).toEqual([])
    }),
  )

  it.live("a hand that runs the code of its own image starts and wakes beside a bucket of downloads", () =>
    Effect.gen(function* () {
      const bucket = yield* TestBundles.bucket
      const release = (letter: string) =>
        Bundle.kinds.map((kind) => ({ kind, version: letter.repeat(16), sha256: "b".repeat(64) }))
      yield* bucket.publish(release("a"))
      const subject = yield* handsWith(bucket.config, { hasOwnCode: true }, { runningVersion: "0.0.0" })
      const organizationId = yield* Seed.organization()
      const session = yield* subjectIn(organizationId)
      yield* Seed.bind(session, yield* Seed.machineTemplate(organizationId))
      const access = subject.hands.access(session, Seed.noOwnHand)
      const first = yield* access
      yield* bucket.publish(release("c"))
      yield* sleeps
      expect((yield* access).url.href).toBe(first.url.href)
      expect(yield* Ref.get(subject.probe.destroyed)).toEqual([])
    }).pipe(Effect.timeout("10 seconds")),
  )

  it.live("a worker that missed the launch record recovers the running hand before choosing a replacement", () =>
    Effect.gen(function* () {
      const database = yield* Database.Service
      const bucket = yield* TestBundles.bucket
      const parts = Bundle.kinds.map((kind) => ({ kind, version: "a".repeat(16), sha256: "b".repeat(64) }))
      yield* bucket.publish(parts)
      const subject = yield* handsWith(bucket.config, { systemImage: "base:new" })
      const organizationId = yield* Seed.organization()
      const session = yield* subjectIn(organizationId)
      yield* Seed.bind(session, yield* Seed.machineTemplate(organizationId))
      const first = yield* subject.hands.access(session, Seed.noOwnHand)
      const id = (yield* Ref.get(subject.probe.provisions)).at(0)
      if (!id) return yield* Effect.die(new Error("No machine"))
      yield* database.db
        .update(Database.Schema.machine)
        .set({
          binding: {
            machineId: id,
            launch: { image: "base:new", versions: Bundle.versionsOf(parts), format: "current" },
          },
          bundles: null,
          keep_alive_until: new Date(0),
        })
        .where(eq(Database.Schema.machine.kind, "hand"))
      const replay = yield* subject.hands.access(session, Seed.noOwnHand)
      expect(replay.generation).toBe(first.generation)
      expect(
        (yield* database.db.select().from(Database.Schema.machine).where(eq(Database.Schema.machine.kind, "hand"))).at(
          0,
        )?.bundles?.executor,
      ).toBe("a".repeat(16))
      expect(yield* Ref.get(subject.probe.destroyed)).toEqual([])
    }),
  )

  it.live("a hand that wakes on another release than Ren recorded keeps its machine, and Ren records the release", () =>
    Effect.gen(function* () {
      const database = yield* Database.Service
      const bucket = yield* TestBundles.bucket
      yield* bucket.publish(Bundle.kinds.map((kind) => ({ kind, version: "2".repeat(16), sha256: "b".repeat(64) })))
      const subject = yield* handsWith(bucket.config)
      const organizationId = yield* Seed.organization()
      const session = yield* subjectIn(organizationId)
      yield* Seed.bind(session, yield* Seed.machineTemplate(organizationId))
      yield* subject.hands.access(session, Seed.noOwnHand)
      const old = { executor: "1".repeat(16), dependencies: "1".repeat(16), starter: "1".repeat(16) }
      yield* database.db.update(Database.Schema.machine).set({ phase: "waking", bundles: old }).where(isHand)
      const row = yield* subject.hands.access(session, Seed.noOwnHand).pipe(
        Effect.ignore,
        Effect.andThen(database.db.select().from(Database.Schema.machine).where(isHand)),
        Effect.map((rows) => rows.at(0)),
        Effect.repeat({ until: (found) => found?.phase === "ready", schedule: Schedule.spaced("50 millis") }),
        Effect.timeout("10 seconds"),
      )
      expect(row).toMatchObject({ generation: 1, bundles: { executor: "2".repeat(16) } })
      expect(yield* Ref.get(subject.probe.destroyed)).toEqual([])
    }),
  )

  it.effect("a hand that is silent when its template adds steps stays while its provider says nothing", () =>
    Effect.gen(function* () {
      const database = yield* Database.Service
      const asked = yield* Deferred.make<void>()
      const told = yield* Deferred.make<void>()
      const subject = yield* handsWith(
        {},
        {
          stepsBetween: () => Option.some([{ command: "apt-get install -y ffmpeg", user: "root" }]),
          status: Deferred.succeed(told, undefined).pipe(
            Effect.andThen(Effect.fail(new MachineProvider.Failed({ message: "the provider answered 503" }))),
          ),
        },
        {
          http: Layer.succeed(
            HttpClient.HttpClient,
            HttpClient.make(() => Deferred.succeed(asked, undefined).pipe(Effect.andThen(Effect.never))),
          ),
        },
      )
      const owner = yield* Seed.owner()
      const chat = yield* Seed.subject(owner.organizationId, owner.spaceId)
      const template = yield* Seed.machineTemplate(owner.organizationId)
      yield* builds(template, { image: "image-2", label: "two" })
      const id = yield* Seed.hand(owner.spaceId, template, {
        phase: "ready",
        url: "http://asleep.test",
        keep_alive_until: new Date(0),
      })
      yield* database.db
        .update(Database.Schema.machine)
        .set({
          binding: { machineId: id },
          image: "image-1",
          image_template: { machineTemplateId: template, config: { label: "one" }, system: null },
        })
        .where(isHand)
      yield* Seed.bind(chat, template)
      const access = yield* subject.hands.access(chat, Seed.noOwnHand).pipe(Effect.ignore, Effect.forkScoped)
      yield* Deferred.await(asked)
      const rows = database.db.select().from(Database.Schema.machine).where(isHand)
      // oxlint-disable-next-line ren/no-comments -- In small steps, so that no query waits longer than its limit on this clock.
      yield* TestClock.adjust(Duration.seconds(1)).pipe(
        Effect.andThen(rows),
        Effect.repeat({ until: (found) => Deferred.isDoneUnsafe(told) || found.at(0)?.phase !== "resuming" }),
      )
      yield* Fiber.join(access)
      expect((yield* rows).at(0)).toMatchObject({
        phase: "resuming",
        generation: 1,
        binding: { machineId: id },
      })
      expect(yield* Ref.get(subject.probe.destroyed)).toEqual([])
    }),
  )

  it.live("a responding executor with the wrong running version never becomes ready", () =>
    Effect.gen(function* () {
      const bucket = yield* TestBundles.bucket
      yield* bucket.publish(Bundle.kinds.map((kind) => ({ kind, version: "1".repeat(16), sha256: "b".repeat(64) })))
      const subject = yield* handsWith(bucket.config, {}, { runningVersion: "wrong" })
      const organizationId = yield* Seed.organization()
      const session = yield* subjectIn(organizationId)
      yield* Seed.bind(session, yield* Seed.machineTemplate(organizationId))
      const failure = yield* subject.hands.access(session, Seed.noOwnHand).pipe(Effect.flip)
      expect(failure).toMatchObject({ _tag: "Hands.Unavailable", reason: "failed" })
      const database = yield* Database.Service
      const machine = (yield* database.db
        .select({ failure: Database.Schema.machine.failure })
        .from(Database.Schema.machine)
        .where(eq(Database.Schema.machine.kind, "hand"))).at(0)
      expect(machine?.failure).toContain("different machine or release")
    }),
  )

  it.live("a remote hand without an in-place update channel is replaced on older code at its wake", () =>
    Effect.gen(function* () {
      const database = yield* Database.Service
      const bucket = yield* TestBundles.bucket
      const publish = (executor: string) =>
        bucket.publish([
          { kind: "starter", version: "a000000000000001", sha256: "0".repeat(64) },
          { kind: "claude", version: "c000000000000001", sha256: "0".repeat(64) },
          { kind: "dependencies", version: "d000000000000001", sha256: "0".repeat(64) },
          { kind: "brain", version: "b000000000000001", sha256: "0".repeat(64) },
          { kind: "executor", version: executor, sha256: "0".repeat(64) },
        ])
      yield* publish("e000000000000001")
      const subject = yield* handsWith({ BRAIN_KEYS: signingKeys, ...bucket.config })
      const organizationId = yield* Seed.organization()
      const session = yield* subjectIn(organizationId)
      yield* Seed.bind(session, yield* Seed.machineTemplate(organizationId))
      yield* subject.hands.access(session, Seed.noOwnHand)
      const links = Schema.decodeUnknownSync(Bundle.Downloads)((yield* Ref.get(subject.probe.downloads)).at(0))
      expect(links.map((link) => link.kind)).toEqual([...Bundle.needs.hand])
      yield* publish("e000000000000002")
      yield* database.db.update(Database.Schema.machine).set({ keep_alive_until: new Date(Date.now() - 1000) })
      yield* subject.hands.access(session, Seed.noOwnHand).pipe(Effect.ignore)
      expect(
        (yield* Ref.get(subject.probe.provisions).pipe(
          Effect.repeat({ until: (all) => all.length === 2, schedule: Schedule.spaced("20 millis") }),
          Effect.timeoutOption("3 seconds"),
        )).pipe(Option.map((all) => all.length)),
      ).toEqual(Option.some(2))
    }),
  )

  it.live("cleanup destroys a hand sandbox that no row knows at its generation, and keeps the others", () =>
    Effect.gen(function* () {
      const database = yield* Database.Service
      const subject = yield* handsWith()
      const organizationId = yield* Seed.organization()
      const template = yield* Seed.machineTemplate(organizationId, { sessionsPerEnvironment: 1 })
      const sessions = [yield* subjectIn(organizationId), yield* subjectIn(organizationId)]
      yield* Effect.forEach(sessions, (session) =>
        Seed.bind(session, template).pipe(Effect.andThen(subject.hands.access(session, Seed.noOwnHand))),
      )
      const made = yield* Ref.get(subject.probe.provisions)
      const lost = made.at(1)
      if (!lost) return yield* Effect.die(new Error("Two hands were not made"))
      yield* database.db
        .update(Database.Schema.machine)
        .set({ generation: 2, binding: null })
        .where(eq(Database.Schema.machine.id, lost))
      yield* subject.hands.cleanup
      expect(yield* Ref.get(subject.probe.destroyed)).toEqual([lost])
    }),
  )

  it.live("a turn renews a held place for 14 days and an expired place gives the room to another chat", () =>
    Effect.gen(function* () {
      const database = yield* Database.Service
      const subject = yield* handsWith()
      const organizationId = yield* Seed.organization()
      const template = yield* Seed.machineTemplate(organizationId, { sessionsPerEnvironment: 1 })
      const [first, second] = yield* Effect.all([subjectIn(organizationId), subjectIn(organizationId)])
      yield* Effect.forEach([first, second], (session) => Seed.bind(session, template))
      yield* subject.hands.access(first, Seed.noOwnHand)
      const holdUntil = (session: typeof first, until: Date) =>
        database.db
          .update(Database.Schema.session_hand)
          .set({ reserved_until: until })
          .where(eq(Database.Schema.session_hand.session_id, session.sessionId))
      yield* holdUntil(first, new Date(Date.now() + Duration.toMillis("1 hour")))
      yield* subject.hands.renew([first.sessionId])
      const renewed = (yield* bindingOf(first)).reservedUntil
      yield* holdUntil(first, new Date(Date.now() - 1000))
      yield* subject.hands.renew([first.sessionId])
      const expired = (yield* bindingOf(first)).reservedUntil
      yield* subject.hands.access(second, Seed.noOwnHand)
      yield* subject.hands.access(first, Seed.noOwnHand)
      const machines = yield* Ref.get(subject.probe.provisions)
      expect({
        isRenewed: (renewed?.getTime() ?? 0) > Date.now() + Duration.toMillis("13 days"),
        isExpiredKept: (expired?.getTime() ?? Date.now()) < Date.now(),
        second: (yield* bindingOf(second)).machineId,
        first: (yield* bindingOf(first)).machineId,
      }).toEqual({ isRenewed: true, isExpiredKept: true, second: machines[0] ?? null, first: machines[1] ?? null })
    }),
  )

  it.live(
    "a template that allows fewer chats per machine keeps the places held now, and gives no new place there",
    () =>
      Effect.gen(function* () {
        const database = yield* Database.Service
        const subject = yield* handsWith()
        const organizationId = yield* Seed.organization()
        const template = yield* Seed.machineTemplate(organizationId, { sessionsPerEnvironment: 2 })
        const sessions = yield* Effect.all([
          subjectIn(organizationId),
          subjectIn(organizationId),
          subjectIn(organizationId),
        ])
        yield* Effect.forEach(sessions, (session) => Seed.bind(session, template))
        yield* Effect.forEach(sessions.slice(0, 2), (session) => subject.hands.access(session, Seed.noOwnHand))
        yield* database.db
          .update(Database.Schema.machine_template)
          .set({ sessions_per_machine: 1 })
          .where(eq(Database.Schema.machine_template.id, template))
        yield* Effect.forEach(sessions, (session) => subject.hands.access(session, Seed.noOwnHand))
        const machines = yield* Ref.get(subject.probe.provisions)
        expect(
          yield* Effect.forEach(sessions, (session) => Effect.map(bindingOf(session), (found) => found.machineId)),
        ).toEqual([machines[0] ?? null, machines[0] ?? null, machines[1] ?? null])
      }),
  )

  it.live(
    "a changed template replaces the machine of its chats at the next wake, and every chat of the machine moves together",
    () =>
      Effect.gen(function* () {
        const subject = yield* handsWith()
        const organizationId = yield* Seed.organization()
        const template = yield* Seed.machineTemplate(organizationId)
        yield* builds(template, { image: "image-1", label: "one" })
        const sessions = yield* Effect.all([subjectIn(organizationId), subjectIn(organizationId)])
        const accessAll = Effect.forEach(sessions, (session) => subject.hands.access(session, Seed.noOwnHand))
        yield* Effect.forEach(sessions, (session) => Seed.bind(session, template))
        yield* accessAll
        yield* builds(template, { image: "image-2", label: "two" })
        const awake = yield* accessAll
        yield* sleeps
        const woke = yield* afterReplace(accessAll)
        expect([awake, woke].map((each) => each.map((access) => access.generation))).toEqual([
          [1, 1],
          [2, 2],
        ])
        const machines = yield* Ref.get(subject.probe.provisions)
        expect(new Set(machines).size).toBe(1)
        expect(yield* Ref.get(subject.probe.images)).toEqual(["image-1", "image-2"])
      }),
  )

  it.live(
    "a server from before this one finds each hand by the version of its template, also after the hand moved to it",
    () =>
      Effect.gen(function* () {
        const database = yield* Database.Service
        const hand = Database.Schema.session_hand
        const machine = Database.Schema.machine
        const bucket = yield* TestBundles.bucket
        yield* bucket.publish(Bundle.kinds.map((kind) => ({ kind, version: "1".repeat(16), sha256: "a".repeat(64) })))
        const subject = yield* handsWith(
          bucket.config,
          {
            systemImage: "base:new",
            stepsBetween: (_, to) => {
              if (to.label === "added") return Option.some([{ command: "true", user: "user" as const }])
              return to.label === "sorted" ? Option.some([]) : Option.none()
            },
          },
          { onUpdate: (_, running) => Effect.succeed(running) },
        )
        const organizationId = yield* Seed.organization()
        const template = yield* Seed.machineTemplate(organizationId)
        yield* builds(template, { image: "image-1", label: "one", system: "base:new" })
        const sessions = yield* Effect.all([subjectIn(organizationId), subjectIn(organizationId)])
        const versionOf = (image: string, label: string) => ({
          machineTemplateId: template,
          image,
          config: { label },
          system: "base:new",
        })
        yield* Effect.forEach(sessions, (session) => Seed.bind(session, template, versionOf("image-1", "one")))
        const accessAll = Effect.forEach(sessions, (session) => subject.hands.access(session, Seed.noOwnHand))
        yield* accessAll
        // oxlint-disable-next-line ren/no-comments -- The query of that server: a machine of the chat's own version.
        const found = database.db
          .select({ hand: hand.target, machine: machine.target })
          .from(hand)
          .innerJoin(machine, and(eq(machine.id, hand.machine_id), eq(machine.target, hand.target)))
        const both = (version: ReturnType<typeof versionOf>) => [
          { hand: version, machine: version },
          { hand: version, machine: version },
        ]
        expect(yield* found).toEqual(both(versionOf("image-1", "one")))
        for (const change of [
          { image: "image-2", label: "added" },
          { image: "image-2-sorted", label: "sorted" },
          { image: "image-3", label: "other" },
        ]) {
          yield* builds(template, { ...change, system: "base:new" })
          // oxlint-disable-next-line ren/no-comments -- A brain that starts or wakes gives a new version only to its chats without a machine.
          yield* Effect.forEach(sessions, (session) =>
            database.transaction((transaction) => subject.hands.updateVersions(transaction, session.brainId)),
          )
          expect(yield* found).toHaveLength(2)
          yield* sleeps
          yield* change.label === "other" ? afterReplace(accessAll) : accessAll
          expect(yield* found).toEqual(both(versionOf(change.image, change.label)))
        }
      }),
  )

  it.live("a changed config of a template without images replaces its machines at the next wake, one time", () =>
    Effect.gen(function* () {
      const database = yield* Database.Service
      const subject = yield* handsWith()
      const organizationId = yield* Seed.organization()
      const template = yield* Seed.machineTemplate(organizationId)
      const session = yield* subjectIn(organizationId)
      yield* Seed.bind(session, template)
      const wake = sleeps.pipe(
        Effect.andThen(subject.hands.access(session, Seed.noOwnHand)),
        Effect.map((access) => access.generation),
      )
      yield* wake
      // oxlint-disable-next-line ren/no-comments -- A hand from before `image_template`: only its target names the config it runs.
      yield* database.db
        .update(Database.Schema.machine)
        .set({ image_template: null })
        .where(eq(Database.Schema.machine.kind, "hand"))
      const before = [yield* wake, yield* wake]
      yield* database.db
        .update(Database.Schema.machine_template)
        .set({ config: { label: "other" } })
        .where(eq(Database.Schema.machine_template.id, template))
      expect([...before, yield* afterReplace(wake), yield* wake]).toEqual([1, 1, 2, 2])
    }),
  )

  it.live("the access to a machine names the platforms that the template declared when it built the machine", () =>
    Effect.gen(function* () {
      const database = yield* Database.Service
      const subject = yield* handsWith()
      const organizationId = yield* Seed.organization()
      const templateOf = Effect.fnUntraced(function* (platforms?: ReadonlyArray<"web" | "android">) {
        const template = yield* Seed.machineTemplate(organizationId, { ...(platforms && { platforms }) })
        const session = yield* subjectIn(organizationId)
        yield* Seed.bind(session, template)
        const access = Effect.map(subject.hands.access(session, Seed.noOwnHand), (found) => found.template)
        return { template, access }
      })
      expect(yield* (yield* templateOf()).access).toBeUndefined()
      const declared = yield* templateOf(["web", "android"])
      expect(yield* declared.access).toEqual({ name: "Sandbox", platforms: ["web", "android"] })
      yield* database.db
        .update(Database.Schema.machine_template)
        .set({ config: { label: "seeded", platforms: ["web"] } })
        .where(eq(Database.Schema.machine_template.id, declared.template))
      expect(yield* declared.access).toEqual({ name: "Sandbox", platforms: ["web", "android"] })
    }),
  )

  describe("Ren's standard machine", () => {
    const standard = { systemImage: "ren:1" }

    const chatsOn = Effect.fnUntraced(function* (
      organizationId: Auth.OrganizationID,
      spaceId: Space.ID,
      count: number,
    ) {
      const chats = yield* Effect.forEach(Array.from({ length: count }), () => Seed.subject(organizationId, spaceId))
      yield* Effect.forEach(chats, (chat) => Seed.bind(chat, null))
      return chats
    })

    it.live("the chats of a space share it without any template, and another space gets its own", () =>
      Effect.gen(function* () {
        const subject = yield* handsWith({}, standard)
        const organizationId = yield* Seed.organization()
        const chats = yield* chatsOn(organizationId, yield* Seed.team(organizationId), 9)
        const other = yield* chatsOn(organizationId, yield* Seed.space(organizationId), 1)
        expect(yield* Ref.get(subject.probe.provisions)).toEqual([])
        yield* Effect.forEach([...chats, ...other], (chat) => subject.hands.access(chat, Seed.noOwnHand), {
          concurrency: 4,
        })
        const machines = yield* Effect.forEach([...chats, ...other], (chat) =>
          Effect.map(bindingOf(chat), (found) => found.machineId),
        )
        // oxlint-disable-next-line ren/no-comments -- Eight chats share a machine, the ninth starts another one.
        expect(new Set(machines.slice(0, 9)).size).toBe(2)
        expect(machines.slice(0, 9)).not.toContain(machines[9])
        expect(yield* Ref.get(subject.probe.images)).toEqual([null, null, null])
        const database = yield* Database.Service
        expect(yield* database.db.select().from(Database.Schema.machine_template)).toEqual([])
      }),
    )

    it.live("a newer image of Ren is only for new machines: a sleeping one wakes with its files", () =>
      Effect.gen(function* () {
        const database = yield* Database.Service
        const subject = yield* handsWith({}, standard)
        const organizationId = yield* Seed.organization()
        const [chat] = yield* chatsOn(organizationId, yield* Seed.team(organizationId), 1)
        if (!chat) return yield* Effect.die(new Error("no chat"))
        yield* subject.hands.access(chat, Seed.noOwnHand)
        const hand = eq(Database.Schema.machine.kind, "hand")
        yield* database.db.update(Database.Schema.machine).set({ image: "ren:0" }).where(hand)
        yield* sleeps
        expect((yield* subject.hands.access(chat, Seed.noOwnHand)).generation).toBe(1)
        expect((yield* database.db.select().from(Database.Schema.machine).where(hand)).at(0)?.image).toBe("ren:0")
        yield* Ref.set(subject.probe.gone, new Set(yield* Ref.get(subject.probe.provisions)))
        yield* sleeps
        expect((yield* subject.hands.access(chat, Seed.noOwnHand)).generation).toBe(2)
        expect((yield* database.db.select().from(Database.Schema.machine).where(hand)).at(0)?.image).toBe("ren:1")
      }),
    )

    it.live("a chat keeps its machine and folder when the deployment names another provider first", () =>
      Effect.gen(function* () {
        const before = yield* handsWith({}, standard)
        const organizationId = yield* Seed.organization()
        const spaceId = yield* Seed.team(organizationId)
        const [chat] = yield* chatsOn(organizationId, spaceId, 1)
        if (!chat) return yield* Effect.die(new Error("no chat"))
        const first = yield* before.hands.access(chat, Seed.noOwnHand)
        const other = yield* TestProvider.make({ id: "other", systemImage: "other:1", root: "/other" })
        const after = yield* handsWith({}, standard, { after: { probe: before.probe, first: other.provider } })
        const [fresh] = yield* chatsOn(organizationId, spaceId, 1)
        if (!fresh) return yield* Effect.die(new Error("no chat"))
        const kept = yield* after.hands.access(chat, Seed.noOwnHand)
        expect([kept.url.href, kept.directory]).toEqual([first.url.href, first.directory])
        expect((yield* after.hands.find([chat.sessionId], Option.none())).get(chat.sessionId)?.folder).toBe(
          first.directory,
        )
        expect((yield* after.hands.find([fresh.sessionId], Option.none())).get(fresh.sessionId)?.folder).toStartWith(
          "/other/",
        )
      }),
    )

    it.live("a chat whose place is gone gets the folder of the machine that it moves to, at the first request", () =>
      Effect.gen(function* () {
        const database = yield* Database.Service
        const before = yield* handsWith({}, standard)
        const organizationId = yield* Seed.organization()
        const spaceId = yield* Seed.team(organizationId)
        const [chat] = yield* chatsOn(organizationId, spaceId, 1)
        if (!chat) return yield* Effect.die(new Error("no chat"))
        yield* before.hands.access(chat, Seed.noOwnHand)
        yield* database.db.update(Database.Schema.session_hand).set({ reserved_until: new Date(0) })
        const others = yield* chatsOn(organizationId, spaceId, MachineTemplate.defaultSessionsPerMachine)
        yield* Effect.forEach(others, (each) => before.hands.access(each, Seed.noOwnHand), { discard: true })
        const other = yield* TestProvider.make({ id: "other", systemImage: "other:1", root: "/other" })
        const after = yield* handsWith({}, standard, {
          after: { probe: before.probe, first: other.provider },
          http: Layer.succeed(HttpClient.HttpClient, other.executor),
        })
        const moved = yield* after.hands.access(chat, Seed.noOwnHand)
        expect(moved.directory).toBe(`/other/${chat.sessionId}`)
        expect(moved.sharedDirectory).toBe("/other/.ren")
        expect((yield* after.hands.access(chat, Seed.noOwnHand)).directory).toBe(moved.directory)
      }),
    )

    it.live("the cleanup deletes one that no chat holds, and never a device, which is a hand of no space", () =>
      Effect.gen(function* () {
        const database = yield* Database.Service
        const subject = yield* handsWith({}, standard)
        const organizationId = yield* Seed.organization()
        const chats = [
          ...(yield* chatsOn(organizationId, yield* Seed.team(organizationId), 1)),
          ...(yield* chatsOn(organizationId, yield* Seed.space(organizationId), 1)),
        ]
        yield* Effect.forEach(chats, (chat) => subject.hands.access(chat, Seed.noOwnHand))
        const device = Machine.ID.create()
        yield* database.db
          .insert(Database.Schema.machine)
          .values({ id: device, kind: "hand", provider: "device", organization_id: organizationId, phase: "offline" })
        const left = chats.at(0)
        if (!left) return yield* Effect.die(new Error("no chat"))
        yield* database.db
          .update(Database.Schema.session_hand)
          .set({ reserved_until: new Date(0) })
          .where(eq(Database.Schema.session_hand.session_id, left.sessionId))
        yield* sleeps
        yield* subject.hands.cleanup
        const [gone, held] = yield* Ref.get(subject.probe.provisions)
        expect(yield* Ref.get(subject.probe.destroyed)).toEqual(gone ? [gone] : [])
        const rows = yield* database.db
          .select({ id: Database.Schema.machine.id })
          .from(Database.Schema.machine)
          .where(eq(Database.Schema.machine.kind, "hand"))
        expect(rows.map((row) => row.id).toSorted()).toEqual([device, held ?? device].toSorted())
      }),
    )

    it.live("without one, a chat gets a message that says what to do", () =>
      Effect.gen(function* () {
        const organizationId = yield* Seed.organization()
        const [chat] = yield* chatsOn(organizationId, yield* Seed.team(organizationId), 1)
        if (!chat) return yield* Effect.die(new Error("no chat"))
        const without = yield* handsWith()
        const failure = yield* without.hands.access(chat, Seed.noOwnHand).pipe(Effect.flip)
        expect(failure).toMatchObject({
          _tag: "Hands.NotFound",
          reason: "noHand",
          message:
            "This Ren has no standard machine, so the chats have no file and shell tools. Pick a machine of a template.",
        })
      }),
    )
  })

  describe("an update in place", () => {
    const parts = (version: string) =>
      Bundle.kinds.map((kind) => ({ kind, version: version.repeat(16), sha256: "a".repeat(64) }))
    const versionOf = (input: HandApi.UpdateInput) =>
      Bundle.executorVersion(Bundle.treeOf(input.parts, "executor"), Bundle.versionsOf(input.parts).starter)
    const added = [{ command: "apt-get install -y ffmpeg", user: "root" as const }]

    it.live(
      "a hand of a template and a standard one take new code at their wake, the first also the added steps of its template, and both keep their machine",
      () =>
        Effect.gen(function* () {
          const bucket = yield* TestBundles.bucket
          yield* bucket.publish(parts("1"))
          const updates: Array<readonly [string, number, string | undefined]> = []
          const subject = yield* handsWith(
            bucket.config,
            { systemImage: "base:new", stepsBetween: () => Option.some(added) },
            {
              onUpdate: (input) =>
                Effect.sync(() => {
                  updates.push([versionOf(input), input.steps.length, input.image])
                  return versionOf(input)
                }),
            },
          )
          const organizationId = yield* Seed.organization()
          const template = yield* Seed.machineTemplate(organizationId)
          yield* builds(template, { image: "image-1", label: "one", system: "base:new" })
          const session = yield* subjectIn(organizationId)
          yield* Seed.bind(session, template)
          const wake = sleeps.pipe(
            Effect.andThen(subject.hands.access(session, Seed.noOwnHand)),
            Effect.map((access) => access.generation),
          )
          const plain = yield* subjectIn(organizationId)
          yield* Seed.bind(plain, null)
          yield* wake
          yield* subject.hands.access(plain, Seed.noOwnHand)
          yield* bucket.publish(parts("2"))
          yield* wake
          expect((yield* subject.hands.access(plain, Seed.noOwnHand)).generation).toBe(1)
          yield* builds(template, { image: "image-2", label: "two", system: "base:new" })
          yield* wake
          yield* builds(template, { image: "image-3", label: "three", system: "base:new" })
          yield* wake
          expect(yield* wake).toBe(1)
          const second = Bundle.executorVersion(Bundle.treeOf(parts("2"), "executor"), "2".repeat(16))
          expect(updates).toEqual([
            [second, 0, "image-1"],
            [second, 0, "base:new"],
            [second, 1, "image-1"],
            [second, 1, "image-2"],
          ])
          expect(yield* Ref.get(subject.probe.destroyed)).toEqual([])
        }),
    )

    it.live(
      "a hand whose executor cannot run steps yet keeps its machine and its config until it has a newer one",
      () =>
        Effect.gen(function* () {
          const database = yield* Database.Service
          const bucket = yield* TestBundles.bucket
          yield* bucket.publish(parts("1"))
          const subject = yield* handsWith(bucket.config, {
            systemImage: "base:new",
            canBootstrap: true,
            stepsBetween: () => Option.some(added),
          })
          const organizationId = yield* Seed.organization()
          const template = yield* Seed.machineTemplate(organizationId)
          yield* builds(template, { image: "image-1", label: "one", system: "base:new" })
          const session = yield* subjectIn(organizationId)
          yield* Seed.bind(session, template)
          yield* subject.hands.access(session, Seed.noOwnHand)
          yield* builds(template, { image: "image-2", label: "two", system: "base:new" })
          yield* sleeps
          expect((yield* subject.hands.access(session, Seed.noOwnHand)).generation).toBe(1)
          expect(yield* Ref.get(subject.probe.destroyed)).toEqual([])
          const machine = Database.Schema.machine
          const row = (yield* database.db.select().from(machine).where(eq(machine.kind, "hand"))).at(0)
          expect(row).toMatchObject({ image: "image-1", image_template: { config: { label: "one" } } })
        }),
    )

    it.live(
      "a hand that cannot update keeps its old code and its files, and tries again at a wake after the wait",
      () =>
        Effect.gen(function* () {
          const bucket = yield* TestBundles.bucket
          yield* bucket.publish(parts("1"))
          const health = { isBroken: true, tries: 0 }
          const subject = yield* handsWith(
            bucket.config,
            {},
            {
              onUpdate: (input) =>
                Effect.suspend(() => {
                  health.tries++
                  return health.isBroken
                    ? Effect.fail(new HandApi.UpdateFailedError({ message: "no space left" }))
                    : Effect.succeed(versionOf(input))
                }),
            },
          )
          const database = yield* Database.Service
          const organizationId = yield* Seed.organization()
          const session = yield* subjectIn(organizationId)
          yield* Seed.bind(session, yield* Seed.machineTemplate(organizationId))
          yield* subject.hands.access(session, Seed.noOwnHand)
          yield* bucket.publish(parts("2"))
          const running = sleeps.pipe(
            Effect.andThen(subject.hands.access(session, Seed.noOwnHand)),
            Effect.andThen(
              database.db.select().from(Database.Schema.machine).where(eq(Database.Schema.machine.kind, "hand")),
            ),
            Effect.map((rows) => [rows.at(0)?.generation, rows.at(0)?.bundles?.executor, health.tries]),
          )
          expect(yield* running).toEqual([1, "1".repeat(16), 3])
          health.isBroken = false
          expect(yield* running).toEqual([1, "1".repeat(16), 3])
          yield* database.db
            .update(Database.Schema.machine)
            .set({ retry_at: new Date(0) })
            .where(eq(Database.Schema.machine.kind, "hand"))
          expect(yield* running).toEqual([1, "2".repeat(16), 4])
          expect(yield* Ref.get(subject.probe.destroyed)).toEqual([])
        }),
    )
  })

  it.live(
    "the daily cleanup destroys a machine that no chat holds and that runs no work, and keeps a held one and an awake one",
    () =>
      Effect.gen(function* () {
        const database = yield* Database.Service
        const subject = yield* handsWith({}, {}, { hasEgress: true })
        const organizationId = yield* Seed.organization()
        const template = yield* Seed.machineTemplate(organizationId, { sessionsPerEnvironment: 1 })
        const sessions = yield* Effect.all([
          subjectIn(organizationId),
          subjectIn(organizationId),
          subjectIn(organizationId),
        ])
        yield* Effect.forEach(sessions, (session) =>
          Seed.bind(session, template).pipe(Effect.andThen(subject.hands.access(session, Seed.noOwnHand))),
        )
        const machines = yield* Ref.get(subject.probe.provisions)
        const past = new Date(Date.now() - 1000)
        yield* database.db
          .update(Database.Schema.session_hand)
          .set({ reserved_until: past })
          .where(inArray(Database.Schema.session_hand.session_id, [sessions[0].sessionId, sessions[2].sessionId]))
        yield* database.db
          .update(Database.Schema.machine)
          .set({ keep_alive_until: null })
          .where(inArray(Database.Schema.machine.id, machines.slice(0, 2)))
        yield* subject.hands.cleanup
        expect({
          destroyed: yield* Ref.get(subject.probe.destroyed),
          kept: (yield* handsOf(template)).map((row) => row.machineId).toSorted(),
          unbound: (yield* bindingOf(sessions[0])).machineId,
        }).toEqual({ destroyed: machines.slice(0, 1), kept: machines.slice(1).toSorted(), unbound: null })
      }),
  )

  it.live(
    "a shutdown destroys every hand machine of its space, also a held and awake one; the chats keep their bindings and get new machines",
    () =>
      Effect.gen(function* () {
        const subject = yield* handsWith()
        const organizationId = yield* Seed.organization()
        const template = yield* Seed.machineTemplate(organizationId, { sessionsPerEnvironment: 1 })
        const spaceId = yield* Seed.team(organizationId)
        const other = yield* Seed.space(organizationId)
        const sessions = yield* Effect.all([
          Seed.subject(organizationId, spaceId),
          Seed.subject(organizationId, spaceId),
          Seed.subject(organizationId, other),
        ])
        yield* Effect.forEach(sessions, (session) =>
          Seed.bind(session, template).pipe(Effect.andThen(subject.hands.access(session, Seed.noOwnHand))),
        )
        const machines = yield* Ref.get(subject.probe.provisions)
        const problems = yield* subject.hands.shutdown(spaceId)
        yield* subject.hands.access(sessions[0], Seed.noOwnHand)
        expect({
          problems,
          destroyed: (yield* Ref.get(subject.probe.destroyed)).toSorted(),
          made: (yield* Ref.get(subject.probe.provisions)).length,
        }).toEqual({ problems: [], destroyed: machines.slice(0, 2).toSorted(), made: 4 })
      }),
  )

  it.live("a chat that takes a place on a machine while the cleanup waits for its template keeps the machine", () =>
    Effect.gen(function* () {
      const database = yield* Database.Service
      const sql = yield* SqlClient.SqlClient
      const subject = yield* handsWith()
      const organizationId = yield* Seed.organization()
      const template = yield* Seed.machineTemplate(organizationId)
      const session = yield* subjectIn(organizationId)
      yield* Seed.bind(session, template)
      yield* subject.hands.access(session, Seed.noOwnHand)
      yield* database.db
        .update(Database.Schema.session_hand)
        .set({ reserved_until: new Date(Date.now() - 1000) })
        .where(eq(Database.Schema.session_hand.session_id, session.sessionId))
      yield* database.db.update(Database.Schema.machine).set({ keep_alive_until: null })
      const locked = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      const taking = yield* sql
        .withTransaction(
          sql`select id from machine_template where id = ${template} for update`.pipe(
            Effect.andThen(Deferred.succeed(locked, undefined)),
            Effect.andThen(Deferred.await(release)),
            Effect.andThen(
              sql`update session_hand set reserved_until = now() + interval '3 days' where session_id = ${session.sessionId}`,
            ),
          ),
        )
        .pipe(Effect.forkChild)
      yield* Deferred.await(locked)
      const cleaning = yield* subject.hands.cleanup.pipe(Effect.forkChild)
      yield* sql<{ readonly waiting: number }>`
        select count(*)::int as waiting from pg_stat_activity
        where datname = current_database() and wait_event_type = 'Lock'
      `.pipe(Effect.repeat({ until: (rows) => (rows.at(0)?.waiting ?? 0) >= 1, schedule: Schedule.spaced("5 millis") }))
      yield* Deferred.succeed(release, undefined)
      yield* Fiber.join(taking)
      yield* Fiber.join(cleaning)
      expect([yield* Ref.get(subject.probe.destroyed), (yield* handsOf(template)).length]).toEqual([[], 1])
    }),
  )

  it.live("sessions that ask at once share hands, never more than sessionsPerEnvironment on one", () =>
    Effect.gen(function* () {
      const subject = yield* handsWith()
      const organizationId = yield* Seed.organization()
      const environmentTemplateId = yield* Seed.machineTemplate(organizationId, { sessionsPerEnvironment: 2 })
      const spaceId = yield* Seed.team(organizationId)
      const sessions = yield* Effect.all(Array.from({ length: 5 }, () => Seed.subject(organizationId, spaceId)))
      yield* Effect.forEach(sessions, (session) => Seed.bind(session, environmentTemplateId), {
        discard: true,
      })
      yield* Effect.forEach(sessions, (session) => subject.hands.access(session, Seed.noOwnHand), {
        concurrency: "unbounded",
      })
      const made = yield* handsOf(environmentTemplateId)
      expect(made.map((hand) => hand.sessions).toSorted((left, right) => left - right)).toEqual([1, 2, 2])
      expect((yield* Ref.get(subject.probe.provisions)).length).toBe(3)
    }),
  )

  it.live("one template that two spaces use never puts their sessions in one hand (private-spaces test 10)", () =>
    Effect.gen(function* () {
      const subject = yield* handsWith()
      const organizationId = yield* Seed.organization()
      const environmentTemplateId = yield* Seed.machineTemplate(organizationId, { sessionsPerEnvironment: 4 })
      const shared = yield* subjectIn(organizationId)
      const otherSpace = yield* Seed.space(organizationId)
      const other = yield* Seed.subject(organizationId, otherSpace)
      yield* Effect.forEach([shared, other], (session) => Seed.bind(session, environmentTemplateId), {
        discard: true,
      })
      yield* Effect.forEach([shared, other], (session) => subject.hands.access(session, Seed.noOwnHand), {
        discard: true,
      })
      expect((yield* handsOf(environmentTemplateId)).map((hand) => hand.sessions)).toEqual([1, 1])
    }),
  )

  it.live(
    "a machine that was made for a deleted row is destroyed, and never written into the row of another space with its ID",
    () =>
      Effect.gen(function* () {
        const database = yield* Database.Service
        const entered = yield* Deferred.make<void>()
        const made = yield* Deferred.make<void>()
        const subject = yield* handsWith(
          {},
          { creating: Deferred.succeed(entered, undefined).pipe(Effect.andThen(Deferred.await(made))) },
        )
        const first = yield* Seed.owner()
        const sessionId = yield* Seed.session(first)
        const chat = { ...first, sessionId, brainId: Brain.ofSession(sessionId), generation: 1 }
        yield* Seed.bind(chat, yield* Seed.machineTemplate(first.organizationId))
        const starting = yield* subject.hands
          .access(chat, Seed.noOwnHand)
          .pipe(Effect.exit, Effect.forkChild({ startImmediately: true }))
        yield* Deferred.await(entered)
        const machine = Database.Schema.machine
        const machineId = (yield* handIds).at(0)
        if (!machineId) return yield* Effect.die(new Error("No machine was asked for"))
        const chosen = Database.Schema.session_hand
        yield* database.db.delete(chosen).where(eq(chosen.session_id, sessionId))
        yield* subject.hands.cleanup
        const second = yield* Seed.owner()
        yield* database.db
          .update(Database.Schema.space)
          .set({ brain_scope: "session" })
          .where(eq(Database.Schema.space.id, second.spaceId))
        const brainId = yield* BrainRegistry.Service.use((registry) =>
          database.transaction((transaction) =>
            registry.assign(transaction, {
              ...second,
              sessionId: Session.ID.make(`ses_${Identifier.suffix(machineId)}`),
            }),
          ),
        ).pipe(Effect.provide(BrainRegistry.layer.pipe(Layer.provide(BrainProviders.none))))
        expect(Machine.ofBrain(brainId)).toBe(machineId)
        yield* Deferred.succeed(made, undefined)
        yield* Fiber.join(starting)
        const row = yield* database.db.select().from(machine).where(eq(machine.id, machineId))
        expect(row).toMatchObject([
          { kind: "brain", space_id: second.spaceId, phase: "creating", binding: null, url: null, run_epoch: 0 },
        ])
        expect(yield* Ref.get(subject.probe.destroyed)).toEqual([machineId])
      }),
  )

  it.effect(
    "an access waits 5 s for a hand that is starting, then answers Starting; once the machine is made the next access gives it",
    () =>
      Effect.gen(function* () {
        const entered = yield* Deferred.make<void>()
        const made = yield* Deferred.make<void>()
        const subject = yield* handsWith(
          {},
          { creating: Deferred.succeed(entered, undefined).pipe(Effect.andThen(Deferred.await(made))) },
        )
        const organizationId = yield* Seed.organization()
        const session = yield* subjectIn(organizationId)
        yield* Seed.bind(session, yield* Seed.machineTemplate(organizationId))
        const first = yield* subject.hands.access(session, Seed.noOwnHand).pipe(Effect.flip, Effect.forkScoped)
        yield* Deferred.await(entered)
        yield* TestClock.adjust(Hands.startingAfter)
        const database = yield* Database.Service
        const starting = (yield* database.db
          .select()
          .from(Database.Schema.machine)
          .where(eq(Database.Schema.machine.kind, "hand"))).at(0)
        expect(starting).toBeDefined()
        expect(yield* Fiber.join(first)).toMatchObject({
          _tag: "Hands.Starting",
          since: DateTime.makeUnsafe(starting?.phase_since ?? 0),
        })
        yield* Deferred.succeed(made, undefined)
        expect((yield* subject.hands.access(session, Seed.noOwnHand)).generation).toBe(1)
      }),
  )

  it.live(
    "a hand that the brain cannot reach and whose machine is gone is replaced once; the sessions on it get the next generation",
    () =>
      Effect.gen(function* () {
        const subject = yield* handsWith()
        const organizationId = yield* Seed.organization()
        const environmentTemplateId = yield* Seed.machineTemplate(organizationId)
        const sessions = yield* Effect.all([subjectIn(organizationId), subjectIn(organizationId)])
        yield* Effect.forEach(sessions, (session) => Seed.bind(session, environmentTemplateId), {
          discard: true,
        })
        yield* Effect.forEach(sessions, (session) => subject.hands.access(session, Seed.noOwnHand))
        const lost = (yield* Ref.get(subject.probe.provisions))[0]
        if (!lost) return yield* Effect.die(new Error("no environment was made"))
        yield* Ref.set(subject.probe.gone, new Set([lost]))
        const kept = yield* subject.hands.access(sessions[1], Seed.noOwnHand)
        const replaced = yield* subject.hands.access(sessions[0], Seed.noOwnHand, { unreachable: true })
        const again = yield* subject.hands.access(sessions[1], Seed.noOwnHand)
        expect([kept.generation, replaced.generation, again.generation]).toEqual([1, 2, 2])
        expect(yield* Ref.get(subject.probe.provisions)).toEqual([lost, lost])
        expect((yield* handsOf(environmentTemplateId)).length).toBe(1)
      }),
  )

  it.effect("a device waiting for capacity reports that reason and recovers after the provider's wait", () =>
    Effect.gen(function* () {
      const entered = yield* Deferred.make<void>()
      const full = yield* Ref.make(true)
      const subject = yield* handsWith(
        {},
        {
          creating: Effect.gen(function* () {
            if (!(yield* Ref.getAndSet(full, false))) return
            yield* Deferred.succeed(entered, undefined)
            return yield* new MachineProvider.Capacity({ message: "busy", retryAfter: Duration.seconds(30) })
          }),
        },
      )
      const organizationId = yield* Seed.organization()
      const session = yield* subjectIn(organizationId)
      yield* Seed.bind(session, yield* Seed.machineTemplate(organizationId))
      const pending = yield* Effect.forkScoped(Effect.flip(subject.hands.access(session, Seed.noOwnHand)))
      yield* Deferred.await(entered)
      const database = yield* Database.Service
      yield* database.db
        .select()
        .from(Database.Schema.machine)
        .where(eq(Database.Schema.machine.phase, "capacity"))
        .pipe(Effect.repeat({ until: (rows) => rows.length > 0 }))
      yield* TestClock.adjust(Hands.startingAfter)
      expect(yield* Fiber.join(pending)).toMatchObject({
        _tag: "Hands.Unavailable",
        reason: "capacity",
        // oxlint-disable-next-line ren/no-comments -- An event counts from 1 ms after its phase began, and this clock stands still.
        retryAt: DateTime.makeUnsafe(30_001),
      })
      yield* TestClock.adjust(Duration.seconds(30))
      expect((yield* subject.hands.access(session, Seed.noOwnHand)).generation).toBe(1)
    }),
  )

  it.live(
    "a provider that fails 3 times gives Unavailable to a caller that asks again while it is Starting, and the timed retry starts it again",
    () =>
      Effect.gen(function* () {
        const database = yield* Database.Service
        const subject = yield* handsWith()
        const organizationId = yield* Seed.organization()
        const session = yield* subjectIn(organizationId)
        yield* Seed.bind(session, yield* Seed.machineTemplate(organizationId))
        yield* Ref.set(subject.probe.failing, true)
        const failed = yield* subject.hands
          .access(session, Seed.noOwnHand)
          .pipe(Effect.flip, Effect.repeat({ while: (error) => error._tag === "Hands.Starting" }))
        expect([failed._tag, failed.message]).toEqual([
          "Hands.Unavailable",
          "The device failed to start after 3 attempts.",
        ])
        const row = (yield* database.db
          .select()
          .from(Database.Schema.machine)
          .where(eq(Database.Schema.machine.phase, "failed"))).at(0)
        expect(row?.retry_at).toBeInstanceOf(Date)
        expect(failed).toMatchObject({ reason: "failed", retryAt: DateTime.makeUnsafe(row?.retry_at ?? 0) })
        yield* Ref.set(subject.probe.failing, false)
        yield* database.db
          .update(Database.Schema.machine)
          .set({ retry_at: new Date(Date.now() - 1000) })
          .where(eq(Database.Schema.machine.phase, "failed"))
        expect((yield* subject.hands.access(session, Seed.noOwnHand)).generation).toBe(4)
      }),
  )

  it.live(
    "an archived machine template gives no access, and neither it nor a provider this deployment lacks gives a folder",
    () =>
      Effect.gen(function* () {
        const database = yield* Database.Service
        const subject = yield* handsWith()
        const organizationId = yield* Seed.organization()
        const environmentTemplateId = yield* Seed.machineTemplate(organizationId)
        const session = yield* subjectIn(organizationId)
        yield* Seed.bind(session, environmentTemplateId)
        yield* database.db
          .update(Database.Schema.machine_template)
          .set({ archived_at: new Date() })
          .where(eq(Database.Schema.machine_template.id, environmentTemplateId))
        expect(yield* subject.hands.access(session, Seed.noOwnHand).pipe(Effect.flip)).toMatchObject({
          _tag: "Hands.NotFound",
          reason: "typeRemoved",
        })
        const elsewhere = yield* subjectIn(organizationId)
        yield* Seed.bind(elsewhere, yield* Seed.machineTemplate(organizationId, { provider: "e2b" }))
        const found = yield* subject.hands.find([session.sessionId, elsewhere.sessionId], Option.none())
        expect([...found.values()].map((hand) => [hand.folder, hand.status])).toEqual([
          [null, "removed"],
          [null, "removed"],
        ])
      }),
  )
})

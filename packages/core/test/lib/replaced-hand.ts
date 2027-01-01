export * as ReplacedHand from "./replaced-hand.js"

import { ListObjectsV2Command } from "@aws-sdk/client-s3"
import { Database } from "@ren/db/database"
import { Executor } from "@ren/executor/executor"
import { TestHand } from "@ren/executor/testing"
import { SessionFilesApi } from "@ren/hand-api/session-files-api"
import { Hand } from "@ren/schema/hand"
import { Identifier } from "@ren/schema/identifier"
import { Machine } from "@ren/schema/machine"
import type { Session } from "@ren/schema/session"
import { and, asc, desc, eq, inArray, isNotNull } from "drizzle-orm"
import { ConfigProvider, Duration, Effect, Exit, Layer, Ref, Schedule, Schema, Scope, Struct } from "effect"
import { FetchHttpClient } from "effect/http"
import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Access } from "../../src/access.js"
import { BrainClient } from "../../src/brain-client.js"
import { BrainHost } from "../../src/brain-host.js"
import { Bundles } from "../../src/bundles.js"
import { CredentialEnv } from "../../src/credential-env.js"
import { Credentials } from "../../src/credentials.js"
import { DurableRunner } from "../../src/durable-runner.js"
import { Hands } from "../../src/hands.js"
import { MachineEgress } from "../../src/machine-egress.js"
import { MachineNetwork } from "../../src/machine-network.js"
import { Cloudflare } from "../../src/machine-provider/cloudflare.js"
import { MachineProvider } from "../../src/machine-provider.js"
import { MachineTemplates } from "../../src/machine-templates.js"
import { Machines } from "../../src/machines.js"
import { ObjectStorage } from "../../src/object-storage.js"
import { SessionHands } from "../../src/session-hands.js"
import { SessionMoves } from "../../src/session-moves.js"
import { Signer } from "../../src/signer.js"
import { SpaceCompute } from "../../src/space-compute.js"
import { WorkMoves } from "../../src/work-moves.js"
import { TestDrives } from "./drives.js"
import { Host } from "./host.js"
import { Seed } from "./seed.js"

export type Call = "inspect" | "pack" | "prepare" | "unpack"

const isCall = Schema.is(Schema.Literals(["inspect", "pack", "prepare", "unpack"]))

const patience = "20 seconds"

const Binding = Schema.Struct({ machineId: Machine.ID, generation: Schema.Int })

interface Seen {
  readonly call: Call
  readonly sessionId: string
  readonly generation: number
}

// oxlint-disable-next-line ren/no-comments -- Chats with files on one hand, whose machine Ren replaces. Each generation is a real executor with a folder of its own, and all that Ren sends to it goes through a door where a test can stop a call.
export const make = Effect.fnUntraced(function* (options: {
  readonly chats: number
  readonly limits?: WorkMoves.Limits
  // oxlint-disable-next-line ren/no-comments -- The executor of this generation answers these calls with a defect, as one that does not know them. `isOld`: it also does not say that it can.
  // oxlint-disable-next-line ren/no-comments -- The new machine cannot download a repository this many times.
  readonly gitFails?: number
  // oxlint-disable-next-line ren/no-comments -- The storage does not answer the old machine this many times.
  readonly storageFails?: number
  // oxlint-disable-next-line ren/no-comments -- The provider knows the first machine by its id from before the machine table.
  readonly hasOldLabel?: boolean
  readonly breaks?: { readonly generation: number; readonly calls: ReadonlyArray<Call>; readonly isOld: boolean }
}) {
  const database = yield* Database.Service
  const scope = yield* Effect.scope
  const root = yield* Effect.acquireRelease(
    Effect.promise(async () => realpath(await mkdtemp(join(tmpdir(), "ren-replaced-")))),
    (path) => Effect.promise(() => rm(path, { recursive: true, force: true })),
  )
  const seen: Array<Seen> = []
  const prepared: Array<string> = []
  const doors = new Map<string, (pass: () => Promise<Response>) => Promise<Response>>()
  const urls = new Map<number, string>()
  const gone = new Set<number>()
  const silent = new Set<number>()
  const away = new Set<number>()
  const refusals: Array<number> = []
  // oxlint-disable-next-line ren/no-comments -- These fall asleep after their first wake. As at E2B, the provider then says to a keep-alive that they do not exist.
  const drowsy = new Set<number>()
  const wakes: Array<number> = []
  const destroyed: Array<{ readonly generation: number; readonly unpacked: number }> = []
  const chatsOf = (generation: number) => join(root, `machine-${generation}`)
  const door = (target: string, generation: number) =>
    Effect.acquireRelease(
      Effect.sync(() =>
        Bun.serve({
          port: 0,
          hostname: "127.0.0.1",
          idleTimeout: 0,
          fetch: async (request) => {
            if (silent.has(generation)) return new Response(null, { status: 502 })
            const url = new URL(request.url)
            const body = await request.text()
            const pass = () =>
              fetch(`${target}${url.pathname}${url.search}`, {
                method: request.method,
                headers: request.headers,
                ...(body && { body }),
              })
            const call = /"sessionFiles\.(\w+)"/u.exec(body)?.[1]
            if (!isCall(call)) return pass()
            if (call === "prepare") prepared.push(body)
            seen.push({ call, sessionId: /ses_\w+/u.exec(body)?.[0] ?? "", generation })
            const meets = doors.get(`${call}:${seen.filter((each) => each.call === call).length}`)
            return meets ? meets(pass) : pass()
          },
        }),
      ),
      (server) => Effect.promise(() => server.stop(true)),
    ).pipe(Effect.map((server) => server.url.origin))
  const executorOf = (generation: number, workspace: string) => {
    const breaks = options.breaks?.generation === generation ? options.breaks : undefined
    if (options.gitFails && generation > 1)
      return Layer.effect(
        Executor.Service,
        Effect.map(Executor.Service, (executor) =>
          Executor.Service.of({
            ...executor,
            sessionFiles: {
              ...executor.sessionFiles,
              prepare: (input) =>
                prepared.length <= (options.gitFails ?? 0)
                  ? Effect.fail(
                      new SessionFilesApi.RepositoryFailedError({
                        path: ".",
                        url: "https://git.test/app.git",
                        message: "Could not resolve host",
                      }),
                    )
                  : executor.sessionFiles.prepare(input),
            },
          }),
        ),
      ).pipe(Layer.provide(TestHand.rooted(workspace)))
    const storageFails = options.storageFails
    if (storageFails && generation === 1)
      return Layer.effect(
        Executor.Service,
        Effect.map(Executor.Service, (executor) =>
          Executor.Service.of({
            ...executor,
            sessionFiles: {
              ...executor.sessionFiles,
              pack: (input) =>
                seen.filter((each) => each.call === "pack").length <= storageFails
                  ? Effect.fail(
                      new SessionFilesApi.PackFailedError({
                        reason: "failed",
                        message: "Ren’s storage answered 503",
                        isStorageAway: true,
                      }),
                    )
                  : executor.sessionFiles.pack(input),
            },
          }),
        ),
      ).pipe(Layer.provide(TestHand.rooted(workspace)))
    if (!breaks) return TestHand.rooted(workspace)
    const broken = Object.fromEntries(
      breaks.calls.map((call) => [call, () => Effect.die(new Error(`Unknown request tag: sessionFiles.${call}`))]),
    )
    return Layer.effect(
      Executor.Service,
      Effect.map(Executor.Service, (executor) =>
        Executor.Service.of({
          ...executor,
          hello: breaks.isOld ? Struct.assign(executor.hello, { abilities: ["shell", "files"] }) : executor.hello,
          sessionFiles: { ...executor.sessionFiles, ...broken },
        }),
      ),
    ).pipe(Layer.provide(TestHand.rooted(workspace)))
  }
  const urlOf = Effect.fnUntraced(function* (binding: typeof Binding.Type) {
    if (gone.has(binding.generation)) return yield* new MachineProvider.Gone({ message: "the machine is gone" })
    const known = urls.get(binding.generation)
    if (known) return { url: known }
    const workspace = chatsOf(binding.generation)
    yield* Effect.promise(() => mkdir(workspace, { recursive: true }))
    const context = yield* Layer.build(
      Layer.fresh(TestHand.layer({ ...binding, workspace, executor: executorOf(binding.generation, workspace) })),
    ).pipe(Scope.provide(scope), Effect.orDie)
    const url = yield* door(yield* TestHand.url.pipe(Effect.provide(context)), binding.generation).pipe(
      Scope.provide(scope),
    )
    urls.set(binding.generation, url)
    return { url }
  })
  const made = new Set<number>()
  const wanted = { machineId: undefined as Machine.ID | undefined }
  const provider = MachineProvider.make({
    id: MachineProvider.ID.make("test"),
    title: "Test",
    usage: [{ _tag: "Unmetered", part: "Test", reason: "It runs in the test" }],
    description: "Executors in this process.",
    egress: [],
    canMount: false,
    hand: { root: "/chats", hosts: [] },
    config: Schema.Struct({ label: Schema.String }),
    binding: Binding,
    life: {
      _tag: "Managed",
      create: (input) => {
        const binding = { machineId: Machine.ID.make(input.labels.id), generation: input.labels.generation }
        made.add(binding.generation)
        wanted.machineId = binding.machineId
        return urlOf(binding).pipe(
          Effect.map((found) => ({ ...found, binding })),
          Effect.mapError((error) => new MachineProvider.Failed({ message: error.message })),
        )
      },
      resume: (binding) =>
        away.has(binding.generation) && refusals.push(binding.generation)
          ? Effect.fail(new MachineProvider.Failed({ message: "the provider answers 503" }))
          : urlOf(binding).pipe(Effect.tap(() => Effect.sync(() => wakes.push(binding.generation)))),
      destroy: (binding) =>
        Effect.sync(() => {
          made.delete(binding.generation)
          destroyed.push({
            generation: binding.generation,
            unpacked: seen.filter((each) => each.call === "unpack").length,
          })
        }),
      status: (binding) => Effect.sync(() => (gone.has(binding.generation) ? "gone" : "running")),
      list: Effect.sync(() =>
        [...made].flatMap((generation) =>
          wanted.machineId
            ? [
                {
                  kind: "hand" as const,
                  id:
                    options.hasOldLabel && generation === 1
                      ? Hand.ID.make(`env_${Identifier.suffix(wanted.machineId)}`)
                      : wanted.machineId,
                  generation,
                  binding: { machineId: wanted.machineId, generation },
                },
              ]
            : [],
        ),
      ),
    },
    keepAlive: (binding) =>
      drowsy.has(binding.generation) && wakes.filter((each) => each === binding.generation).length < 2
        ? Effect.fail(new MachineProvider.Gone({ message: "the machine does not exist" }))
        : Effect.void,
  })

  const owner = yield* Seed.owner()
  const template = yield* Seed.machineTemplate(owner.organizationId, { sessionsPerEnvironment: options.chats })
  const chats = yield* Effect.forEach(Array.from({ length: options.chats }), () =>
    Seed.subject(owner.organizationId, owner.spaceId),
  )
  yield* database.db
    .update(Database.Schema.brain)
    .set({ features: ["notes"] })
    .where(
      inArray(
        Database.Schema.brain.id,
        chats.map((chat) => chat.brainId),
      ),
    )

  const limits = options.limits ?? {
    all: Duration.minutes(5),
    least: Duration.minutes(1),
    silent: Duration.seconds(20),
  }
  const keysOf = (keys: { readonly id: string; readonly key: Uint8Array }) =>
    JSON.stringify([{ id: keys.id, key: Schema.encodeSync(Schema.Uint8ArrayFromBase64Url)(keys.key) }])
  // oxlint-disable-next-line ren/no-comments -- These chats have no brain that runs: Ren takes it for asleep.
  const brainHost = Layer.effect(
    BrainHost.Service,
    Effect.map(BrainHost.Service, (host) => BrainHost.Service.of({ ...host, awake: () => Effect.succeedNone })),
  ).pipe(
    Layer.provide(
      BrainHost.layerCloudflare.pipe(Layer.provide([Machines.layer([Cloudflare.provider]), MachineEgress.layerNone])),
    ),
  )
  const layer = Layer.fresh(
    Layer.mergeAll(
      WorkMoves.layerWith(limits),
      SessionMoves.layer,
      SessionHands.layer,
      MachineTemplates.layer.pipe(Layer.provide(Access.layer)),
    ),
  ).pipe(
    Layer.provideMerge(SpaceCompute.layer),
    Layer.provideMerge(brainHost),
    Layer.provideMerge(
      Hands.layer.pipe(Layer.provide([MachineEgress.layerNone, MachineNetwork.layerNone, Bundles.layer])),
    ),
    Layer.provide(DurableRunner.layerMemory),
    Layer.provide(Machines.layer([Effect.succeed({ ...provider, hand: { root: "/chats", hosts: [] } })])),
    Layer.provide(BrainClient.layer),
    Layer.provide(Signer.layerLocal),
    Layer.provide(
      Layer.succeed(
        CredentialEnv.Service,
        CredentialEnv.Service.of({
          of: () =>
            Effect.succeed({
              env: {
                variables: { GIT_TERMINAL_PROMPT: "0" },
                delivered: {},
                placeholders: { STRIPE_KEY: "ren:STRIPE_KEY" },
              },
              decryptList: Credentials.decryptListOf([], []),
            }),
        }),
      ),
    ),
    Layer.provideMerge(ObjectStorage.layer),
    Layer.provide(FetchHttpClient.layer),
    Layer.provide(
      ConfigProvider.layer(
        ConfigProvider.fromUnknown({
          BRAIN_KEYS: keysOf(Host.keys[0].privateKey),
          ENVIRONMENT_KEYS: keysOf(TestHand.keys.privateKey),
          CELL_URL: "http://127.0.0.1:9",
          ...TestDrives.config,
        }),
      ),
    ),
  )
  type Ren = Layer.Success<typeof layer>
  const boot = Effect.gen(function* () {
    const own = yield* Scope.make()
    yield* Scope.addFinalizer(scope, Scope.close(own, Exit.void))
    return { scope: own, context: yield* Layer.buildWithScope(layer, own) }
  })
  const ren = yield* Ref.make(yield* boot)
  const withRen = <A, E>(effect: Effect.Effect<A, E, Ren>) =>
    Effect.flatMap(Ref.get(ren), (current) => effect.pipe(Effect.provide(current.context)))

  const access = (chat: (typeof chats)[number]) =>
    withRen(Hands.Service.use((hands) => hands.access(chat, Seed.noOwnHand)))
  const ready = (chat: (typeof chats)[number]) =>
    access(chat).pipe(
      Effect.retry({
        while: (error) => error._tag === "Hands.Starting",
        schedule: Schedule.spaced("50 millis"),
      }),
      Effect.timeout(patience),
    )
  const table = Database.Schema.machine
  const machine = Effect.map(database.db.select().from(table).where(isNotNull(table.template_id)), (rows) => rows.at(0))
  const notes = Database.Schema.session_note

  yield* Effect.forEach(chats, (chat) => Seed.bind(chat, template))
  const first = yield* Effect.forEach(chats, ready)

  // oxlint-disable-next-line ren/no-comments -- Another machine that a person can move a chat to.
  const laptop = Effect.gen(function* () {
    const workspace = join(root, "laptop")
    yield* Effect.promise(() => mkdir(workspace, { recursive: true }))
    const machineId = Machine.ID.create()
    const context = yield* Layer.build(Layer.fresh(TestHand.layer({ machineId, workspace, generation: 1 }))).pipe(
      Scope.provide(scope),
    )
    const device = yield* Seed.laptop(owner, {
      url: yield* TestHand.url.pipe(Effect.provide(context)),
      root: workspace,
      spaceIds: [owner.spaceId],
      machineId,
    })
    yield* database.db
      .update(Database.Schema.device)
      .set({ abilities: [Machine.Ability.shell, Machine.Ability.files, Machine.Ability.sessionFiles] })
      .where(eq(Database.Schema.device.id, device.id))
    return { deviceId: device.id, workspace }
  })
  const moves = Database.Schema.session_move

  return {
    chats,
    first,
    // oxlint-disable-next-line ren/no-comments -- A person moves the chat to their computer. `arrived` gives the text of its file there.
    moveToLaptop: Effect.fnUntraced(function* (chat: (typeof chats)[number]) {
      const { deviceId, workspace } = yield* laptop
      yield* withRen(
        SessionMoves.Service.use((service) =>
          service.start({
            sessionId: chat.sessionId,
            to: { placement: "device", deviceId },
            files: "move",
            asker: { type: "person", userId: owner.createdBy },
          }),
        ),
      )
      const row = database.db.select().from(moves).where(eq(moves.session_id, chat.sessionId))
      return {
        step: Effect.map(row, (rows) => rows.at(0)?.step),
        arrived: row.pipe(
          Effect.repeat({
            until: (rows) => rows.length === 0 || Boolean(rows.at(0)?.failed_at),
            schedule: Schedule.spaced("50 millis"),
          }),
          Effect.timeout(patience),
          Effect.andThen((rows) =>
            Effect.promise(async () => {
              if (rows[0]) return rows[0].failure
              const file = Bun.file(join(workspace, chat.sessionId, "work.txt"))
              return (await file.exists()) ? file.text() : null
            }),
          ),
        ),
      }
    }),
    seen,
    prepared,
    destroyed,
    gone,
    silent,
    away,
    refusals,
    drowsy,
    owner,
    // oxlint-disable-next-line ren/no-comments -- The daily cleanup sees no chat that holds a place and no work.
    quiet: Effect.all([
      database.db.update(Database.Schema.session_hand).set({ reserved_until: new Date(0) }),
      database.db.update(table).set({ keep_alive_until: null }).where(isNotNull(table.template_id)),
    ]),
    folders: (generation: number) => chatsOf(generation),
    access,
    ready,
    machine,
    ren: withRen,
    fileOf: (generation: number, sessionId: Session.ID, name = "work.txt") =>
      Bun.file(join(chatsOf(generation), "chats", sessionId, name)),
    // oxlint-disable-next-line ren/no-comments -- The next access of a chat replaces the machine: it was made for another egress mode, as after a change that no update can bring in place.
    outdated: database.db
      .update(table)
      .set({ egress: true, keep_alive_until: new Date(0) })
      .where(isNotNull(table.template_id)),
    // oxlint-disable-next-line ren/no-comments -- Waits until the call reaches the door, and gives what lets it through.
    // oxlint-disable-next-line ren/no-comments -- `isDone`: the machine does it first, and only its answer waits.
    stopAt: (call: Call, nth = 1, options: { readonly isDone?: boolean } = {}) => {
      const entered = Promise.withResolvers<void>()
      const released = Promise.withResolvers<(pass: () => Promise<Response>) => Promise<Response>>()
      doors.set(`${call}:${nth}`, async (pass) => {
        const answer = options.isDone ? await pass() : undefined
        entered.resolve()
        const go = await released.promise
        return go(() => (answer ? Promise.resolve(answer) : pass()))
      })
      return {
        entered: Effect.promise(() => entered.promise).pipe(Effect.timeout(patience)),
        pass: Effect.sync(() => released.resolve((pass) => pass())),
        // oxlint-disable-next-line ren/no-comments -- The machine does it, and its answer is lost.
        loseAnswer: Effect.sync(() =>
          released.resolve((pass) => pass().then(() => new Response(null, { status: 502 }))),
        ),
      }
    },
    // oxlint-disable-next-line ren/no-comments -- Ren dies and another one starts on the same database.
    crash: Effect.gen(function* () {
      yield* Scope.close((yield* Ref.get(ren)).scope, Exit.void)
      yield* Ref.set(ren, yield* boot)
    }),
    // oxlint-disable-next-line ren/no-comments -- Ren is down while `meanwhile` happens.
    down: <E>(meanwhile: Effect.Effect<unknown, E>) =>
      Effect.gen(function* () {
        yield* Scope.close((yield* Ref.get(ren)).scope, Exit.void)
        yield* meanwhile
        yield* Ref.set(ren, yield* boot)
      }),
    template,
    settled: machine.pipe(
      Effect.repeat({
        until: (row) => Boolean(row) && !row?.previous && row?.phase === "ready",
        schedule: Schedule.spaced("50 millis"),
      }),
      Effect.timeout(patience),
    ),
    worksOf: Effect.map(
      database.db.select({ sessionId: notes.session_id, note: notes.note }).from(notes).orderBy(asc(notes.created_at)),
      (rows) =>
        chats.map((chat) =>
          rows.flatMap((row) => (row.sessionId === chat.sessionId && "work" in row.note ? [row.note.work] : [])),
        ),
    ),
    // oxlint-disable-next-line ren/no-comments -- All notes of the chat, the newest first.
    notesOf: (chat: (typeof chats)[number]) =>
      Effect.map(
        database.db
          .select({ note: notes.note })
          .from(notes)
          .where(eq(notes.session_id, chat.sessionId))
          .orderBy(desc(notes.created_at)),
        (rows) => rows.map((row) => row.note),
      ),
    waiting: Effect.map(
      database.db
        .select({ id: Database.Schema.session_hand.session_id })
        .from(Database.Schema.session_hand)
        .where(and(Database.Schema.session_hand.is_work_pending)),
      (rows) => rows.length,
    ),
    packs: withRen(
      Effect.gen(function* () {
        const storage = yield* ObjectStorage.Service
        const row = yield* machine
        const listed = yield* Effect.promise(() =>
          storage.s3.send(new ListObjectsV2Command({ Bucket: storage.bucket, Prefix: `moves/${row?.id}-` })),
        )
        return listed.Contents?.length ?? 0
      }),
    ),
  }
})

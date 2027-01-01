export * as MovingChat from "./moving-chat.js"

import { BrainTest } from "@ren/brain/testing/brain"
import { Shared } from "@ren/brain/testing"
import { Feature } from "@ren/brain-api/ren-api"
import { Database } from "@ren/db/database"
import { HandClient } from "@ren/hand-api/hand-client"
import { RelayFrames } from "@ren/hand-api/relay-frames"
import type { Executor } from "@ren/executor/executor"
import { TestHand } from "@ren/executor/testing"
import { Credential } from "@ren/schema/credential"
import { Machine } from "@ren/schema/machine"
import { MachineProvider } from "@ren/schema/machine-provider"
import type { Session } from "@ren/schema/session"
import { SessionHand } from "@ren/schema/session-hand"
import type { SessionMessage } from "@ren/schema/session/message"
import { and, eq, sql } from "drizzle-orm"
import {
  ConfigProvider,
  type Duration,
  Effect,
  Exit,
  Layer,
  Option,
  Redacted,
  Ref,
  Schedule,
  Schema,
  Scope,
} from "effect"
import { FetchHttpClient } from "effect/http"
import BunSqlite from "bun:sqlite"
import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { BrainClient } from "../../src/brain-client.js"
import { BrainHost } from "../../src/brain-host.js"
import { Bundles } from "../../src/bundles.js"
import { Checkpoints } from "../../src/checkpoints.js"
import { CredentialEnv } from "../../src/credential-env.js"
import { Credentials } from "../../src/credentials.js"
import { DurableRunner } from "../../src/durable-runner.js"
import { HandChoices } from "../../src/hand-choices.js"
import { Hands } from "../../src/hands.js"
import { MachineEgress } from "../../src/machine-egress.js"
import { MachineNetwork } from "../../src/machine-network.js"
import { Cloudflare } from "../../src/machine-provider/cloudflare.js"
import { Machines } from "../../src/machines.js"
import { MoveProgress } from "../../src/move-progress.js"
import { ObjectStorage } from "../../src/object-storage.js"
import { SessionMoves } from "../../src/session-moves.js"
import { Signer } from "../../src/signer.js"
import { SpaceCompute } from "../../src/space-compute.js"
import { TestDrives } from "./drives.js"
import { TestProvider } from "./hand-provider.js"
import { Host } from "./host.js"
import { Seed } from "./seed.js"
import { SyncFixture } from "./sync-fixture.js"

// oxlint-disable-next-line ren/no-comments -- One call of Ren to a brain or a hand, in the order of a move. `hold` comes twice: at the stop and before the switch.
export type Call = "inspect" | "prepare" | "hold" | "pack" | "unpack" | "release"

interface Door {
  readonly meet: (call: Call, nth: number, then: (pass: () => Promise<Response>) => Promise<Response>) => void
  // oxlint-disable-next-line ren/no-comments -- The body of each call that went through.
  readonly sent: Array<{ readonly call: Call; readonly body: string }>
}

const callOf = (path: string, body: string): Call | undefined => {
  if (path.endsWith("/hold")) return "hold"
  if (path.endsWith("/release")) return "release"
  const found = /"sessionFiles\.(\w+)"/u.exec(body)?.[1]
  return found === "inspect" || found === "prepare" || found === "pack" || found === "unpack" ? found : undefined
}

// oxlint-disable-next-line ren/no-comments -- All that Ren sends to a brain or a hand goes through a door. A test stops there one call, lets it wait or answers it itself; everything behind the door is real.
const doors = Effect.gen(function* () {
  const seen = new Map<Call, number>()
  const sent: Array<{ readonly call: Call; readonly body: string }> = []
  const waiting = new Map<string, (pass: () => Promise<Response>) => Promise<Response>>()
  const open = (target: () => Promise<string>) =>
    Effect.acquireRelease(
      Effect.sync(() =>
        Bun.serve({
          port: 0,
          hostname: "127.0.0.1",
          idleTimeout: 0,
          fetch: async (request) => {
            const url = new URL(request.url)
            const body = await request.text()
            const call = callOf(url.pathname, body)
            const pass = async () =>
              fetch(`${await target()}${url.pathname}${url.search}`, {
                method: request.method,
                headers: request.headers,
                ...(body && { body }),
              })
            if (!call) return pass()
            sent.push({ call, body })
            const nth = (seen.get(call) ?? 0) + 1
            seen.set(call, nth)
            const meets = waiting.get(`${call}:${nth}`)
            return meets ? meets(pass) : pass()
          },
        }),
      ),
      (server) => Effect.promise(() => server.stop(true)),
    ).pipe(Effect.map((server) => server.url.origin))
  const door: Door = { sent, meet: (call, nth, then) => void waiting.set(`${call}:${nth}`, then) }
  return { open, seen, door }
})

const patience = "15 seconds"

const dropped = () =>
  Response.json(
    {
      _tag: "RelayRefusal",
      reason: "lineDropped",
      wasSent: true,
      offlineSince: null,
    } satisfies RelayFrames.Refusal,
    { status: RelayFrames.refusalStatus.lineDropped },
  )

const refused = (status: number) =>
  new Response(JSON.stringify({ _tag: "BrainRejectedError", message: "It cannot." }), { status })

// oxlint-disable-next-line ren/no-comments -- A chat in a turn on a machine, with work that is on no remote, and a second and a third machine type that it can go to. Its brain is a real one in this process.
export const make = Effect.gen(function* () {
  return yield* makeWith({})
})

interface Options {
  // oxlint-disable-next-line ren/no-comments -- The chat begins on the brain's own machine. As on E2B, the address that the brain uses for it leads nowhere from Ren.
  readonly isColocated?: boolean
  // oxlint-disable-next-line ren/no-comments -- What the executor of the first machine is.
  readonly firstExecutor?: typeof Executor.layer
  // oxlint-disable-next-line ren/no-comments -- The chat begins on the person's own computer.
  readonly isOnLaptop?: boolean
  // oxlint-disable-next-line ren/no-comments -- No brain asked for the first machine yet, so the chat has no folder there.
  readonly isUnused?: boolean
}

const startsOn = (options: Options) => {
  if (options.isColocated) return "own"
  return options.isOnLaptop ? "laptop" : "first"
}

export const makeWith = Effect.fnUntraced(function* (options: Options) {
  const database = yield* Database.Service
  const root = yield* Effect.acquireRelease(
    Effect.promise(async () => realpath(await mkdtemp(join(tmpdir(), "ren-moves-")))),
    (path) => Effect.promise(() => rm(path, { recursive: true, force: true })),
  )
  const { open, seen, door } = yield* doors
  const scope = yield* Effect.scope
  const place = Effect.fnUntraced(function* (
    name: string,
    options: { readonly executor?: typeof Executor.layer; readonly systemImage?: string } = {},
  ) {
    const workspace = join(root, name)
    yield* Effect.promise(() => mkdir(workspace, { recursive: true }))
    const served = new Map<Machine.ID, string>()
    const probe = yield* TestProvider.make({
      id: name,
      root: workspace,
      ...(options.systemImage && { systemImage: options.systemImage }),
      endpoint: (machineId) =>
        Effect.gen(function* () {
          const known = served.get(machineId)
          if (known) return { url: known }
          const context = yield* Layer.build(
            // oxlint-disable-next-line ren/no-comments -- It takes the calls for each generation, because a machine that Ren replaces is the same executor here.
            TestHand.layer({ machineId, workspace, ...(options.executor && { executor: options.executor }) }),
          ).pipe(Scope.provide(scope), Effect.orDie)
          const url = yield* TestHand.url.pipe(Effect.provide(context))
          const address = yield* open(() => Promise.resolve(url)).pipe(Scope.provide(scope))
          served.set(machineId, address)
          return { url: address }
        }),
    })
    return { name, workspace, probe, provider: probe.provider }
  })
  const [first, second, third] = yield* Effect.all([
    place("first", options.firstExecutor && { executor: options.firstExecutor }),
    place("second"),
    // oxlint-disable-next-line ren/no-comments -- The only one with an image of its own, so Ren's standard machine is of it.
    place("third", { systemImage: "ren:1" }),
  ])
  const owner = yield* Seed.owner()
  const templateOn = (name: string) =>
    Seed.machineTemplate(owner.organizationId, { provider: name, sessionsPerEnvironment: 1 })
  const templates = {
    first: yield* templateOn("first"),
    second: yield* templateOn("second"),
    third: yield* templateOn("third"),
  }
  const session = { ...(yield* Seed.subject(owner.organizationId, owner.spaceId)) }
  const stored = new Map<string, string>()
  const file = (nth: number) => join(root, `brain-${nth}.db`)
  const brainAt = (nth: number, kept: Map<string, string>) =>
    BrainTest.make({ id: session.sessionId, database: file(nth), directory: root, stored: kept }).pipe(
      Scope.provide(scope),
    )
  const brains = yield* Ref.make({ count: 1, last: yield* brainAt(0, stored) })
  const brain = Effect.map(Ref.get(brains), (all) => all.last)
  // oxlint-disable-next-line ren/no-comments -- The door has no login of its own, so the brain behind it serves what Ren sends as is.
  const behind = yield* Effect.acquireRelease(
    Effect.sync(() =>
      Bun.serve({
        port: 0,
        hostname: "127.0.0.1",
        idleTimeout: 0,
        fetch: async (request) => {
          const url = new URL(request.url)
          const body = await request.text()
          return Effect.runPromise(
            Effect.flatMap(brain, (current) =>
              current.fetch(`${url.pathname}${url.search}`, {
                method: request.method,
                headers: request.headers,
                ...(body && { body }),
              }),
            ),
          )
        },
      }),
    ),
    (server) => Effect.promise(() => server.stop(true)),
  )
  const brainUrl = yield* open(() => Promise.resolve(behind.url.origin))

  const ownFolder = join(root, "own")
  yield* Effect.promise(() => mkdir(ownFolder, { recursive: true }))
  const ownContext = yield* Layer.build(
    TestHand.layer({ machineId: Machine.ofBrain(session.brainId), workspace: ownFolder, generation: 1 }),
  ).pipe(Scope.provide(scope))
  const ownUrl = yield* TestHand.url.pipe(Effect.provide(ownContext))
  const ownAddress = yield* open(() => Promise.resolve(ownUrl))
  const own = Effect.succeed<Hands.Hand>({
    brainId: session.brainId,
    generation: 1,
    hasOldId: false,
    url: "http://127.0.0.1:9",
    renUrl: ownAddress,
    readySince: new Date(),
    workspace: ownFolder,
    egress: false,
    canMount: false,
  })
  // oxlint-disable-next-line ren/no-comments -- A person's own computer. As behind the relay, a call to it is refused while it sleeps.
  const laptopFolder = join(root, "laptop")
  yield* Effect.promise(() => mkdir(laptopFolder, { recursive: true }))
  const laptopMachine = Machine.ID.create()
  const laptopContext = yield* Layer.build(
    TestHand.layer({ machineId: laptopMachine, workspace: laptopFolder, generation: 1 }),
  ).pipe(Scope.provide(scope))
  const laptopUrl = yield* TestHand.url.pipe(Effect.provide(laptopContext))
  const laptop = yield* Seed.laptop(owner, {
    url: yield* open(() => Promise.resolve(laptopUrl)),
    root: laptopFolder,
    spaceIds: [owner.spaceId],
    machineId: laptopMachine,
  })
  yield* database.db
    .update(Database.Schema.device)
    .set({ abilities: [Machine.Ability.shell, Machine.Ability.files, Machine.Ability.sessionFiles] })
    .where(eq(Database.Schema.device.id, laptop.id))
  const laptopPhase = (phase: Machine.Phase) =>
    database.db
      .update(Database.Schema.machine)
      .set({ phase, offline_since: phase === "offline" ? new Date() : null })
      .where(eq(Database.Schema.machine.id, laptopMachine))
  const isAsleep = yield* Ref.make(false)
  // oxlint-disable-next-line ren/no-comments -- A brain in this process has no machine, so the test says when Ren takes it for asleep and which machine is its own.
  const brainHost = Layer.effect(
    BrainHost.Service,
    Effect.map(BrainHost.Service, (host) =>
      BrainHost.Service.of({
        ...host,
        awake: (brainId) =>
          Effect.flatMap(Ref.get(isAsleep), (sleeps) => (sleeps ? Effect.succeedNone : host.awake(brainId))),
        hand: () => Effect.asSome(own),
      }),
    ),
  ).pipe(
    Layer.provide(
      BrainHost.layerCloudflare.pipe(Layer.provide([Machines.layer([Cloudflare.provider]), MachineEgress.layerNone])),
    ),
  )

  const layer = Layer.fresh(SessionMoves.layer).pipe(
    Layer.provide(Layer.succeed(SessionMoves.OfflineWait, "2 seconds")),
    Layer.provideMerge(Checkpoints.layer),
    Layer.provideMerge(SpaceCompute.layer),
    Layer.provideMerge(brainHost),
    Layer.provideMerge(
      Hands.layer.pipe(Layer.provide([MachineEgress.layerNone, MachineNetwork.layerNone, Bundles.layer])),
    ),
    Layer.provideMerge(Machines.layer([first, second, third].map((each) => Effect.succeed(each.provider)))),
    Layer.provide(DurableRunner.layerMemory),
    Layer.provide(BrainClient.layer),
    Layer.provide(Signer.layerLocal),
    Layer.provide(
      Layer.succeed(
        CredentialEnv.Service,
        CredentialEnv.Service.of({
          of: () =>
            Effect.succeed({
              env: {
                variables: {
                  PLAIN: "a-plain-value",
                  GIT_CONFIG_COUNT: "2",
                  GIT_CONFIG_KEY_0: `url.file://${root}/remotes/.insteadOf`,
                  GIT_CONFIG_VALUE_0: "https://git.test/",
                  GIT_CONFIG_KEY_1: "protocol.file.allow",
                  GIT_CONFIG_VALUE_1: "always",
                },
                delivered: { DELIVERED: "a-delivered-value" },
                placeholders: { STRIPE_KEY: Credential.placeholder("STRIPE_KEY") },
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
          BRAIN_KEYS: JSON.stringify([
            {
              id: Host.keys[0].privateKey.id,
              key: Schema.encodeSync(Schema.Uint8ArrayFromBase64Url)(Host.keys[0].privateKey.key),
            },
          ]),
          ENVIRONMENT_KEYS: JSON.stringify([
            {
              id: TestHand.keys.privateKey.id,
              key: Schema.encodeSync(Schema.Uint8ArrayFromBase64Url)(TestHand.keys.privateKey.key),
            },
          ]),
          CELL_URL: brainUrl,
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

  yield* database.db
    .update(Database.Schema.brain)
    .set({ features: ["notes"] })
    .where(eq(Database.Schema.brain.id, session.brainId))
  if (options.isColocated) {
    yield* Seed.updateMachine(session.brainId, { provider: MachineProvider.ID.make("own") })
    yield* database.transaction((transaction) =>
      HandChoices.give(transaction, [session.sessionId], { placement: "colocated" }),
    )
  } else if (options.isOnLaptop) yield* Seed.onDevice(session.sessionId, laptopMachine)
  else yield* Seed.bind(session, templates.first)
  const access = withRen(Hands.Service.use((hands) => hands.access(session, own, { features: [Feature.delivered] })))
  if (!options.isUnused) yield* access
  yield* (yield* brain).start()

  // oxlint-disable-next-line ren/no-comments -- git.test stands for GitHub. Ren's access opens it by https, and only the login of the laptop's owner by SSH.
  const remotes = join(root, "remotes")
  yield* Effect.promise(() =>
    Bun.write(join(root, "laptop.home/.gitconfig"), `[url "file://${remotes}/"]\n\tinsteadOf = git@git.test:\n`),
  )
  const git = async (directory: string, ...args: ReadonlyArray<string>) => {
    const child = Bun.spawn(["git", "-c", "user.name=Ada", "-c", "user.email=ada@example.com", ...args], {
      cwd: directory,
      env: { PATH: process.env.PATH, HOME: join(root, "laptop.home"), GIT_CONFIG_NOSYSTEM: "1" },
      stderr: "pipe",
    })
    const [text, problem, exitCode] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ])
    if (exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${problem}`)
    return text
  }

  const row = Effect.map(
    database.db
      .select()
      .from(Database.Schema.session_move)
      .where(eq(Database.Schema.session_move.session_id, session.sessionId)),
    (rows) => rows.at(0),
  )
  const settled = row.pipe(
    Effect.repeat({
      until: (found) => !found || (found.failed_at !== null && found.held_since === null && !found.to_machine_id),
      schedule: Schedule.spaced("50 millis"),
    }),
    Effect.timeout(patience),
  )

  const choiceOf = (to: "own" | "second" | "third" | "laptop" | "standard"): SessionHand.Choice => {
    if (to === "standard") return { placement: "standard" }
    if (to === "own") return { placement: "colocated" }
    if (to === "laptop") return { placement: "device", deviceId: laptop.id }
    return { placement: "remote", machineTemplateId: templates[to] }
  }

  return {
    session,
    templates,
    seen,
    door,
    access,
    folder: join(root, startsOn(options), session.sessionId),
    git,
    // oxlint-disable-next-line ren/no-comments -- A worktree of the owner's own clone in the chat's folder, with a file that is on no remote.
    makeWorktree: async (address: string) => {
      const own = join(root, "projects/app")
      const chatFolder = join(root, "laptop", session.sessionId)
      await mkdir(join(remotes, "app.git"), { recursive: true })
      await mkdir(join(root, "projects"), { recursive: true })
      await mkdir(chatFolder, { recursive: true })
      await git(join(remotes, "app.git"), "init", "--quiet", "--bare", "--initial-branch=main")
      await git(join(root, "projects"), "clone", "--quiet", address, own)
      await git(own, "commit", "--quiet", "--allow-empty", "--message", "first")
      await git(own, "push", "--quiet", "origin", "HEAD:main")
      await git(own, "fetch", "--quiet")
      await git(own, "worktree", "add", "--quiet", "-b", "work", join(chatFolder, "app"))
      await Bun.write(join(chatFolder, "app/new.txt"), "unpushed\n")
    },
    laptop: {
      ...laptop,
      // oxlint-disable-next-line ren/no-comments -- It sleeps from this call on: this one is lost on the way, and Ren hears that the line closed. `backAfter`: the line was only away for a moment.
      sleepsAt: (call: Call, nth = 1, backAfter?: Duration.Input) =>
        door.meet(call, nth, async () => {
          await Effect.runPromise(laptopPhase("offline"))
          if (backAfter)
            await Effect.runPromise(
              laptopPhase("ready").pipe(Effect.delay(backAfter), Effect.forkDetach, Effect.asVoid),
            )
          return dropped()
        }),
      sleeps: laptopPhase("offline"),
      wakes: laptopPhase("ready"),
      // oxlint-disable-next-line ren/no-comments -- Its program starts again with another folder for the chats. The machine is the same one.
      hasOtherRoot: Effect.gen(function* () {
        const root = join(laptopFolder, "other")
        yield* Effect.promise(() => mkdir(root, { recursive: true }))
        yield* database.db.update(Database.Schema.device).set({ root }).where(eq(Database.Schema.device.id, laptop.id))
        return root
      }),
      isRefused: database.db
        .delete(Database.Schema.device_space)
        .where(eq(Database.Schema.device_space.device_id, laptop.id)),
    },
    sent: door.sent,
    // oxlint-disable-next-line ren/no-comments -- The line to the device that gets this call drops, and `also` happens at the same time.
    dropsAt: (call: Call, nth: number, also: Effect.Effect<unknown> = Effect.void) =>
      door.meet(call, nth, async () => {
        await Effect.runPromise(also)
        return dropped()
      }),
    // oxlint-disable-next-line ren/no-comments -- What the brain does after a turn: the laptop packs the chat's folder, and Ren keeps it as the last copy. The copy is with Ren when the effect inside runs.
    copyArrives: Effect.gen(function* () {
      const machine = Database.Schema.machine
      const caller = {
        brainId: session.brainId,
        organizationId: session.organizationId,
        spaceId: session.spaceId,
        generation: 1,
      }
      const started = yield* withRen(Checkpoints.Service.use((copies) => copies.start(caller, session.sessionId)))
      const opened = yield* access
      const { url } =
        (yield* database.db.select({ url: machine.url }).from(machine).where(eq(machine.id, laptopMachine))).at(0) ?? {}
      const client = yield* HandClient.make({
        url: new URL(url ?? ""),
        token: Effect.succeed(Redacted.value(opened.token)),
      }).pipe(Effect.provide(FetchHttpClient.layer))
      const packed = yield* client["sessionFiles.pack"]({
        folder: opened.directory,
        link: started.link,
        maxBytes: started.maxBytes,
        withinMs: 60_000,
        mustExist: true,
      })
      return withRen(
        Checkpoints.Service.use((copies) =>
          copies.finish(caller, session.sessionId, {
            type: "saved",
            key: started.key,
            sizeBytes: packed.sizeBytes,
            fingerprint: packed.fingerprint,
            repositories: packed.repositories,
          }),
        ),
      ).pipe(Effect.andThen(Effect.sync(() => seen.clear())))
    }).pipe(Effect.scoped),
    // oxlint-disable-next-line ren/no-comments -- Ren replaces the second machine: it is empty, and its generation is one more.
    replaceSecond: Effect.gen(function* () {
      yield* Effect.promise(() => rm(join(root, "second", session.sessionId), { recursive: true, force: true }))
      yield* database.db
        .update(Database.Schema.machine)
        .set({ generation: sql`${Database.Schema.machine.generation} + 1` })
        .where(eq(Database.Schema.machine.template_id, templates.second))
    }),
    left: Effect.map(
      database.db
        .select({
          device: Database.Schema.session_hand.device_id,
          reservedUntil: Database.Schema.session_hand.reserved_until,
          folder: Database.Schema.session_hand.folder,
        })
        .from(Database.Schema.session_hand)
        .where(
          and(
            eq(Database.Schema.session_hand.session_id, session.sessionId),
            eq(Database.Schema.session_hand.state, "leaving"),
          ),
        ),
      (rows) => rows,
    ),
    noted: Effect.map(
      database.db
        .select({ note: Database.Schema.session_note.note })
        .from(Database.Schema.session_note)
        .where(eq(Database.Schema.session_note.session_id, session.sessionId)),
      (rows) => rows.map((each) => each.note),
    ),
    isAsleep,
    // oxlint-disable-next-line ren/no-comments -- Ren replaced the machine of the chat, and its files are not there yet.
    workIsPending: (isPending: boolean) =>
      database.db
        .update(Database.Schema.session_hand)
        .set({ is_work_pending: isPending })
        .where(
          and(
            eq(Database.Schema.session_hand.session_id, session.sessionId),
            eq(Database.Schema.session_hand.state, "current"),
          ),
        ),
    // oxlint-disable-next-line ren/no-comments -- A move whose Ren died before its run began.
    moveWithoutRun: (id: string, of: { readonly sessionId: Session.ID }) =>
      Effect.gen(function* () {
        const from = SessionHand.ID.create()
        const current = yield* database.db
          .insert(Database.Schema.session_hand)
          .values({ id: from, session_id: of.sessionId, placement: "none" })
          .onConflictDoNothing()
          .returning({ id: Database.Schema.session_hand.id })
        const known = yield* database.db
          .select({ id: Database.Schema.session_hand.id })
          .from(Database.Schema.session_hand)
          .where(eq(Database.Schema.session_hand.session_id, of.sessionId))
        yield* database.db.insert(Database.Schema.session_move).values({
          id: sql`${id}`,
          session_id: of.sessionId,
          from_hand_id: (current.at(0) ?? known.at(0))?.id ?? from,
          to_hand: { placement: "remote", machineTemplateId: templates.second },
          files: "move",
          asker: { type: "person", userId: owner.createdBy },
        })
      }),
    pulled: database.db
      .update(Database.Schema.brain)
      .set({ last_pulled_at: sql`now() + interval '1 second'` })
      .where(eq(Database.Schema.brain.id, session.brainId)),
    beganHoursAgo: database.db
      .update(Database.Schema.session_move)
      .set({ created_at: sql`now() - interval '2 hours'` })
      .where(eq(Database.Schema.session_move.session_id, session.sessionId)),
    allAsleep: database.db.update(Database.Schema.machine).set({ keep_alive_until: null }),
    destroyed: Effect.map(Effect.all([first, second, third].map((each) => Ref.get(each.probe.destroyed))), (all) =>
      all.flat(),
    ),
    preview: withRen(
      SessionMoves.Service.use((moves) =>
        moves.preview(session.sessionId, { placement: "remote", machineTemplateId: templates.second }),
      ),
    ),
    folderOn: (name: "own" | "first" | "second" | "third" | "laptop") => join(root, name, session.sessionId),
    brain,
    ren: withRen,
    row,
    settled,
    progress: MoveProgress.find(database, session.sessionId),
    // oxlint-disable-next-line ren/no-comments -- Waits until the call reaches the door, and gives what lets it through.
    stopAt: (call: Call, nth = 1) => {
      const entered = Promise.withResolvers<void>()
      const released = Promise.withResolvers<(pass: () => Promise<Response>) => Promise<Response>>()
      door.meet(call, nth, (pass) => {
        entered.resolve()
        return released.promise.then((go) => go(pass))
      })
      return {
        entered: Effect.promise(() => entered.promise).pipe(Effect.timeout(patience)),
        pass: Effect.sync(() => released.resolve((pass) => pass())),
        fail: (status = 422) => Effect.sync(() => released.resolve(() => Promise.resolve(refused(status)))),
        // oxlint-disable-next-line ren/no-comments -- The other side does it, and its answer is lost.
        // oxlint-disable-next-line ren/no-comments -- The other side did it, and `next` happens before Ren reads the answer.
        passThen: (next: Effect.Effect<void>) =>
          Effect.sync(() =>
            released.resolve(async (pass) => {
              const answer = await pass()
              const body = await answer.text()
              await Effect.runPromise(next)
              return new Response(body, { status: answer.status, headers: { "content-type": "application/x-ndjson" } })
            }),
          ),
        loseAnswer: Effect.sync(() => released.resolve((pass) => pass().then(() => refused(422)))),
      }
    },
    // oxlint-disable-next-line ren/no-comments -- Ren dies and another one starts on the same database.
    crashRen: Effect.gen(function* () {
      yield* Scope.close((yield* Ref.get(ren)).scope, Exit.void)
      yield* Ref.set(ren, yield* boot)
    }),
    // oxlint-disable-next-line ren/no-comments -- The brain dies and another one starts on what it had stored. `loses`: without its own small storage, so it knows of no hold.
    crashBrain: (options: { readonly loses: boolean }) =>
      Effect.gen(function* () {
        const nth = (yield* Ref.get(brains)).count
        const source = new BunSqlite(file(nth - 1))
        source.run(`vacuum into '${file(nth)}'`)
        source.close()
        const next = yield* brainAt(nth, options.loses ? new Map<string, string>() : stored)
        yield* Ref.set(brains, { count: nth + 1, last: next })
      }),
    // oxlint-disable-next-line ren/no-comments -- A turn that waits for its model until `goOn`.
    turn: Effect.gen(function* () {
      const script = Shared.stub().script({ hold: true })
      yield* (yield* brain).send(script.marker)
      yield* Effect.promise(() => script.called())
      // oxlint-disable-next-line ren/no-comments -- The last message of a chat that moved is Ren's note, so the turn is found by the whole conversation.
      const isOurs = (call: (typeof calls)[number]) =>
        call.kind === "turn" && JSON.stringify(call.body.messages).includes(script.marker)
      const calls = Shared.stub().calls
      return {
        goOn: Effect.sync(() => script.set({ reply: "continued" })),
        // oxlint-disable-next-line ren/no-comments -- The model answers the held call, so the turn ends by itself before any move stops it.
        ends: Effect.sync(() => {
          script.release()
          script.set({ reply: "continued" })
        }).pipe(Effect.andThen(Effect.flatMap(brain, (current) => current.driver.wait(session.sessionId)))),
        count: Effect.sync(() => calls.filter(isOurs).length),
        // oxlint-disable-next-line ren/no-comments -- What the model reads when the turn goes on.
        next: Effect.promise(() => {
          const before = calls.find(isOurs)
          return Shared.stub().waitFor((call) => call !== before && isOurs(call))
        }).pipe(
          Effect.timeout(patience),
          Effect.map((call) => JSON.stringify(call.body.messages)),
        ),
      }
    }),
    ended: Effect.flatMap(brain, (current) => current.driver.wait(session.sessionId)),
    // oxlint-disable-next-line ren/no-comments -- A person presses Stop. This brain does not save to Ren, so the test writes what the save of the stopped turn leaves.
    stops: Effect.gen(function* () {
      yield* (yield* brain).driver.interrupt(session.sessionId)
      const { id, ...row } = SyncFixture.session(session.sessionId, { idle_outcome: "interrupted" })
      yield* database.db.insert(Database.Schema.opencode_session).values({ ...row, session_id: id })
    }),
    // oxlint-disable-next-line ren/no-comments -- The messages of the person in this order, as the saves of a brain leave them.
    saves: (ids: ReadonlyArray<SessionMessage.ID>) =>
      database.db.insert(Database.Schema.opencode_message).values(
        ids.map((id, seq) => ({
          id,
          session_id: session.sessionId,
          type: "user",
          seq,
          data: JSON.stringify({ text: "please" }),
        })),
      ),
    isActive: Effect.flatMap(brain, (current) =>
      Effect.map(current.opencode.session.active(), (active) => Object.keys(active).includes(session.sessionId)),
    ),
    move: (
      to: "own" | "second" | "third" | "laptop" | "standard",
      files: SessionHand.Files | "best" = "move",
      asker: SessionHand.Asker = { type: "person", userId: owner.createdBy },
    ) =>
      withRen(
        SessionMoves.Service.use((moves) =>
          moves.start({
            sessionId: session.sessionId,
            to: choiceOf(to),
            ...(files !== "best" && { files }),
            asker,
          }),
        ),
      ).pipe(Effect.map(Option.getOrThrow)),
    // oxlint-disable-next-line ren/no-comments -- A person picks the first machine, which the chat has already.
    stays: withRen(
      SessionMoves.Service.use((moves) =>
        moves.start({
          sessionId: session.sessionId,
          to: { placement: "remote", machineTemplateId: templates.first },
          asker: { type: "person", userId: owner.createdBy },
        }),
      ),
    ),
    current: Effect.map(
      database.db
        .select({
          placement: Database.Schema.session_hand.placement,
          template: Database.Schema.session_hand.template_id,
          folder: Database.Schema.session_hand.folder,
        })
        .from(Database.Schema.session_hand)
        .where(
          and(
            eq(Database.Schema.session_hand.session_id, session.sessionId),
            eq(Database.Schema.session_hand.state, "current"),
          ),
        ),
      (rows) => rows.at(0),
    ),
    owner,
  }
})

export type MovingChat = Effect.Success<typeof make>

export * as Host from "./host.js"

import { Machines } from "../../src/machines.js"
import { MachineProvider } from "../../src/machine-provider.js"
import { BunCrypto } from "@effect/platform-bun"
import { Shared, TestToken, Wrangler } from "@ren/brain/testing"
import { TestHand } from "@ren/executor/testing"
import type { Brain } from "@ren/schema/brain"
import type { Session } from "@ren/schema/session"
import { Signature } from "@ren/schema/signature"
import { type Config, ConfigProvider, Context, Duration, Effect, Layer, Schedule, Schema } from "effect"
import { FetchHttpClient, type HttpClient, HttpRouter, HttpServer } from "effect/http"
import { ClusterWorkflowEngine, SingleRunner } from "effect/cluster"
import type { WorkflowEngine } from "effect/workflow"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Database } from "@ren/db/database"
import { Access } from "../../src/access.js"
import { BrainClient } from "../../src/brain-client.js"
import { BrainHost } from "../../src/brain-host.js"
import { Billing } from "../../src/billing.js"
import { Brains } from "../../src/brains.js"
import { BrainLifecycle } from "../../src/brain-lifecycle.js"
import { Bundles } from "../../src/bundles.js"
import { MachineEgress } from "../../src/machine-egress.js"
import { Drives } from "../../src/drives.js"
import { DurableRunner } from "../../src/durable-runner.js"
import { MachineNetwork } from "../../src/machine-network.js"
import { Hands } from "../../src/hands.js"
import type { Models } from "../../src/models.js"
import { Cloudflare } from "../../src/machine-provider/cloudflare.js"
import { Local } from "../../src/machine-provider/local.js"
import { ObjectStorage } from "../../src/object-storage.js"
import { SessionMoves } from "../../src/session-moves.js"
import { SpaceCompute } from "../../src/space-compute.js"
import { WorkMoves } from "../../src/work-moves.js"
import { Settings } from "../../src/settings.js"
import { TestDrives } from "./drives.js"
import { TestProvider } from "./hand-provider.js"
import { RenApiTest } from "./ren-api.js"
import { Seed } from "./seed.js"
import { Signer } from "../../src/signer.js"
import { CredentialEnv } from "../../src/credential-env.js"

const entry = join(import.meta.dir, "../../../brain/src/process/main.ts")
const executor = join(import.meta.dir, "../../../executor/src/main.ts")

export const keys = [await Effect.runPromise(Signature.generate("test"))] as const

export const brainKeys = JSON.stringify(
  keys.map((key) => ({
    id: key.privateKey.id,
    key: Schema.encodeSync(Schema.Uint8ArrayFromBase64Url)(key.privateKey.key),
  })),
)

const handKeys = JSON.stringify([
  {
    id: TestHand.keys.privateKey.id,
    key: Schema.encodeSync(Schema.Uint8ArrayFromBase64Url)(TestHand.keys.privateKey.key),
  },
])

export const runner = ClusterWorkflowEngine.layer.pipe(
  Layer.provideMerge(
    SingleRunner.layer({ shardingConfig: { shardsPerGroup: 1, entityTerminationTimeout: "100 millis" } }),
  ),
  Layer.provide(BunCrypto.layer),
)

export const noTemplates = Hands.layer
  .pipe(Layer.provide(DurableRunner.layerMemory))
  .pipe(Layer.provide([MachineEgress.layerNone, MachineNetwork.layerNone]))
  .pipe(Layer.provide(Bundles.layer))
  .pipe(Layer.provide([Signer.layerLocal, FetchHttpClient.layer]))
  .pipe(Layer.provide(Machines.layer([])))

export const freePort = Effect.promise(async () => {
  const probe = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response() })
  const port = probe.port ?? 0
  await probe.stop(true)
  return port
})

// oxlint-disable-next-line ren/no-comments -- The local brain provider of a stack, for a test that wraps it.
export const local = (options: {
  readonly root: string
  readonly lostEvery?: Duration.Input
  readonly maxRunning?: number
  readonly systemImage?: string
}) =>
  Local.provider({
    entry,
    executor,
    root: options.root,
    owner: process.pid,
    ...(options.lostEvery && { lostEvery: options.lostEvery }),
    ...(options.maxRunning && { maxRunning: options.maxRunning }),
    ...(options.systemImage && { systemImage: options.systemImage }),
  })

interface StackOptions<E, R> {
  readonly port: number
  readonly root: string
  readonly config: Record<string, string>
  readonly models: Layer.Layer<Models.Service>
  readonly hands: Layer.Layer<Hands.Service, E, R>
  readonly lostEvery?: Duration.Input
  readonly maxRunning?: number
  readonly systemImage?: string
  readonly sandbox?: Layer.Layer<Machines.Registry, unknown, HttpClient.HttpClient | Database.Service>
  readonly keepBrains?: boolean
  readonly credentialEnv?: Layer.Layer<CredentialEnv.Service>
  // oxlint-disable-next-line ren/no-comments -- Brains on machines and on the platform at CELL_URL, in one Ren.
  readonly each?: boolean
}

// oxlint-disable-next-line ren/no-comments -- The platform provider of a stack that also has other ones.
export const cloudflare = Cloudflare.provider.pipe(
  Effect.provide(BrainClient.layer.pipe(Layer.provide([Signer.layerLocal, FetchHttpClient.layer]))),
)

// oxlint-disable-next-line ren/no-comments -- Each brain is a real Bun brain process on this machine (Local), under root. Brains reach Ren on REN_URL, where serve answers. The runner waits at most 100 ms for runs in flight at shutdown. destroyBrains sits between the runner and the sandbox, so it kills the brains under root after the runs have stopped, unless keepBrains leaves them for a later stack on the same root.
export const stack = <E, R>(options: StackOptions<E, R>) =>
  Layer.mergeAll(
    Brains.layer,
    WorkMoves.layer,
    SessionMoves.layer.pipe(Layer.provide([SpaceCompute.layer, ObjectStorage.layer])),
  ).pipe(
    Layer.provide(options.credentialEnv ?? CredentialEnv.layerNone),
    Layer.provide(Billing.layerNone),
    Layer.provideMerge(
      options.each ? BrainHost.layerEach.pipe(Layer.provide(MachineEgress.layerNone)) : BrainHost.layerManaged,
    ),
    Layer.provideMerge(
      BrainLifecycle.layer.pipe(
        Layer.provide(Layer.mergeAll(MachineEgress.layerNone, MachineNetwork.layerNone)),
        Layer.provide(Bundles.layer.pipe(Layer.provide(Signer.layerLocal))),
      ),
    ),
    Layer.provideMerge(runner),
    Layer.provideMerge(
      (options.keepBrains ? Layer.empty : destroyBrains).pipe(
        Layer.provideMerge(
          // oxlint-disable-next-line ren/no-comments -- The second one makes the machines of the device types that a test seeds.
          options.sandbox ?? Machines.layer([local(options), Effect.map(TestProvider.make(), (made) => made.provider)]),
        ),
      ),
    ),
    Layer.provideMerge(BrainClient.layer.pipe(Layer.provide(Signer.layerLocal))),
    Layer.provide(Settings.layer),
    Layer.provide(options.models),
    Layer.provideMerge(options.hands),
    Layer.provide(Drives.layer.pipe(Layer.provide(Access.layer))),
    Layer.provide(FetchHttpClient.layer),
    Layer.provide(
      ConfigProvider.layer(
        ConfigProvider.fromUnknown({
          BRAIN_KEYS: brainKeys,
          ENVIRONMENT_KEYS: handKeys,
          REN_URL: `http://127.0.0.1:${options.port}`,
          ...TestDrives.config,
          ...options.config,
        }),
      ),
    ),
  )

interface Fault {
  readonly match: (path: string) => boolean
  readonly before: () => Promise<"fail" | "pass">
}

// oxlint-disable-next-line ren/no-comments -- What the brains' requests to Ren meet: a test fails or holds the requests whose path matches, and reads the paths the brains asked for.
export class Outage extends Context.Service<
  Outage,
  {
    readonly paths: ReadonlyArray<string>
    readonly fail: (match: (path: string) => boolean) => void
    readonly hold: (match: (path: string) => boolean) => {
      readonly entered: Promise<void>
      readonly release: () => void
    }
    readonly clear: () => void
  }
>()("@ren/core/test/Host/Outage") {}

const outage = () => {
  const paths: Array<string> = []
  const faults: Array<Fault> = []
  return {
    paths,
    faults,
    service: Outage.of({
      paths,
      fail: (match) => void faults.push({ match, before: () => Promise.resolve("fail") }),
      hold: (match) => {
        const entered = Promise.withResolvers<void>()
        const released = Promise.withResolvers<void>()
        const fault: Fault = {
          match,
          before: () => {
            faults.splice(faults.indexOf(fault), 1)
            entered.resolve()
            return released.promise.then(() => "pass")
          },
        }
        faults.push(fault)
        return { entered: entered.promise, release: () => released.resolve() }
      },
      clear: () => void faults.splice(0),
    }),
  }
}

const listen = (
  port: number,
  api: { readonly handler: (request: Request) => Promise<Response>; readonly dispose: () => Promise<void> },
  faults: ReturnType<typeof outage> = outage(),
) =>
  Effect.acquireRelease(
    Effect.sync(() =>
      Bun.serve({
        hostname: "127.0.0.1",
        port,
        idleTimeout: 0,
        fetch: async (request) => {
          const path = new URL(request.url).pathname
          faults.paths.push(path)
          const fault = faults.faults.find((each) => each.match(path))
          if (fault && (await fault.before()) === "fail") return new Response("Ren is down", { status: 503 })
          return api.handler(request)
        },
      }),
    ),
    (server) =>
      Effect.promise(async () => {
        await server.stop(true)
        await api.dispose()
      }),
  )

// oxlint-disable-next-line ren/no-comments -- The Ren API of the BrainHost in context, on port. A test stops it to take Ren down for the brains while it still calls BrainHost itself.
export const serve = (port: number, around?: RenApiTest.Around) =>
  Layer.effectDiscard(
    Effect.gen(function* () {
      const context = yield* Effect.context<Brains.Service>()
      yield* listen(
        port,
        HttpRouter.toWebHandler(
          RenApiTest.layer(around).pipe(
            Layer.provide(Layer.succeedContext(context)),
            Layer.provide(HttpServer.layerServices),
          ),
          { disableLogger: true },
        ),
      )
    }),
  )

// oxlint-disable-next-line ren/no-comments -- As serve, and the brains sync into Postgres.
const serveSynced = (port: number) =>
  Layer.effect(
    Outage,
    Effect.gen(function* () {
      const context = yield* Effect.context<Brains.Service | Database.Service>()
      const faults = outage()
      yield* listen(
        port,
        HttpRouter.toWebHandler(
          RenApiTest.layerSynced().pipe(
            Layer.provide(Layer.succeedContext(context)),
            Layer.provide([HttpServer.layerServices, DurableRunner.layerMemory]),
          ),
          { disableLogger: true },
        ),
        faults,
      )
      return faults.service
    }),
  )

const destroyAll = (life: MachineProvider.Managed<Schema.Json, Schema.Json>) =>
  life.list.pipe(
    Effect.flatMap((all) => Effect.forEach(all, (each) => life.destroy(each.binding).pipe(Effect.ignore))),
    Effect.ignore,
  )

export const destroyBrains = Layer.effectDiscard(
  Effect.gen(function* () {
    const registry = yield* Machines.Registry
    yield* Effect.addFinalizer(() =>
      Effect.forEach(
        Machines.brains(registry),
        (provider) => (provider.life._tag === "Managed" ? destroyAll(provider.life) : Effect.void),
        { discard: true },
      ),
    )
  }),
)

const root = Effect.acquireRelease(
  Effect.promise(() => mkdtemp(join(tmpdir(), "ren-core-brains-"))),
  (path) => Effect.promise(() => rm(path, { recursive: true, force: true })),
)

// oxlint-disable-next-line ren/no-comments -- services are built on the stack, and the Ren API answers with them, as a service that sends to brains, such as Artifacts.
export const layerServing = <E, R, A, AE, AR>(
  config: Record<string, string>,
  models: Layer.Layer<Models.Service>,
  hands: Layer.Layer<Hands.Service, E, R>,
  services: Layer.Layer<A, AE, AR>,
  around?: RenApiTest.Around,
  options: {
    readonly synced?: boolean
    readonly credentialEnv?: Layer.Layer<CredentialEnv.Service>
    // oxlint-disable-next-line ren/no-comments -- The brain providers, each with its machines under root. The local one by default.
    readonly sandbox?: (root: string) => StackOptions<never, never>["sandbox"]
    readonly each?: boolean
    readonly port?: number
  } = {},
) =>
  Layer.unwrap(
    Effect.gen(function* () {
      const found = options.port ?? (yield* freePort)
      const home = yield* root
      const sandbox = options.sandbox?.(home)
      return Layer.mergeAll(
        options.synced ? serveSynced(found) : serve(found, around),
        Layer.effectDiscard(Seed.ren()),
      ).pipe(
        Layer.provideMerge(services),
        Layer.provideMerge(
          stack({
            port: found,
            root: home,
            config,
            models,
            hands,
            ...(options.credentialEnv && { credentialEnv: options.credentialEnv }),
            ...(sandbox && { sandbox }),
            ...(options.each && { each: true }),
          }),
        ),
      )
    }),
  )

export const layerWith = <E, R>(
  config: Record<string, string>,
  models: Layer.Layer<Models.Service>,
  hands: Layer.Layer<Hands.Service, E, R>,
  around?: RenApiTest.Around,
  options: { readonly synced?: boolean; readonly credentialEnv?: Layer.Layer<CredentialEnv.Service> } = {},
) => layerServing(config, models, hands, Layer.empty, around, options)

export const layer = (config: Record<string, string>, models: Layer.Layer<Models.Service>) =>
  layerWith(config, models, noTemplates)

// oxlint-disable-next-line ren/no-comments -- As layer, and the brains sync into Postgres, so a test can restore chats.
export const layerSynced = (config: Record<string, string>, models: Layer.Layer<Models.Service>) =>
  layerWith(config, models, noTemplates, undefined, { synced: true })

// oxlint-disable-next-line ren/no-comments -- BrainHost.layerCloudflare reaches every brain at CELL_URL, so a test can put a server that fails on purpose there.
export const cloudflareLayerWith =
  <RE, RR>(runner: Layer.Layer<WorkflowEngine.WorkflowEngine, RE, RR>) =>
  <E, R>(
    config: Record<string, string>,
    models: Layer.Layer<Models.Service>,
    hands: Layer.Layer<Hands.Service, E, R>,
    credentialEnv: Layer.Layer<CredentialEnv.Service> = CredentialEnv.layerNone,
    egress: Layer.Layer<MachineEgress.Service, unknown, Database.Service> = MachineEgress.layerNone,
    // oxlint-disable-next-line ren/no-comments -- The providers of hands. One of them can have Ren's standard machine.
    handProviders: ReadonlyArray<Effect.Effect<MachineProvider.Provider>> = [],
  ) =>
    Layer.fresh(Brains.layer).pipe(
      Layer.provide(credentialEnv),
      Layer.provide(Billing.layerNone),
      Layer.provideMerge(BrainHost.layerCloudflare),
      Layer.provide(egress),
      Layer.provideMerge(runner),
      Layer.provideMerge(Machines.layer([Cloudflare.provider, ...handProviders])),
      Layer.provideMerge(BrainClient.layer.pipe(Layer.provide(Signer.layerLocal))),
      Layer.provide(Settings.layer),
      Layer.provide(models),
      Layer.provide(hands),
      Layer.provide(Drives.layer.pipe(Layer.provide(Access.layer))),
      Layer.provide(FetchHttpClient.layer),
      Layer.provide(
        ConfigProvider.layer(
          ConfigProvider.fromUnknown({
            BRAIN_KEYS: brainKeys,
            ENVIRONMENT_KEYS: handKeys,
            ...TestDrives.config,
            ...config,
          }),
        ),
      ),
    )

export const cloudflareLayer = cloudflareLayerWith(DurableRunner.layerMemory)

// oxlint-disable-next-line ren/no-comments -- The Cloudflare brain (wrangler dev), started once per file. It reaches Ren on port, and trusts the brain test keys.
export const wrangler = async () => {
  const port = await Effect.runPromise(freePort)
  const worker = await Wrangler.make({ ...Shared.vars(Shared.stub().url), REN_URL: `http://127.0.0.1:${port}` })
  return { url: worker.url, port, dispose: worker.dispose }
}

const workerKeys = JSON.stringify(
  TestToken.keys.map((key) => ({ id: key.id, key: Schema.encodeSync(Schema.Uint8ArrayFromBase64Url)(key.key) })),
)

export const wranglerLayer = (
  worker: { readonly url: string; readonly port: number },
  models: Layer.Layer<Models.Service>,
  options: { readonly synced?: boolean } = {},
) =>
  Layer.mergeAll(options.synced ? serveSynced(worker.port) : serve(worker.port), Layer.effectDiscard(Seed.ren())).pipe(
    Layer.provideMerge(cloudflareLayer({ CELL_URL: worker.url, BRAIN_KEYS: workerKeys }, models, noTemplates)),
  )

// oxlint-disable-next-line ren/no-comments -- Brain processes and the Cloudflare brain in one Ren; the processes are the default.
export const eachLayer = <A, AE, AR>(
  worker: { readonly url: string; readonly port: number },
  models: Layer.Layer<Models.Service>,
  services: Layer.Layer<A, AE, AR>,
) =>
  layerServing({ CELL_URL: worker.url, BRAIN_KEYS: workerKeys }, models, noTemplates, services, undefined, {
    synced: true,
    each: true,
    port: worker.port,
    sandbox: (home) =>
      Machines.layer<Config.ConfigError, Effect.Services<ReturnType<typeof local> | typeof cloudflare>>([
        local({ root: home }),
        cloudflare,
      ]),
  })

const LocalBinding = Schema.Struct({ pid: Schema.Int, home: Schema.String })

// oxlint-disable-next-line ren/no-comments -- Stops a local brain, changes its disk while no brain process runs, and lets the restart loop boot it again.
export const restart = Effect.fnUntraced(function* (brainId: Brain.ID, change: (home: string) => Promise<unknown>) {
  const provider = yield* Machines.defaultBrain.pipe(Effect.flatMap(MachineProvider.managed))
  const found = (yield* provider.life.list.pipe(Effect.orDie)).find((each) => each.id === brainId)
  if (!found) return yield* Effect.die(new Error(`Brain ${brainId} has no sandbox`))
  const binding = Schema.decodeUnknownSync(LocalBinding)(found.binding)
  const brains = () =>
    new TextDecoder()
      .decode(Bun.spawnSync(["pgrep", "-g", String(binding.pid), "-f", "^bun .*brain/src/process/main\\.ts"]).stdout)
      .split("\n")
      .filter(Boolean)
  process.kill(binding.pid, "SIGSTOP")
  yield* Effect.forEach(brains(), (pid) => Effect.sync(() => process.kill(Number(pid), "SIGKILL")), { discard: true })
  yield* Effect.sync(brains).pipe(
    Effect.repeat({ until: (left) => left.length === 0, schedule: Schedule.spaced("20 millis") }),
  )
  yield* Effect.promise(() => change(binding.home))
  process.kill(binding.pid, "SIGCONT")
})

// oxlint-disable-next-line ren/no-comments -- The brain loses its harness database, as on a new sandbox, and keeps brain.db: the database is deleted while no brain process runs.
export const forgetHarness = (brainId: Brain.ID, options: { readonly folderOf?: Session.ID } = {}) =>
  restart(brainId, (home) =>
    Promise.all([
      ...["opencode.db", "opencode.db-wal", "opencode.db-shm"].map((name) =>
        rm(join(home, ".ren", name), { force: true }),
      ),
      ...(options.folderOf ? [rm(join(home, "workspace", options.folderOf), { recursive: true, force: true })] : []),
    ]),
  )

export const ready = <E, R>(access: Effect.Effect<Session.ClientAccess, E, R>) =>
  access.pipe(
    Effect.flatMap((found) =>
      found.status === "ready" ? Effect.succeed(found) : Effect.fail(new Error(`The brain is ${found.status}`)),
    ),
    Effect.retry({ schedule: Schedule.spaced("100 millis"), times: 300 }),
    Effect.orDie,
  )

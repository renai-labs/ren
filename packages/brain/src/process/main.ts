import { Database } from "bun:sqlite"
import { BunServices } from "@effect/platform-bun"
import { SqliteStore } from "@ren/opencode-transcript/sqlite-store"
import { Bundle } from "@ren/schema/bundle"
import { Observability } from "@ren/schema/observability"
import { Session } from "@ren/schema/session"
import { Forwarder } from "@ren/hand-api/forwarder"
import { PostHog } from "@ren/telemetry/posthog"
import {
  Deferred,
  Duration,
  Effect,
  Exit,
  Layer,
  ManagedRuntime,
  Metric,
  Option,
  Schedule,
  Schema,
  Scope,
  Stream,
} from "effect"
import { mkdirSync } from "node:fs"
import { rm } from "node:fs/promises"
import { join } from "node:path"
import { OtlpExporter } from "effect/observability"
import manifest from "../../package.json"
import { BrainRoutes } from "../brain-routes.js"
import { BrainTelemetry } from "./brain-telemetry.js"
import { BrainKeys } from "../brain-keys.js"
import { BrainStorage } from "../brain-storage.js"
import { Brain } from "../brain.js"
import { Chat } from "../chat.js"
import { CredentialEnv } from "../credential-env.js"
import { ChatSettings } from "../chat-settings.js"
import { pageScript } from "@ren/annotations/page-script"
import { PreviewAddress } from "../preview-address.js"
import { PreviewDoor } from "../preview-door.js"
import { Previews } from "../previews.js"
import { Restore } from "../restore.js"
import { MachineHealth } from "./machine-health.js"
import { Entry } from "../entry.js"
import { Env } from "../env.js"
import { Fence } from "../fence.js"
import { FirstToken } from "../first-token.js"
import { Harness } from "../harness/harness.js"
import { HarnessStorage } from "../harness-storage.js"
import { OpenCodeHarness } from "../harness/opencode/harness.js"
import { RenClient } from "../ren-client.js"
import { HotReload } from "../hot-reload.js"
import { Jobs } from "../jobs.js"
import { Reconcile } from "../reconcile.js"
import { ProcessScheduler } from "./scheduler.js"
import { Scheduler } from "../scheduler.js"
import { Sync } from "../sync.js"
import { CodeUpdate } from "../code-update.js"

const parts = Schema.decodeUnknownSync(Schema.fromJsonString(Bundle.Versions))(process.env.REN_BRAIN_PARTS ?? "{}")

const vars = Schema.decodeUnknownSync(Env.Vars)(process.env)
const brainId = vars.REN_BRAIN_ID
if (!brainId) throw new Error("REN_BRAIN_ID is not set")
const home = process.env.REN_HOME ?? "/home/user"
const port = Number(process.env.PORT ?? "4800")
const state = join(home, ".ren")
const workspace = join(home, "workspace")
mkdirSync(state, { recursive: true })
mkdirSync(workspace, { recursive: true })
process.chdir(workspace)

const database = new Database(join(state, "brain.db"), { create: true })
database.run("pragma journal_mode = wal")
database.run("create table if not exists kv (key text primary key, value text not null)")
const select = database.query<{ value: string }, [string]>("select value from kv where key = ?")
const upsert = database.query(
  "insert into kv (key, value) values (?, ?) on conflict (key) do update set value = excluded.value",
)
const remove = database.query("delete from kv where key = ?")

const storage = BrainStorage.Service.of({
  get: (key) => Promise.resolve(select.get(key)?.value),
  put: (key, value) => Promise.resolve(void upsert.run(key, value)),
  delete: (key) => Promise.resolve(remove.run(key)),
})

const harnessDatabase = join(state, "opencode.db")

const harnessStorage = Layer.succeed(
  HarnessStorage.Service,
  HarnessStorage.Service.of({
    clear: Effect.promise(() =>
      Promise.all(["", "-wal", "-shm"].map((suffix) => rm(`${harnessDatabase}${suffix}`, { force: true }))),
    ),
  }),
)

const info = Layer.succeed(
  Brain.Info,
  Brain.Info.of({
    nextAlarm: Effect.succeedNone,
    keepsHarnessOpen: true,
    brainId,
    generation: vars.REN_BRAIN_GENERATION,
    version: vars.REN_BRAIN_VERSION ?? manifest.version,
    runningVersion: Effect.promise(async () => {
      const tree = vars.REN_BRAIN_VERSION ?? manifest.version
      if (!parts.starter || !parts.claude) return tree
      const executor = await Bun.file(join(state, "executor.ready"))
        .text()
        .catch(() => "pending")
      return Bundle.brainVersion(tree, parts.starter, parts.claude, executor)
    }),
    vars,
  }),
)

// oxlint-disable-next-line ren/no-comments -- Set by start.js in split mode.
const forwarderFolder = process.env.REN_FORWARD_DIR
const decryptListWriter = Layer.succeed(CredentialEnv.DecryptListWriter, (list) =>
  forwarderFolder ? Forwarder.writeDecryptList(forwarderFolder, list) : Effect.void,
)
const forwarderEvents = forwarderFolder
  ? Layer.effectDiscard(
      Forwarder.relayEvents(forwarderFolder).pipe(
        Effect.repeat(Schedule.spaced("30 seconds")),
        Effect.withErrorReporting,
        Effect.forkScoped,
      ),
    )
  : Layer.empty

const base = Layer.mergeAll(Brain.activityLayer, Brain.servicesLayer, ProcessScheduler.layer, forwarderEvents).pipe(
  Layer.provideMerge(Layer.succeed(BrainStorage.Service, storage)),
  Layer.provideMerge(info),
  Layer.provide(decryptListWriter),
)

const gate = { open: false, isRetired: false }

const runtime = ManagedRuntime.make(
  Layer.mergeAll(BrainRoutes.layer, Chat.layer).pipe(
    Layer.provideMerge(Restore.layer),
    Layer.provideMerge(Reconcile.layer),
    Layer.provideMerge(
      CodeUpdate.layerProcess({
        home,
        script: process.env.REN_START_SCRIPT ?? "/opt/ren/start.js",
        parts: { brain: vars.REN_BRAIN_VERSION ?? manifest.version, ...parts },
        restart: Effect.gen(function* () {
          // oxlint-disable-next-line ren/no-comments -- Let the update response drain, but no subsequent probe can confirm a process that has committed to exiting.
          gate.open = false
          yield* Effect.sleep("500 millis").pipe(
            Effect.andThen(Effect.sync(() => process.kill(process.pid, "SIGTERM"))),
            Effect.forkDetach,
          )
        }).pipe(Effect.uninterruptible),
      }).pipe(Layer.provide(BunServices.layer)),
    ),
    Layer.provideMerge(HotReload.layer),
    Layer.provideMerge(
      OpenCodeHarness.layerProcess(harnessDatabase, { home, workspace }).pipe(Layer.provide(harnessStorage)),
    ),
    Layer.provideMerge(Previews.layer),
    Layer.provideMerge(RenClient.connections),
    Layer.provideMerge(
      Sync.layer(SqliteStore.make(harnessDatabase), { url: vars.REN_URL, generation: vars.REN_BRAIN_GENERATION }),
    ),
    Layer.provideMerge(Layer.mergeAll(ChatSettings.layer, BrainKeys.layer)),
    Layer.provideMerge(PostHog.layer),
    Layer.provideMerge(BrainTelemetry.layer),
    Layer.provideMerge(base),
  ),
)

const boot = Effect.gen(function* () {
  const harness = yield* Harness.Service
  const scheduler = yield* Scheduler.Service
  const fence = yield* Fence.Service
  const activity = yield* Brain.Activity
  const scope = activity.boot
  const opened = yield* harness.get.pipe(Scope.provide(scope))
  const health = yield* MachineHealth.make({ state, memoryEvents: vars.REN_TOOLS_MEMORY_EVENTS })
  yield* scheduler.job("health", health.pipe(Effect.as(Duration.millis(vars.PULL_INTERVAL_MS))))
  yield* Jobs.start.pipe(Scope.provide(scope))
  gate.open = true
  yield* Effect.logInfo(`Brain ${brainId} generation ${vars.REN_BRAIN_GENERATION} is ready on port ${port}`)
  yield* opened.chat.events.pipe(
    FirstToken.durations({
      isMain: (sessionID) =>
        opened.chat.get(Session.ID.make(sessionID)).pipe(
          Effect.map((info) => !info.parentID),
          Effect.orElseSucceed(() => false),
        ),
    }),
    Stream.runForEach((duration) => Metric.update(Observability.Metrics.turnFirstToken, duration)),
    Effect.catchCause((cause) => Effect.logWarning("The first-token timing stopped", cause)),
    Effect.forkIn(scope),
  )
  yield* Deferred.await(fence.retired).pipe(
    Effect.andThen(
      Effect.sync(() => {
        gate.open = false
        gate.isRetired = true
      }),
    ),
    Effect.forkDetach,
  )
})

const accept: PreviewDoor.Accept = (request, protocol, handlers) => {
  const isOpen = server.upgrade(request, {
    data: handlers,
    ...(protocol && { headers: { "sec-websocket-protocol": protocol } }),
  })
  if (!isOpen) handlers.closed(1006, "")
}

const handlePreview = (request: Request, target: PreviewAddress.Found) => {
  if (!gate.open || target.brain !== brainId) return Promise.resolve(new Response(null, { status: 404 }))
  return runtime.runPromise(PreviewDoor.fetch(request, target, { accept, script: pageScript }))
}

const handle = (request: Request): Promise<Response | undefined> => {
  const target = PreviewAddress.targetOf(vars.REN_PREVIEW_URL, new URL(request.url))
  if (Option.isSome(target)) return handlePreview(request, target.value)
  const pathname = new URL(request.url).pathname
  const isChat = Chat.owns(pathname)
  if (isChat && request.method === "OPTIONS")
    return Promise.resolve(new Response(null, { status: 204, headers: Entry.cors }))
  // oxlint-disable-next-line ren/no-comments -- Ren asks a second time when it lost the answer to a stop.
  if (!gate.open && !(gate.isRetired && pathname === "/ren/stop"))
    return Promise.resolve(
      Response.json(
        { _tag: "UnavailableError", message: "The brain is not ready" },
        { status: 503, headers: Entry.cors },
      ),
    )
  return runtime
    .runPromise(
      Effect.gen(function* () {
        const keys = yield* BrainKeys.Service
        const checked = yield* Entry.check(request, {
          keys: keys.current,
          brain: Option.some(brainId),
          generation: Option.some(vars.REN_BRAIN_GENERATION),
        })
        if (checked instanceof Response) return checked
        return yield* Brain.fetch(checked.request)
      }),
    )
    .then((response) => (isChat ? Entry.withCors(response) : response))
}

const server = Bun.serve<PreviewDoor.Handlers>({
  port,
  hostname: "0.0.0.0",
  idleTimeout: 0,
  fetch: handle,
  websocket: {
    closeOnBackpressureLimit: true,
    open: (socket) =>
      socket.data.opened({
        send: (data) => void socket.send(data),
        close: (code, reason) => socket.close(code, reason),
      }),
    message: (socket, message) => socket.data.message(message),
    close: (socket, code, reason) => socket.data.closed(code, reason),
  },
})

process.once("SIGTERM", () => {
  gate.open = false
  void runtime
    .runPromise(
      Effect.gen(function* () {
        const sync = yield* Sync.Service
        const drained = yield* Effect.gen(function* () {
          const fence = yield* Fence.Service
          const activity = yield* Brain.Activity
          const harness = yield* Harness.Service
          const stopJobs = yield* ProcessScheduler.Stop
          yield* fence.close("The brain is restarting. Send the message again in a moment.")
          yield* stopJobs
          yield* Scope.close(activity.boot, Exit.void)
          if (server.pendingRequests > 0) return false
          yield* harness.close
          if ((yield* harness.state).isOpen) return false
          return yield* sync.flush
        }).pipe(
          Effect.timeout("8 seconds"),
          Effect.orElseSucceed(() => false),
        )
        // oxlint-disable-next-line ren/no-comments -- The next version clears a flushed disk. A copy that was set aside exists only there.
        if (drained && !(yield* sync.hasAside)) yield* HarnessStorage.flushed(OpenCodeHarness.version)
        const flusher = yield* OtlpExporter.Flusher
        yield* flusher.flush.pipe(Effect.timeout("3 seconds"), Effect.ignore)
      }),
    )
    .finally(() => {
      void server.stop()
      process.exit(0)
    })
})

runtime
  .runPromise(boot.pipe(Effect.tapCause((cause) => Effect.logError("The brain failed to boot", cause))))
  .then(() => process.send?.({ type: "brain-ready", port: server.port }))
  .catch(() => process.exit(1))

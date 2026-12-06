export * as RealStack from "./real-stack.js"

import { HandProvider } from "@ren/core/hand-provider"
import { SandboxEgress } from "@ren/core/sandbox-egress"
import { MachineNetwork } from "@ren/core/machine-network"
import { Bundles } from "@ren/core/bundles"
import { PgClient } from "@effect/sql-pg"
import { OpenCode } from "@opencode/client"
import { Ren } from "@ren/client/chat"
import { BrainToken } from "@ren/host-api/brain-token"
import { Signature } from "@ren/schema/signature"
import { Shared, TestToken, Wrangler } from "@ren/cell/testing"
import { BrainClient } from "@ren/core/brain-client"
import { BrainRegistry } from "@ren/core/brain-registry"
import { Settings } from "@ren/core/settings"
import { RenSettings } from "@ren/core/settings/ren"
import { RenFiles } from "@ren/core/settings/ren-files"
import { Brain } from "@ren/schema/brain"
import { Access } from "@ren/core/access"
import { Agent } from "@ren/core/agent"
import { BrainHost } from "@ren/core/brain-host"
import { BrainProvider } from "@ren/core/brain-provider"
import { Billing } from "@ren/core/billing"
import { Brains } from "@ren/core/brains"
import { DurableRunner } from "@ren/core/durable-runner"
import { Hands } from "@ren/core/hands"
import { Models } from "@ren/core/models"
import { OrganizationSettings } from "@ren/core/organization-settings"
import { ReferenceCheck } from "@ren/core/reference-check"
import { Session } from "@ren/core/session"
import { SessionRunner } from "@ren/core/session/runner"
import { SpaceSettings } from "@ren/core/space/settings"
import { Seed, TestDrives } from "@ren/core/testing"
import { Database } from "@ren/db/database"
import { TestHand } from "@ren/executor/testing"
import type { Machine } from "@ren/schema/machine"
import { MachineTemplate } from "@ren/schema/machine-template"
import type { Agent as AgentSchema } from "@ren/schema/agent"
import type { Auth } from "@ren/schema/auth"
import { Hand } from "@ren/schema/hand"
import type { Session as SessionSchema } from "@ren/schema/session"
import { Space } from "@ren/schema/space"
import { ConfigProvider, Effect, Layer, ManagedRuntime, Option, Redacted, Schema } from "effect"
import { FetchHttpClient } from "effect/http"
import { SqlClient } from "effect/sql"
import os from "node:os"
import path from "node:path"
import { ExecutorAdapter } from "./adapters/executor.js"
import { SessionDriver } from "./drivers/session.js"
import { FaultProxy } from "./faults/proxy.js"
import { Process } from "./process.js"
import { ChaosHands } from "./provider/hands.js"
import { ChaosModels } from "./provider/models.js"
import { ModelProvider } from "./provider/model.js"
import { Wait } from "./wait.js"
import { Signer } from "@ren/core/signer"
import { CredentialEnv } from "@ren/core/credential-env"
import { Drives } from "@ren/core/drives"

const root = path.resolve(import.meta.dir, "../../..")
const adminUrl = process.env.DATABASE_URL ?? "postgres://ren:ren@localhost:54320/ren"

const freePort = async () => {
  const probe = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response() })
  const found = Number(probe.url.port)
  await probe.stop(true)
  return found
}

const encodedKey = (key: Signature.PrivateKey) => ({
  id: key.id,
  key: Schema.encodeSync(Schema.Uint8ArrayFromBase64Url)(key.key),
})

// oxlint-disable-next-line ren/no-comments -- The version a chat of the space targets (SpaceCompute): a container is that chat's machine only with the same version and space.
const targetOf = (environmentTemplateId: MachineTemplate.ID): Machine.Version => ({
  environmentTemplateId,
  image: null,
  config: { environmentTemplateId },
  system: null,
})

export interface EnvironmentOptions {
  readonly label: string
}

export interface Sandbox {
  readonly environmentTemplateId: MachineTemplate.ID
  readonly container: ExecutorAdapter.Container
  readonly proxy: () => FaultProxy.Instance
  readonly generation: () => number
  readonly folder: (sessionId: Session.ID) => string
  readonly retarget: () => void
  readonly replaceAtNewUrl: () => Promise<void>
  readonly replaceAtSameUrl: () => Promise<void>
}

export interface StartOptions extends Omit<SessionDriver.StartOptions, "environment"> {
  readonly withoutEnvironment?: boolean
}

export interface Local {
  readonly title: string | null
  readonly messages: ReadonlyArray<string>
}

export interface Sending {
  readonly sender?: Auth.UserID
  readonly messageId?: Session.MessageID
}

export interface SessionOptions {
  readonly environment?: Sandbox | false
  readonly models?: Models.Access
  readonly start?: StartOptions
  readonly agentId?: AgentSchema.ID
}

export const start = async (options: {
  readonly environments: ReadonlyArray<EnvironmentOptions>
  readonly tokenLifetime?: string
  readonly cellVars?: Readonly<Record<string, string>>
  readonly models?: Models.Access
  readonly ren?: "test" | "product"
}) => {
  const name = `ren_e2e_${crypto.randomUUID().replaceAll("-", "")}`
  const admin = new Bun.SQL(adminUrl)
  await admin.unsafe(`CREATE DATABASE "${name}"`)
  const database = new URL(adminUrl)
  database.pathname = `/${name}`
  const migrate = Bun.spawn(["bun", "run", "db", "migrate"], {
    cwd: path.join(root, "db"),
    env: { ...process.env, DATABASE_URL: database.href },
    stdout: "ignore",
    stderr: "inherit",
  })
  if ((await migrate.exited) !== 0) throw new Error("migrating the real-stack database failed")
  const direct = new Bun.SQL(database.href)
  const databaseRuntime = ManagedRuntime.make(
    Layer.mergeAll(Agent.layer, OrganizationSettings.layer, SpaceSettings.layer).pipe(
      Layer.provideMerge(Layer.mergeAll(Access.layer, ReferenceCheck.layerNone)),
      Layer.provideMerge(Database.layer),
      Layer.provideMerge(PgClient.layer({ url: Redacted.make(database.href) })),
    ),
  )
  const owner = await databaseRuntime.runPromise(Seed.owner())
  await direct`UPDATE space SET brain_scope = 'session' WHERE id = ${owner.spaceId}`
  await databaseRuntime.runPromise(
    Effect.gen(function* () {
      if (options.ren !== "product")
        return yield* Seed.ren({
          instructions:
            "This is an automated test. Keep every answer under 40 words. Use at most four tool calls per turn. Never ask questions.",
        })
      const defaults = yield* RenFiles.read()
      const database = yield* Database.Service
      yield* database.transaction((transaction) =>
        RenSettings.apply(transaction, {
          ...defaults,
          // oxlint-disable-next-line ren/no-comments -- The product's default model is on the inference service's endpoint, which this stack does not serve; Seed.ren's stub model keeps scripted turns working, and a live session names its own model.
          settings: { ...defaults.settings, model: { endpointId: "stub", modelId: "stub-model" } },
        }),
      )
    }),
  )

  const provider = await ModelProvider.start()
  const baseUrl = `${new URL(provider.url).origin}/v1`
  const grants: { -readonly [K in keyof ChaosModels.Grants]: ChaosModels.Grants[K] } = {
    fallback: options.models ?? Shared.access({ stub: Shared.apiKey(`real-${crypto.randomUUID()}`) }, baseUrl),
    brains: {},
  }
  const modelsFile = path.join(os.tmpdir(), `${name}-models.json`)
  await ChaosModels.write(modelsFile, grants)

  const sandboxes = await Promise.all(
    options.environments.map(async (environment) => {
      const environmentTemplateId = MachineTemplate.ID.create()
      const container = await ExecutorAdapter.dockerContainer({ label: `real-${environment.label}` })
      const state = { generation: 1, proxy: await FaultProxy.make(container.url()) }
      const retired: Array<FaultProxy.Instance> = []
      return { environment, environmentTemplateId, container, state, retired }
    }),
  )
  const environmentsFile = path.join(os.tmpdir(), `${name}-environments.json`)
  const writeEnvironments = () =>
    Bun.write(
      environmentsFile,
      JSON.stringify(
        Object.fromEntries(
          sandboxes.map((sandbox) => [
            sandbox.environmentTemplateId,
            { url: sandbox.state.proxy.url, generation: sandbox.state.generation },
          ]),
        ),
      ),
    )
  await writeEnvironments()
  await databaseRuntime.runPromise(
    Database.Service.use((service) =>
      service.db
        .insert(Database.Schema.environment_template)
        .values(
          sandboxes.map((sandbox) => ({
            id: sandbox.environmentTemplateId,
            organization_id: owner.organizationId,
            name: sandbox.environment.label,
            provider: ChaosHands.providerId,
            config: { environmentTemplateId: sandbox.environmentTemplateId },
            sessions_per_environment: MachineTemplate.maximumSessionsPerEnvironment,
          })),
        )
        .pipe(
          Effect.andThen(
            service.db.insert(Database.Schema.environment).values(
              sandboxes.map((sandbox) => ({
                id: sandbox.container.environmentId,
                environment_template_id: sandbox.environmentTemplateId,
                space_id: owner.spaceId,
                target: targetOf(sandbox.environmentTemplateId),
              })),
            ),
          ),
        ),
    ),
  )

  const serverPort = await freePort()
  const renProxy = await FaultProxy.make(`http://127.0.0.1:${serverPort}`)
  const brainKey = await Effect.runPromise(Signature.generate("chaos"))
  const cell = await Wrangler.make({
    ...Shared.vars(baseUrl),
    BRAIN_PUBLIC_KEYS: Schema.encodeSync(Signature.PublicKeys)([brainKey.publicKey]),
    REN_URL: renProxy.url,
    ...options.cellVars,
  })
  const forgetCell = Process.onInterrupt(cell.crash)
  // oxlint-disable-next-line ren/no-comments -- Ren's server reaches the cell through this proxy, so a case can drop or count its pushes (POST /ren/pull).
  const cellProxy = await FaultProxy.make(cell.url)

  const keys = {
    BRAIN_KEYS: JSON.stringify([encodedKey(brainKey.privateKey)]),
    REN_URL: renProxy.url,
    SANDBOX_PROVIDER: "cell",
    ENVIRONMENT_KEYS: JSON.stringify([encodedKey(TestHand.keys.privateKey)]),
    ...(options.tokenLifetime && { ENVIRONMENT_TOKEN_LIFETIME: options.tokenLifetime }),
  }
  const server = { child: undefined as Bun.Subprocess | undefined, log: "" }
  const startServer = async () => {
    const child = Bun.spawn(["bun", "run", path.join(import.meta.dir, "server-main.ts")], {
      cwd: path.join(root, "e2e"),
      env: {
        ...process.env,
        ...keys,
        NODE_ENV: "test",
        PORT: String(serverPort),
        DATABASE_URL: database.href,
        BETTER_AUTH_SECRET: "e2e-secret-do-not-use-in-production",
        ...TestDrives.config,
        BETTER_AUTH_URL: `http://127.0.0.1:${serverPort}`,
        TRUSTED_ORIGINS: `http://127.0.0.1:${serverPort}`,
        APP_URL: `http://127.0.0.1:${serverPort}`,
        GOOGLE_CLIENT_ID: "e2e-google-client-id",
        GOOGLE_CLIENT_SECRET: "e2e-google-client-secret",
        SIGNUP_MX_CHECK: "false",
        CELL_URL: cellProxy.url,
        [ChaosHands.fileVariable]: environmentsFile,
        [ChaosModels.fileVariable]: modelsFile,
      },
      stdout: "pipe",
      stderr: "pipe",
    })
    server.child = child
    for (const stream of [child.stdout, child.stderr])
      void (async () => {
        for await (const chunk of stream) server.log += new TextDecoder().decode(chunk)
      })()
    await Wait.until("the Ren server to answer /health", 60_000, async () => {
      if (child.exitCode !== null) throw new Error(`the Ren server exited with ${child.exitCode}:\n${server.log}`)
      const response = await fetch(`http://127.0.0.1:${serverPort}/health`).catch(() => undefined)
      return response?.ok ? true : undefined
    })
  }
  const stopServer = async () => {
    server.child?.kill("SIGKILL")
    await server.child?.exited
    server.child = undefined
  }
  const forgetServer = Process.onInterrupt(stopServer)
  await startServer()

  const databaseContext = await databaseRuntime.runPromise(Effect.context<Database.Service>())
  const coreRuntime = ManagedRuntime.make(
    Layer.fresh(SessionRunner.layer).pipe(
      Layer.provideMerge(BrainRegistry.layer),
      Layer.provideMerge(
        Layer.fresh(Brains.layer).pipe(
          Layer.provide(CredentialEnv.layerNone),
          Layer.provide(Billing.layerNone),
          Layer.provide(BrainHost.layerCell),
          Layer.provide(DurableRunner.layerMemory),
          Layer.provide([BrainClient.layer.pipe(Layer.provide(Signer.layerLocal)), Settings.layer]),
          Layer.provide(ChaosModels.layer),
          Layer.provide(
            Hands.layer
              .pipe(
                Layer.provide([
                  SandboxEgress.layerNone,
                  MachineNetwork.layerNone,
                  Bundles.layer,
                  DurableRunner.layerMemory,
                ]),
              )
              .pipe(Layer.provide([Signer.layerLocal, FetchHttpClient.layer]))
              .pipe(Layer.provide(HandProvider.layer(ChaosHands.providers))),
          ),
          Layer.provide(BrainProvider.layer([])),
          Layer.provide(Drives.layer.pipe(Layer.provide(Access.layer))),
          Layer.provide(FetchHttpClient.layer),
          Layer.provide(
            ConfigProvider.layer(
              ConfigProvider.fromUnknown({
                ...keys,
                ...TestDrives.config,
                CELL_URL: cell.url,
                [ChaosHands.fileVariable]: environmentsFile,
                [ChaosModels.fileVariable]: modelsFile,
              }),
            ),
          ),
        ),
      ),
      Layer.provide(Layer.succeedContext(databaseContext)),
    ),
  )
  const core = <A, E>(effect: Effect.Effect<A, E, Brains.Service | SessionRunner.Service>) =>
    coreRuntime.runPromise(effect)
  const replaceContainer = async (entry: (typeof sandboxes)[number]) => {
    const environmentId = Hand.ID.create()
    await entry.container.replace(environmentId)
    await direct`DELETE FROM environment WHERE environment_template_id = ${entry.environmentTemplateId} AND binding IS NULL`
    await direct`INSERT INTO environment (id, environment_template_id, space_id, target) VALUES (${environmentId}, ${entry.environmentTemplateId}, ${owner.spaceId}, ${JSON.stringify(targetOf(entry.environmentTemplateId))})`
  }
  const remote = (sessionId: Session.ID) =>
    databaseRuntime.runPromise(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        const session = Schema.decodeUnknownSync(Schema.Array(Schema.Struct({ title: Schema.NullOr(Schema.String) })))(
          yield* sql`select title from opencode_session where session_id = ${sessionId}`,
        )
        const messages = Schema.decodeUnknownSync(
          Schema.Array(Schema.Struct({ id: Schema.String, type: Schema.String })),
        )(yield* sql`select id, type from opencode_message where session_id = ${sessionId}`)
        return { title: session.at(0)?.title ?? null, messages }
      }),
    )
  const sandbox = (entry: (typeof sandboxes)[number]): Sandbox => ({
    environmentTemplateId: entry.environmentTemplateId,
    container: entry.container,
    proxy: () => entry.state.proxy,
    generation: () => entry.state.generation,
    folder: (sessionId) => `/workspace/${sessionId}`,
    retarget: () => entry.state.proxy.target(entry.container.url()),
    replaceAtNewUrl: async () => {
      await replaceContainer(entry)
      entry.state.proxy.partition(true)
      entry.state.proxy.cutAll()
      entry.retired.push(entry.state.proxy)
      entry.state.proxy = await FaultProxy.make(entry.container.url())
      entry.state.generation += 1
      await writeEnvironments()
      await stopServer()
      await startServer()
    },
    replaceAtSameUrl: async () => {
      await replaceContainer(entry)
      entry.state.proxy.target(entry.container.url())
      entry.state.generation += 1
      await writeEnvironments()
      await stopServer()
      await startServer()
    },
  })

  let creating: Promise<unknown> = Promise.resolve()
  const session = async (sessionOptions: SessionOptions = {}) => {
    const sessionId = Session.ID.create()
    const brainId = Brain.ofSession(sessionId)
    if (sessionOptions.models) {
      grants.brains = { ...grants.brains, [brainId]: sessionOptions.models }
      await ChaosModels.write(modelsFile, grants)
    }
    const environment = sessionOptions.environment === false ? undefined : (sessionOptions.environment ?? first)
    const hand: Space.Hand = environment
      ? { placement: "remote", environmentTemplateId: environment.environmentTemplateId }
      : Space.defaultHand
    const input = (startOptions: StartOptions = {}): Omit<SessionSchema.StartInput, "hand"> => ({
      sessionId,
      harness: "opencode",
      interactive: startOptions.interactive ?? false,
      ...(startOptions.model && { model: startOptions.model }),
    })
    const startSession = (startOptions?: StartOptions) =>
      core(
        Brains.Service.use((brain) =>
          brain.start(
            { ...input(startOptions), hand: startOptions?.withoutEnvironment ? Space.defaultHand : hand },
            { ...owner, brainId },
          ),
        ),
      )
    // oxlint-disable-next-line ren/no-comments -- A chat takes the hand of its space at creation, so the space has this session's hand while it is created; one creation at a time.
    const created = creating
      .then(
        () =>
          direct`UPDATE space SET hand_placement = ${hand.placement}, environment_template_id = ${hand.placement === "remote" ? hand.environmentTemplateId : null} WHERE id = ${owner.spaceId}`,
      )
      .then(() =>
        core(
          SessionRunner.Service.use((sessions) =>
            sessions.create(owner, input(sessionOptions.start), {
              ...(sessionOptions.agentId && { agentId: sessionOptions.agentId }),
            }),
          ),
        ),
      )
    creating = created.catch(() => undefined)
    await created
    const access = await Wait.until(`the brain of ${sessionId} to be ready`, 120_000, async () => {
      const found = await core(
        Brains.Service.use((brain) => brain.access(sessionId, { userId: owner.createdBy, memberId: owner.memberId })),
      )
      if (found.status === "failed") throw new Error(`the brain of ${sessionId} failed: ${found.reason}`)
      return found.status === "ready" ? found : undefined
    })
    // oxlint-disable-next-line ren/no-comments -- A client token reaches only the Chat API (cell/src/entry.ts:49), so the test reads OpenCode as Ren does: with a server token for the same brain and generation.
    const claims = Option.getOrThrow(await Effect.runPromise(BrainToken.verify([brainKey.publicKey], access.token)))
    const serverToken = await Effect.runPromise(
      BrainToken.sign(brainKey.privateKey, { scope: "server", brain: brainId, gen: claims.gen, exp: claims.exp }),
    )
    const opencode = OpenCode.make({
      baseUrl: access.url,
      headers: { authorization: TestToken.basic(serverToken, "ren") },
    })
    const chat = Ren.make({ baseUrl: access.url, headers: { authorization: TestToken.basic(access.token) } })
    const send = (text: string, sendOptions: Sending = {}) =>
      core(
        SessionRunner.Service.use((sessions) =>
          sessions.send({
            sessionId,
            messageId: sendOptions.messageId ?? Session.MessageID.create(),
            prompt: { text },
            delivery: "steer",
            sender: sendOptions.sender
              ? { userId: sendOptions.sender }
              : { userId: owner.createdBy, memberId: owner.memberId },
          }),
        ),
      )
    const messages = () => SessionDriver.messages(opencode, sessionId)
    // oxlint-disable-next-line ren/no-comments -- A client token reaches only the Chat API, so the wait reads the Chat API's status.
    const idle = (ms: number) =>
      Wait.until(`session ${sessionId} to settle`, ms, async () =>
        (await chat.session.status())[sessionId]?.type === "busy" ? undefined : true,
      )
    const rows = (read: { readonly messages: ReadonlyArray<{ readonly id: string; readonly type: string }> }) =>
      read.messages.map((message) => `${message.id} ${message.type}`).toSorted()
    const local = async (): Promise<Local> => ({
      title: (await opencode.session.get({ sessionID: sessionId })).title ?? null,
      messages: rows({ messages: await messages() }),
    })
    return {
      sessionId,
      opencode,
      chat,
      start: startSession,
      send,
      messages,
      settled: async (ms = 60_000) => {
        await idle(ms)
        return messages()
      },
      // oxlint-disable-next-line ren/no-comments -- Right after a send the chat can still be idle, so a wait for idle alone can return before the turn starts; this waits for an answer after the message.
      ask: async (text: string, sendOptions: Omit<Sending, "messageId"> = {}, ms = 180_000) => {
        const id = Session.MessageID.create()
        await send(text, { ...sendOptions, messageId: id })
        return Wait.until(`an answer to ${id} in session ${sessionId}`, ms, async () => {
          const busy = (await chat.session.status())[sessionId]?.type === "busy"
          const read = busy ? [] : await messages()
          const at = read.findIndex((message) => message.id === id)
          return at >= 0 && read.slice(at + 1).some((message) => message.type === "assistant") ? read : undefined
        })
      },
      idle,
      turn: async (steps: ReadonlyArray<ModelProvider.Step>, text = "work", sendOptions: Sending = {}) => {
        const script = provider.script(steps)
        await send(`${text} ${script.marker}`, sendOptions)
        return script
      },
      tool: async (name: string, input: unknown, ms = 120_000) => {
        const script = provider.script([ModelProvider.tool(name, input), ModelProvider.text("ok")])
        await send(`work ${script.marker}`)
        const result = (await script.called(2, ms)).toolResults
        await idle(60_000)
        return result
      },
      local,
      synced: async (expected?: Local, ms = 60_000) => {
        const target = expected ?? (await local())
        return Wait.until(`Postgres to match session ${sessionId} in the cell`, ms, async () => {
          const read = await remote(sessionId)
          const found = { title: read.title, messages: rows(read) }
          return Bun.deepEquals(found, target) ? found : undefined
        })
      },
    }
  }

  const all = sandboxes.map(sandbox)
  const [first] = all
  if (!first) throw new Error("the real stack needs at least one environment")

  return {
    owner,
    run: <A, E>(effect: Effect.Effect<A, E, ManagedRuntime.ManagedRuntime.Services<typeof databaseRuntime>>) =>
      databaseRuntime.runPromise(effect),
    sandboxes: all,
    sandbox: (label: string) => {
      const found = all.find((_, index) => sandboxes[index]?.environment.label === label)
      if (!found) throw new Error(`no environment ${label}`)
      return found
    },
    provider,
    changeModels: async (change: (access: Models.Access) => Models.Access) => {
      grants.fallback = change(grants.fallback)
      await ChaosModels.write(modelsFile, grants)
    },
    cell,
    cellProxy,
    renProxy,
    sql: direct,
    session,
    issued: () => renProxy.count(/^POST \/host\/sessions\/[^/]+\/environment\/access$/),
    serverLog: () => server.log,
    restartServer: async () => {
      await stopServer()
      await startServer()
    },
    stopServer,
    startServer,
    restartCell: async () => {
      await cell.crash()
      await cell.start()
    },
    loseCellStorage: cell.loseStorage,
    dispose: async () => {
      const logs = path.resolve(
        import.meta.dir,
        "../../.runs",
        `real-stack-${new Date().toISOString().replaceAll(/[:.]/g, "-")}`,
      )
      await Bun.write(path.join(logs, "cell.log"), await cell.logs())
      await Bun.write(path.join(logs, "server.log"), server.log)
      forgetCell()
      forgetServer()
      await stopServer()
      await cell.dispose()
      await Promise.all(
        sandboxes.map((entry) =>
          Promise.all([
            entry.state.proxy.stop(),
            ...entry.retired.map((proxy) => proxy.stop()),
            entry.container.dispose(),
          ]),
        ),
      )
      await Promise.all([renProxy.stop(), cellProxy.stop(), provider.stop()])
      await coreRuntime.dispose()
      await databaseRuntime.dispose()
      await direct.close()
      await admin.unsafe(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`)
      await admin.close()
    },
  }
}

export type Instance = Awaited<ReturnType<typeof start>>
export type Driver = Awaited<ReturnType<Instance["session"]>>

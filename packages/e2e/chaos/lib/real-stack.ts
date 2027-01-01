export * as RealStack from "./real-stack.js"

import { MachineEgress } from "@ren/core/machine-egress"
import { MachineNetwork } from "@ren/core/machine-network"
import { Bundles } from "@ren/core/bundles"
import { PgClient } from "@effect/sql-pg"
import { OpenCode } from "@opencode/client"
import { Ren } from "@ren/client/chat"
import { BrainToken } from "@ren/brain-api/brain-token"
import { Signature } from "@ren/schema/signature"
import { Shared, TestToken, Wrangler } from "@ren/brain/testing"
import { BrainClient } from "@ren/core/brain-client"
import { BrainRegistry } from "@ren/core/brain-registry"
import { Settings } from "@ren/core/settings"
import { Brain } from "@ren/schema/brain"
import { Access } from "@ren/core/access"
import { Agent } from "@ren/core/agent"
import { BrainHost } from "@ren/core/brain-host"
import { Cloudflare } from "@ren/core/machine-provider/cloudflare"
import { Machines } from "@ren/core/machines"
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
import { EgressHarness } from "@ren/server/testing"
import { Machine } from "@ren/schema/machine"
import { MachineTemplate } from "@ren/schema/machine-template"
import type { Agent as AgentSchema } from "@ren/schema/agent"
import type { Auth } from "@ren/schema/auth"
import type { Session as SessionSchema } from "@ren/schema/session"
import type { SessionHand } from "@ren/schema/session-hand"
import { ConfigProvider, Effect, Layer, ManagedRuntime, Option, Redacted, Schema } from "effect"
import { FetchHttpClient } from "effect/http"
import { SqlClient } from "effect/sql"
import os from "node:os"
import path from "node:path"
import { ExecutorAdapter } from "./adapters/executor.js"
import { SessionDriver } from "./drivers/session.js"
import { Link } from "./faults/link.js"
import { FaultProxy } from "./faults/proxy.js"
import { LaneDatabase } from "./lane-database.js"
import { Owned } from "./owned.js"
import { ChaosHands } from "./provider/hands.js"
import { ChaosModels } from "./provider/models.js"
import { ModelProvider } from "./provider/model.js"
import { Wait } from "./wait.js"
import { Signer } from "@ren/core/signer"
import { CredentialEnv } from "@ren/core/credential-env"
import { Drives } from "@ren/core/drives"

const root = path.resolve(import.meta.dir, "../../..")

const encodedKey = (key: Signature.PrivateKey) => ({
  id: key.id,
  key: Schema.encodeSync(Schema.Uint8ArrayFromBase64Url)(key.key),
})

// oxlint-disable-next-line ren/no-comments -- The version a chat of the space targets (SpaceCompute): a container is that chat's machine only with the same version and space.
const targetOf = (environmentTemplateId: MachineTemplate.ID): Machine.OldVersion => ({
  environmentTemplateId,
  image: null,
  config: { environmentTemplateId },
  system: null,
})

interface HandOptions {
  readonly label: string
}

interface Sandbox {
  readonly environmentTemplateId: MachineTemplate.ID
  readonly container: ExecutorAdapter.Container
  readonly proxy: () => FaultProxy.Instance
  readonly link: () => Link.Instance
  readonly generation: () => number
  readonly folder: (sessionId: Session.ID) => string
  readonly retarget: () => void
  readonly replaceAtNewUrl: () => Promise<void>
  readonly replaceAtSameUrl: () => Promise<void>
}

interface StartOptions extends Omit<SessionDriver.StartOptions, "hand"> {}

interface Local {
  readonly title: string | null
  readonly messages: ReadonlyArray<string>
}

interface Sending {
  readonly sender?: Auth.UserID
  readonly messageId?: Session.MessageID
}

interface SessionOptions {
  readonly hand?: Sandbox | false
  readonly models?: Models.Access
  readonly start?: StartOptions
  readonly agentId?: AgentSchema.ID
}

interface Options {
  readonly hands: ReadonlyArray<HandOptions>
  readonly tokenLifetime?: string
  readonly brainVars?: Readonly<Record<string, string>>
  readonly models?: Models.Access
  readonly databaseUrl?: string
}

export const start = (options: Options) => Owned.start((owned) => build(owned, options))

const build = async (owned: AsyncDisposableStack, options: Options) => {
  const { name, database } = await LaneDatabase.create(owned, options.databaseUrl ?? process.env.DATABASE_URL)
  const direct = new Bun.SQL(database.href)
  owned.defer(() => direct.close())
  const databaseRuntime = ManagedRuntime.make(
    Layer.mergeAll(Agent.layer, OrganizationSettings.layer, SpaceSettings.layer).pipe(
      Layer.provideMerge(Layer.mergeAll(Access.layer, ReferenceCheck.layerNone)),
      Layer.provideMerge(Database.layer),
      Layer.provideMerge(PgClient.layer({ url: Redacted.make(database.href) })),
    ),
  )
  owned.defer(() => databaseRuntime.dispose())
  const owner = await databaseRuntime.runPromise(Seed.owner())
  await direct`UPDATE space SET brain_scope = 'session' WHERE id = ${owner.spaceId}`
  await databaseRuntime.runPromise(
    Seed.ren({
      instructions:
        "This is an automated test. Keep every answer under 40 words. Use at most four tool calls per turn. Never ask questions.",
    }),
  )

  const provider = await ModelProvider.start()
  owned.defer(provider.stop)
  const baseUrl = `${new URL(provider.url).origin}/v1`
  const grants: { -readonly [K in keyof ChaosModels.Grants]: ChaosModels.Grants[K] } = {
    fallback: options.models ?? Shared.access({ stub: Shared.apiKey(`real-${crypto.randomUUID()}`) }, baseUrl),
    brains: {},
  }
  const modelsFile = path.join(os.tmpdir(), `${name}-models.json`)
  await ChaosModels.write(modelsFile, grants)
  owned.defer(() => Bun.file(modelsFile).delete())

  const sandboxes = await Array.fromAsync(options.hands, async (hand) => {
    const environmentTemplateId = MachineTemplate.ID.create()
    const container = await ExecutorAdapter.dockerContainer({ label: `real-${hand.label}` })
    owned.defer(container.dispose)
    const proxy = await FaultProxy.make(container.url())
    owned.defer(proxy.stop)
    const state = { proxy, link: await Link.make(proxy.url) }
    owned.defer(state.link.stop)
    return { hand, environmentTemplateId, container, state }
  })
  const handsFile = path.join(os.tmpdir(), `${name}-hands.json`)
  const writeEnvironments = () =>
    Bun.write(
      handsFile,
      JSON.stringify(
        Object.fromEntries(
          sandboxes.map((sandbox) => [
            sandbox.environmentTemplateId,
            { url: sandbox.state.link.url, generation: sandbox.container.generation },
          ]),
        ),
      ),
    )
  await writeEnvironments()
  owned.defer(() => Bun.file(handsFile).delete())
  await databaseRuntime.runPromise(
    Database.Service.use((service) =>
      service.db
        .insert(Database.Schema.machine_template)
        .values(
          sandboxes.map((sandbox) => ({
            id: sandbox.environmentTemplateId,
            organization_id: owner.organizationId,
            name: sandbox.hand.label,
            provider: ChaosHands.providerId,
            config: { environmentTemplateId: sandbox.environmentTemplateId },
            sessions_per_machine: MachineTemplate.maximumSessionsPerMachine,
          })),
        )
        .pipe(
          Effect.andThen(
            service.db.insert(Database.Schema.machine).values(
              sandboxes.map((sandbox) => ({
                id: sandbox.container.machineId,
                kind: "hand" as const,
                provider: ChaosHands.providerId,
                organization_id: owner.organizationId,
                template_id: sandbox.environmentTemplateId,
                space_id: owner.spaceId,
                target: Machine.versionOf(targetOf(sandbox.environmentTemplateId)),
              })),
            ),
          ),
        ),
    ),
  )

  const serverPort = EgressHarness.freePort()
  const renProxy = await FaultProxy.make(`http://127.0.0.1:${serverPort}`)
  owned.defer(renProxy.stop)
  const renLink = await Link.make(renProxy.url)
  owned.defer(renLink.stop)
  const brainKey = await Effect.runPromise(Signature.generate("chaos"))
  const worker = await Wrangler.make({
    ...Shared.vars(baseUrl),
    BRAIN_PUBLIC_KEYS: Schema.encodeSync(Signature.PublicKeys)([brainKey.publicKey]),
    REN_URL: renLink.url,
    ...options.brainVars,
  })
  owned.defer(worker.dispose)
  // oxlint-disable-next-line ren/no-comments -- Ren's server reaches the brain through this proxy, so a case can drop or count its pushes (POST /ren/pull).
  const brainProxy = await FaultProxy.make(worker.url)
  owned.defer(brainProxy.stop)
  const brainLink = await Link.make(brainProxy.url)
  owned.defer(brainLink.stop)

  const keys = {
    BRAIN_KEYS: JSON.stringify([encodedKey(brainKey.privateKey)]),
    REN_URL: renLink.url,
    SANDBOX_PROVIDER: "cell",
    ENVIRONMENT_KEYS: JSON.stringify([encodedKey(TestHand.keys.privateKey)]),
    ...(options.tokenLifetime && { ENVIRONMENT_TOKEN_LIFETIME: options.tokenLifetime }),
  }
  const server = { child: undefined as Bun.Subprocess | undefined, log: "" }
  const startServer = async () => {
    const child = Bun.spawn(["bun", "run", path.join(import.meta.dir, "server-main.ts")], {
      cwd: path.join(root, "e2e"),
      env: {
        PATH: process.env.PATH,
        TMPDIR: os.tmpdir(),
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
        CELL_URL: brainLink.url,
        [ChaosHands.fileVariable]: handsFile,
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
      if (child.exitCode !== null) throw new Error(`the Ren server exited with ${child.exitCode}`)
      const response = await fetch(`http://127.0.0.1:${serverPort}/health`).catch(() => undefined)
      return response?.ok ? true : undefined
    })
  }
  const stopServer = async () => {
    server.child?.kill("SIGKILL")
    await server.child?.exited
    server.child = undefined
  }
  owned.defer(stopServer)
  await startServer()

  const databaseContext = await databaseRuntime.runPromise(Effect.context<Database.Service>())
  const coreRuntime = ManagedRuntime.make(
    Layer.fresh(SessionRunner.layer).pipe(
      Layer.provideMerge(BrainRegistry.layer),
      Layer.provideMerge(
        Layer.fresh(Brains.layer).pipe(
          Layer.provide(CredentialEnv.layerNone),
          Layer.provide(Billing.layerNone),
          Layer.provideMerge(BrainHost.layerCloudflare.pipe(Layer.provide(MachineEgress.layerNone))),
          Layer.provide(DurableRunner.layerMemory),
          Layer.provide([BrainClient.layer.pipe(Layer.provide(Signer.layerLocal)), Settings.layer]),
          Layer.provide(ChaosModels.layer),
          Layer.provide(
            Hands.layer
              .pipe(
                Layer.provide([
                  MachineEgress.layerNone,
                  MachineNetwork.layerNone,
                  Bundles.layer,
                  DurableRunner.layerMemory,
                ]),
              )
              .pipe(Layer.provide([Signer.layerLocal, FetchHttpClient.layer]))
              .pipe(Layer.provide(Machines.layer(ChaosHands.providers))),
          ),
          Layer.provideMerge(
            Machines.layer([Cloudflare.provider]).pipe(
              Layer.provide(BrainClient.layer.pipe(Layer.provide([Signer.layerLocal, FetchHttpClient.layer]))),
            ),
          ),
          Layer.provide(Drives.layer.pipe(Layer.provide(Access.layer))),
          Layer.provide(FetchHttpClient.layer),
          Layer.provide(
            ConfigProvider.layer(
              ConfigProvider.fromUnknown({
                ...keys,
                ...TestDrives.config,
                CELL_URL: worker.url,
                [ChaosHands.fileVariable]: handsFile,
                [ChaosModels.fileVariable]: modelsFile,
              }),
            ),
          ),
        ),
      ),
      Layer.provide(Layer.succeedContext(databaseContext)),
    ),
  )
  owned.defer(() => coreRuntime.dispose())
  const core = <A, E>(effect: Effect.Effect<A, E, Brains.Service | SessionRunner.Service>) =>
    coreRuntime.runPromise(effect)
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
    link: () => entry.state.link,
    generation: () => entry.container.generation,
    folder: (sessionId) => `/workspace/${sessionId}`,
    retarget: () => entry.state.proxy.target(entry.container.url()),
    replaceAtNewUrl: async () => {
      await entry.container.replace()
      entry.state.proxy.partition(true)
      entry.state.proxy.cutAll()
      entry.state.proxy = await FaultProxy.make(entry.container.url())
      owned.defer(entry.state.proxy.stop)
      entry.state.link = await Link.make(entry.state.proxy.url)
      owned.defer(entry.state.link.stop)
      await writeEnvironments()
      await stopServer()
      await startServer()
    },
    replaceAtSameUrl: async () => {
      await entry.container.replace()
      entry.state.proxy.target(entry.container.url())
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
    const chosen = sessionOptions.hand === false ? undefined : (sessionOptions.hand ?? first)
    const hand: SessionHand.Choice = chosen
      ? { placement: "remote", machineTemplateId: chosen.environmentTemplateId }
      : { placement: "colocated" }
    const input = (startOptions: StartOptions = {}): SessionSchema.StartInput => ({
      sessionId,
      harness: "opencode",
      interactive: startOptions.interactive ?? false,
      ...(startOptions.model && { model: startOptions.model }),
    })
    const startSession = (startOptions?: StartOptions) =>
      core(Brains.Service.use((brain) => brain.start(input(startOptions), { ...owner, brainId })))
    // oxlint-disable-next-line ren/no-comments -- A chat takes the hand of its space at creation, so the space has this session's hand while it is created; one creation at a time.
    const created = creating
      .then(
        () =>
          direct`UPDATE space SET hand_placement = ${hand.placement}, hand_template_id = ${hand.placement === "remote" ? hand.machineTemplateId : null} WHERE id = ${owner.spaceId}`,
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
    // oxlint-disable-next-line ren/no-comments -- A client token reaches only the Chat API (brain/src/entry.ts:49), so the test reads OpenCode as Ren does: with a Ren token for the same brain and generation.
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
      ask: async (text: string, ms = 180_000) => {
        const id = Session.MessageID.create()
        await send(text, { messageId: id })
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
        return Wait.until(`Postgres to match session ${sessionId} in the brain`, ms, async () => {
          const read = await remote(sessionId)
          const found = { title: read.title, messages: rows(read) }
          return Bun.deepEquals(found, target) ? found : undefined
        })
      },
    }
  }

  const all = sandboxes.map(sandbox)
  const [first] = all
  if (!first) throw new Error("the real stack needs at least one hand")

  owned.defer(async () => {
    const logs = path.resolve(import.meta.dir, "../../.runs", `real-stack-${name}`)
    await Bun.write(path.join(logs, "brain.log"), await worker.logs())
    await Bun.write(path.join(logs, "server.log"), server.log)
  })

  return {
    owner,
    run: <A, E>(effect: Effect.Effect<A, E, ManagedRuntime.ManagedRuntime.Services<typeof databaseRuntime>>) =>
      databaseRuntime.runPromise(effect),
    sandboxes: all,
    sandbox: (label: string) => {
      const found = all.find((_, index) => sandboxes[index]?.hand.label === label)
      if (!found) throw new Error(`no hand ${label}`)
      return found
    },
    provider,
    changeModels: async (change: (access: Models.Access) => Models.Access) => {
      grants.fallback = change(grants.fallback)
      await ChaosModels.write(modelsFile, grants)
    },
    worker,
    brainProxy,
    brainLink,
    renProxy,
    renLink,
    sql: direct,
    session,
    issued: () => renProxy.count(/^POST \/host\/sessions\/[^/]+\/hand\/access$/),
    serverLog: () => server.log,
    restartServer: async () => {
      await stopServer()
      await startServer()
    },
    stopServer,
    startServer,
    restartBrain: async () => {
      await worker.crash()
      await worker.start()
    },
    loseBrainStorage: worker.loseStorage,
  }
}

export type Instance = Awaited<ReturnType<typeof start>>
export type Driver = Awaited<ReturnType<Instance["session"]>>

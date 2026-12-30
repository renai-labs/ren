export * as ProcessStack from "./process-stack.js"

import { PgClient } from "@effect/sql-pg"
import { StubModel } from "@ren/brain/testing"
import { Seed, TestDrives } from "@ren/core/testing"
import { Database } from "@ren/db/database"
import { TestHand } from "@ren/executor/testing"
import { HandToken } from "@ren/hand-api/hand-token"
import { brainTokenHeader } from "@ren/brain-api/brain-api"
import { BrainToken } from "@ren/brain-api/brain-token"
import { Auth } from "@ren/schema/auth"
import { Brain } from "@ren/schema/brain"
import { Machine } from "@ren/schema/machine"
import { Session } from "@ren/schema/session"
import { SessionHand } from "@ren/schema/session-hand"
import { SessionMessage } from "@ren/schema/session/message"
import { Shell } from "@ren/schema/shell"
import { Signature } from "@ren/schema/signature"
import { EgressHarness } from "@ren/server/testing"
import { Effect, Layer, Redacted, Schema } from "effect"
import { mkdtemp, realpath, rm } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { StandInInference } from "../../script/inference.js"
import { Link } from "./faults/link.js"
import { FaultProxy } from "./faults/proxy.js"
import { LaneDatabase } from "./lane-database.js"
import { Owned } from "./owned.js"
import { Process } from "./process.js"
import { ModelProvider } from "./provider/model.js"
import { Wait } from "./wait.js"

export const root = path.resolve(import.meta.dir, "../../../..")

const model = { providerID: "ren", id: "stub/stub-model" }

export interface Entries {
  readonly server: string
  readonly brain: string
  readonly hand: string
}

const brainSource = "packages/brain/src/process/main.ts"

const Entrypoints = Schema.Struct({ brain: Schema.String, executor: Schema.String })

// oxlint-disable-next-line ren/no-comments -- A folder with the code of any version names its own programs of a machine.
export const entriesOf = async (folder: string): Promise<Entries> => {
  const [file] = await Array.fromAsync(new Bun.Glob("packages/*/machine/entrypoints.ts").scan({ cwd: folder }))
  if (!file) throw new Error(`${folder} names no program of a brain's machine`)
  // ast-grep-ignore: no-dynamic-import-path -- the folder is a checkout of another version, known only at run time
  const named: unknown = await import(path.join(folder, file))
  const entrypoints = Schema.decodeUnknownSync(Entrypoints)(named)
  // oxlint-disable-next-line ren/no-comments -- A bundle can start its brain from a file that only the bundle has. In a folder of the repository the brain starts from its source.
  const isInFolder = await Bun.file(path.join(folder, entrypoints.brain)).exists()
  return {
    server: path.join(folder, "packages/server/src/main.ts"),
    brain: path.join(folder, isInFolder ? entrypoints.brain : brainSource),
    hand: path.join(folder, entrypoints.executor),
  }
}

export const entries = await entriesOf(root)

const Access = Schema.Union([
  Schema.Struct({ status: Schema.Literal("ready"), url: Schema.String, token: Schema.String }),
  Schema.Struct({ status: Schema.Literals(["starting", "stopped"]) }),
  Schema.Struct({ status: Schema.Literal("failed"), reason: Schema.String }),
])

const Spaces = Schema.Struct({ items: Schema.NonEmptyArray(Schema.Struct({ id: Schema.String })) })

const Page = Schema.Struct({
  items: Schema.Array(
    Schema.StructWithRest(
      Schema.Struct({ id: Schema.String, type: Schema.String, outcome: Schema.optionalKey(Schema.String) }),
      [Schema.Record(Schema.String, Schema.Json)],
    ),
  ),
})

const Statuses = Schema.Record(Schema.String, Schema.Struct({ type: Schema.String }))
const Commit = Schema.fromJsonString(Schema.Struct({ seq: Schema.Int, ids: Schema.Array(Schema.String) }))

const Binding = Schema.Struct({ pid: Schema.Int, home: Schema.String, handPort: Schema.Int })

const Rows = Schema.NonEmptyArray(
  Schema.Struct({
    id: Brain.ID,
    machine_id: Machine.ID,
    old_id: Schema.NullOr(Schema.String),
    generation: Schema.Int,
    phase: Machine.Phase,
    url: Schema.NullOr(Schema.String),
    organization_id: Auth.OrganizationID,
    binding: Schema.NullOr(Binding),
  }),
)

const encodedKey = (key: Signature.PrivateKey) =>
  JSON.stringify([{ id: key.id, key: Schema.encodeSync(Schema.Uint8ArrayFromBase64Url)(key.key) }])

const decoded = async <A>(schema: Schema.Codec<A, unknown>, sent: Promise<Response>) => {
  const response = await sent
  const text = await response.text()
  if (!response.ok) throw new Error(`${new URL(response.url).pathname} answered ${response.status}: ${text}`)
  return Schema.decodeUnknownSync(Schema.fromJsonString(schema))(text || "null")
}

// oxlint-disable-next-line ren/no-comments -- The name of the test's own connections, so that a cut can leave them out.
const testConnection = "chaos-test"

const stateOf = (pid: number) =>
  Bun.spawnSync(["ps", "-o", "stat=", "-p", String(pid)])
    .stdout.toString()
    .trim()

const isGone = (pid: number) => ["", "Z"].includes(stateOf(pid).slice(0, 1))

const isStopped = (pid: number) => stateOf(pid).startsWith("T")

// oxlint-disable-next-line ren/no-comments -- What a call to a program gives: its status, or "silent" when the program does not answer.
const statusOf = (url: string, init: RequestInit) =>
  fetch(url, { ...init, signal: AbortSignal.timeout(2_000) }).then(
    async (response) => {
      await response.arrayBuffer()
      return response.status
    },
    () => "silent" as const,
  )

export interface Options {
  readonly databaseUrl?: string
  readonly entries?: Partial<Entries>
  readonly bootWithin?: string
  // oxlint-disable-next-line ren/no-comments -- More settings of the Ren server, such as the relay for people's computers.
  readonly env?: Readonly<Record<string, string>>
  readonly egress?: { readonly env: Readonly<Record<string, string>>; readonly host: string }
}

export const start = (options: Options = {}) => Owned.start((owned) => build(owned, options))

const build = async (owned: AsyncDisposableStack, options: Options) => {
  const run = { ...entries, ...options.entries }
  const { name, database } = await LaneDatabase.create(owned, options.databaseUrl)
  await Seed.ren().pipe(
    Effect.provide(Database.layer.pipe(Layer.provide(PgClient.layer({ url: Redacted.make(database.href) })))),
    Effect.runPromise,
  )
  const sql = new Bun.SQL(database.href, { connection: { application_name: testConnection } })
  owned.defer(() => Wait.deadline("close the lane's connection", 5_000, sql.close({ timeout: 1 })))

  const folder = await realpath(await mkdtemp(path.join(os.tmpdir(), "ren-chaos-stack-")))
  owned.defer(() => rm(folder, { recursive: true, force: true }))
  const ledger = path.join(folder, "ledger")
  const provider = await ModelProvider.start()
  owned.defer(provider.stop)
  const modelProxy = await FaultProxy.make(new URL(provider.url).origin)
  owned.defer(modelProxy.stop)
  const modelLink = await Link.make(modelProxy.url)
  owned.defer(modelLink.stop)
  const inference = StandInInference.start(modelProxy.url, { models: () => StubModel.defaultModels })
  owned.defer(inference.stop)
  const port = EgressHarness.freePort()
  const url = `http://127.0.0.1:${port}`
  const renProxy = await FaultProxy.make(url)
  owned.defer(renProxy.stop)
  // oxlint-disable-next-line ren/no-comments -- A brain calls the link, and the link the proxy: a cut or a silence is what the brain itself sees, and the proxy counts the calls that came through.
  const renLink = await Link.make(renProxy.url)
  owned.defer(renLink.stop)
  // oxlint-disable-next-line ren/no-comments -- The address that a person's browser and computer use. A cut here leaves the brains connected.
  const publicLink = await Link.make(url)
  owned.defer(publicLink.stop)
  const databaseLink = await Link.make(database.href)
  owned.defer(databaseLink.stop)
  const brainKey = await Effect.runPromise(Signature.generate("chaos"))
  const inferenceKey = await Effect.runPromise(Signature.generate("chaos-inference"))
  const seenByBrain = (address: string) =>
    options.egress ? address.replace("127.0.0.1", options.egress.host) : address
  const env = {
    ...options.egress?.env,
    PATH: process.env.PATH,
    HOME: folder,
    TMPDIR: os.tmpdir(),
    NODE_ENV: "test",
    PORT: String(port),
    DATABASE_URL: databaseLink.url,
    BETTER_AUTH_SECRET: "e2e-secret-do-not-use-in-production",
    ...TestDrives.config,
    BETTER_AUTH_URL: publicLink.url,
    TRUSTED_ORIGINS: `${url},${publicLink.url}`,
    APP_URL: publicLink.url,
    GOOGLE_CLIENT_ID: "e2e-google-client-id",
    GOOGLE_CLIENT_SECRET: "e2e-google-client-secret",
    SIGNUP_MX_CHECK: "false",
    SANDBOX_PROVIDER: "local",
    LOCAL_BRAIN_ROOT: path.join(folder, "machines"),
    LOCAL_BRAIN_OWNER: String(process.pid),
    ...(options.bootWithin && { BRAIN_BOOT_TIMEOUT: options.bootWithin }),
    LOCAL_BRAIN_ENTRY: run.brain,
    LOCAL_EXECUTOR_ENTRY: run.hand,
    REN_URL: seenByBrain(renLink.url),
    ENVIRONMENT_KEYS: encodedKey(TestHand.keys.privateKey),
    BRAIN_KEYS: encodedKey(brainKey.privateKey),
    REN_INFERENCE_URL: inference.url,
    REN_INFERENCE_KEYS: encodedKey(inferenceKey.privateKey),
    REN_INFERENCE_BRAIN_URL: seenByBrain(modelLink.url),
    ENVELOPE_KEYS: JSON.stringify([
      { id: "local:chaos", key: Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url") },
    ]),
    ...options.env,
  }

  const server = { child: undefined as Bun.Subprocess | undefined, log: "" }
  const stopServer = async () => {
    server.child?.kill("SIGKILL")
    await server.child?.exited
    server.child = undefined
  }
  const startServer = async () => {
    const child = Bun.spawn(["bun", "run", run.server], {
      cwd: folder,
      env,
      stdout: "pipe",
      stderr: "pipe",
    })
    server.child = child
    for (const stream of [child.stdout, child.stderr])
      void (async () => {
        const decoder = new TextDecoder()
        for await (const chunk of stream) server.log += decoder.decode(chunk, { stream: true })
      })()
    await Wait.until("the Ren server to answer /health", 60_000, async () => {
      if (child.exitCode !== null) throw new Error(`the Ren server exited with ${child.exitCode}`)
      return (await statusOf(`${url}/health`, {})) === 200 ? true : undefined
    })
  }
  const scan = { cwd: folder, dot: true }
  owned.defer(async () => {
    const bindings = await Array.fromAsync(new Bun.Glob("machines/*/.ren/sandbox.json").scan(scan), (file) =>
      Bun.file(path.join(folder, file)).json(),
    )
    for (const binding of Schema.decodeUnknownSync(Schema.Array(Binding))(bindings)) {
      if (isGone(binding.pid)) continue
      const command = Bun.spawnSync(["ps", "-o", "command=", "-p", String(binding.pid)]).stdout.toString()
      if (command.includes(folder)) Process.killTree(binding.pid)
    }
  })
  owned.defer(stopServer)
  await startServer()

  const post = (pathname: string, body: unknown, headers: Readonly<Record<string, string>> = {}, ms = 30_000) =>
    fetch(`${url}${pathname}`, {
      method: "POST",
      signal: AbortSignal.timeout(ms),
      headers: { "content-type": "application/json", origin: url, ...headers },
      body: JSON.stringify(body),
    })
  const email = `ada@chaos${name.slice(-12)}.com`
  const password = "correct horse battery"
  await post("/auth/sign-up/email", { name: "Ada Lovelace", email, password })
  const code = await Wait.until("the emailed code", 10_000, () => /\b(\d{6}) is your Ren/u.exec(server.log)?.[1])
  await post("/auth/email-otp/verify-email", { email, otp: code })
  const signedIn = await post("/auth/sign-in/email", { email, password })
  const login = { authorization: `Bearer ${signedIn.headers.get("set-auth-token") ?? ""}` }
  // oxlint-disable-next-line ren/no-comments -- What a page of Ren sends. Ren lets only a browser session approve a computer.
  const browser = {
    cookie: signedIn.headers
      .getSetCookie()
      .map((cookie) => cookie.split(";").at(0))
      .join("; "),
    origin: publicLink.url,
  }
  const listed = await decoded(Spaces, fetch(`${url}/spaces?page=1&pageSize=25`, { headers: login }))
  const spaceId = listed.items[0].id

  const machine = async () => {
    const rows: unknown = await sql`
      select b.id, b.machine_id, b.organization_id, m.old_id, m.generation, m.phase, m.url, m.binding
      from brain b join machine m on m.id = b.machine_id and m.kind = 'brain'
        and m.organization_id = b.organization_id and m.space_id = b.space_id
      where b.space_id = ${spaceId} and b.scope = 'space'`
    return Schema.decodeUnknownSync(Rows)(rows)[0]
  }
  const processes = async (entry: string) => {
    const binding = (await machine()).binding
    if (!binding) return []
    const found = Bun.spawnSync(["pgrep", "-g", String(binding.pid), "-f", `^bun .*${entry}`]).stdout.toString()
    return found.split("\n").filter(Boolean).map(Number)
  }
  const send = async (entry: string, name: "KILL" | "TERM" | "STOP" | "CONT", isDone: (pid: number) => boolean) => {
    const pids = await Wait.until(`a process of ${path.basename(entry)}`, 30_000, async () => {
      const found = await processes(entry)
      return found.length > 0 ? found : undefined
    })
    if (Bun.spawnSync(["kill", `-${name}`, ...pids.map(String)]).exitCode !== 0)
      throw new Error(`Could not send ${name} to ${pids.join(", ")}`)
    await Wait.until(`${name} to reach ${pids.join(", ")}`, 30_000, () => (pids.every(isDone) ? true : undefined))
    return pids
  }
  const control = (entry: string) => ({
    pids: () => processes(entry),
    crash: () => send(entry, "KILL", isGone),
    restart: () => send(entry, "TERM", isGone),
    freeze: () => send(entry, "STOP", isStopped),
    thaw: () => send(entry, "CONT", (pid) => !isStopped(pid)),
    comesBack: (before: ReadonlyArray<number>) =>
      Wait.until(`a new process of ${path.basename(entry)}`, 60_000, async () => {
        const now = await processes(entry)
        return now.length > 0 && now.every((pid) => !before.includes(pid)) ? true : undefined
      }),
  })
  const claims = async () => {
    const row = await machine()
    const now = Math.floor(Date.now() / 1000)
    return { brain: row.id, org: row.organization_id, iat: now, exp: now + 600 }
  }
  const asMachine = async (generation: number, pathname: string, body: unknown) => {
    const token = await Effect.runPromise(
      BrainToken.sign(brainKey.privateKey, { scope: "host", gen: generation, ...(await claims()) }),
    )
    return post(pathname, body, { authorization: `Bearer ${token}` })
  }
  const chats: Array<Chat> = []
  const routes = new Map<number, { brain: FaultProxy.Instance; hand: FaultProxy.Instance; directPort: number }>()
  const observeMachine = async () => {
    if (!chats.length) await (await chat()).idle()
    const row = await machine()
    if (!row.binding || !row.url) throw new Error("The lane needs a running machine")
    const existing = routes.get(row.binding.pid)
    if (existing) return existing
    const brain = await FaultProxy.make(row.url)
    owned.defer(brain.stop)
    const hand = await FaultProxy.make(`http://127.0.0.1:${row.binding.handPort}`)
    owned.defer(hand.stop)
    // oxlint-disable-next-line ren/no-comments -- The local provider advertises its ports in the row. Only the lane's clients use the proxy addresses; the programs keep listening on their original ports.
    const changed = await sql<{ id: string }[]>`update machine set url = ${brain.url},
      binding = jsonb_set(binding, '{handPort}', to_jsonb(${Number(new URL(hand.url).port)}::int))
      where id = ${row.machine_id} and kind = 'brain' and generation = ${row.generation}
        and binding->>'pid' = ${String(row.binding.pid)} returning id`
    if (!changed.length) throw new Error("The machine changed before the proxies were connected")
    const route = { brain, hand, directPort: row.binding.handPort }
    routes.set(row.binding.pid, route)
    return route
  }
  const chat = async (choice: { readonly hand?: SessionHand.Choice } = {}) => {
    const id = Session.ID.create()
    await decoded(Schema.Unknown, post("/sessions", { id, spaceId, model, ...choice }, login))
    // oxlint-disable-next-line ren/no-comments -- As the app does: after a call that did not reach the brain, it tells Ren, and Ren checks the machine.
    const line = { isBroken: false, failure: "" }
    const access = (ms = 30_000) =>
      decoded(Access, post(`/sessions/${id}/chat${line.isBroken ? "?unreachable=true" : ""}`, {}, login, ms))
    const attempt = <A>(label: string, ms: number, call: (leftMs: number) => Promise<A | undefined>) => {
      const end = Date.now() + ms
      return Wait.until(
        label,
        ms,
        () =>
          call(Math.max(1, end - Date.now())).catch((error: unknown): undefined => {
            line.failure = String(error)
          }),
        () => line.failure,
      )
    }
    const ready = (ms: number) =>
      attempt(`the brain of ${id} to be ready`, ms, async (left) => {
        const found = await access(left)
        if (found.status === "ready") return found
        throw new Error(
          found.status === "failed" ? `the brain failed: ${found.reason}` : `the brain is ${found.status}`,
        )
      })
    const brain = async <A>(ms: number, schema: Schema.Codec<A, unknown>, pathname: string, body?: unknown) => {
      const end = Date.now() + ms
      const found = await ready(ms)
      const answer = await fetch(`${found.url}${pathname}`, {
        method: body ? "POST" : "GET",
        headers: { authorization: `Basic ${btoa(`opencode:${found.token}`)}`, "content-type": "application/json" },
        signal: AbortSignal.timeout(Math.min(5_000, Math.max(1, end - Date.now()))),
        ...(body !== undefined && { body: JSON.stringify(body) }),
      }).catch((error: unknown) => {
        line.isBroken = true
        throw error
      })
      line.isBroken = false
      return decoded(schema, Promise.resolve(answer))
    }
    const messages = (ms: number) => brain(ms, Page, `/chat/session/${id}/message?limit=200`)
    const sent: Array<string> = []
    const commits = new RegExp(`^POST /host/sync/sessions/${id}/uploads/(\\d+)/commit$`, "u")
    const latest = () => renProxy.seen.findLast((request) => request.status === 204 && commits.test(request.operation))
    let prior = latest()
    let observation = "no successful commit"
    // oxlint-disable-next-line ren/no-comments -- The batch is visible before commit. Require the matching closed upload, checkpoint and last idle message before asking the brain for anything.
    const committed = async () => {
      const request = latest()
      if (!request) return false
      const upload = Number(commits.exec(request.operation)?.at(1))
      const commit = Schema.decodeUnknownSync(Commit)(request.body)
      observation = `last successful upload ${upload}, checkpoint ${commit.seq}`
      if (prior?.answeredAt && prior.answeredAt > lastLoss) {
        const seq = Schema.decodeUnknownSync(Commit)(prior.body).seq
        if (commit.seq <= seq) {
          observation += ` did not advance past ${seq}`
          return false
        }
      }
      const ids = new Set(commit.ids)
      if (!sent.every((message) => ids.has(message))) {
        observation += " omitted a user message"
        return false
      }
      const rows = await sql<{ id: string; type: string }[]>`select m.id, m.type from agent_session s
        join opencode_message m on m.session_id = s.id where s.id = ${id} and s.sync_upload = ${upload}
        and s.sync_seq = ${commit.seq} and not s.sync_upload_open and m.removed_at is null and m.type in ('user', 'idle')
        order by m.seq desc, m.id desc limit 1`
      const last = rows.at(0)
      observation += `, last turn event: ${last?.type ?? "no matching closed upload"}`
      return last?.type === "idle" && ids.has(last.id)
    }
    // oxlint-disable-next-line ren/no-comments -- As the app does: a message keeps its id, and is sent again until the brain takes it.
    const replies = new Map<string, string>()
    const say = async (text: string, ms: number, reply?: string) => {
      const messageId = SessionMessage.ID.create()
      if (reply) replies.set(messageId, reply)
      prior = latest()
      sent.push(messageId)
      await attempt(`the brain to take ${messageId}`, ms, (left) =>
        brain(left, Schema.Unknown, `/chat/session/${id}/prompt`, { id: messageId, text, delivery: "steer" }).then(
          () => true as const,
        ),
      )
      return messageId
    }
    const commands: Array<string> = []
    const created = {
      id,
      sent,
      replies,
      commands,
      committed,
      settled: () =>
        Wait.until(
          `a committed checkpoint including ${sent.at(-1) ?? id}`,
          60_000,
          async () => ((await committed()) ? (true as const) : undefined),
          () => observation,
        ),
      shell: () => brain(30_000, Shell.Info, `/chat/session/${id}/shell`, { command: "echo connected" }),
      shellOutput: (shellId: string) =>
        attempt("the shell to finish", 15_000, async (left) => {
          const path = `/chat/session/${id}/shell/${shellId}`
          const shell = await brain(left, Shell.Info, path)
          if (shell.status === "running") return
          if (shell.exit !== 0) throw new Error(`Shell ended with ${shell.status} and exit ${shell.exit}`)
          return (await brain(left, Shell.Output, `${path}/output`)).output
        }),
      access,
      live: async () => (await attempt(`the messages of chat ${id}`, 30_000, messages)).items.toReversed(),
      state: () =>
        decoded(Schema.toCodecJson(SessionHand.Info), fetch(`${url}/sessions/${id}/state`, { headers: login })),
      saved: async () =>
        (
          await decoded(
            Page,
            fetch(`${url}/sessions/${id}/messages?limit=200`, { headers: login, signal: AbortSignal.timeout(15_000) }),
          )
        ).items.toReversed(),
      open: (ms = 120_000) => attempt(`chat ${id} to open`, ms, messages),
      idle: (ms = 60_000) =>
        attempt(`chat ${id} to settle`, ms, async (left) =>
          (await brain(left, Statuses, "/chat/status"))[id]?.type === "busy" ? undefined : (true as const),
        ),
      turn: async (steps: ReadonlyArray<ModelProvider.Step>, takenWithinMs = 120_000) => {
        const script = provider.script(steps, { waitForTools: true })
        const last = steps.at(-1)
        await say(`work ${script.marker}`, takenWithinMs, last?.type === "text" ? last.text : undefined)
        return script
      },
      waitingCommand: () => {
        const marker = crypto.randomUUID()
        commands.push(marker)
        const gate = path.join(folder, `gate-${marker}`)
        const wait = `until [ -e ${gate} ] || [ ! -d ${folder} ]; do sleep 0.1; done`
        return {
          marker,
          step: ModelProvider.tool("shell", { command: `echo ${marker} >> ${ledger}; ${wait}; echo result-${marker}` }),
          release: () => Bun.write(gate, ""),
        }
      },
      command: (then = "true", options: { readonly hold?: boolean } = {}) => {
        const marker = crypto.randomUUID()
        commands.push(marker)
        return {
          marker,
          step: ModelProvider.tool(
            "shell",
            { command: `echo ${marker} >> ${ledger}; ${then}; echo result-${marker}` },
            options,
          ),
        }
      },
    }
    chats.push(created)
    return created
  }

  // oxlint-disable-next-line ren/no-comments -- Import into a new SQLite database starts a new sequence. A checkpoint only advances within one database.
  let lastLoss = 0
  const loseMachine = async () => {
    const lost = (await machine()).binding
    if (!lost) throw new Error("the brain has no machine to lose")
    // oxlint-disable-next-line ren/no-comments -- The provider keeps its record of the machine, so it reports the loss as a sandbox service does.
    const record = path.join(lost.home, ".ren", "sandbox.json")
    const kept = await Bun.file(record).text()
    Process.killTree(lost.pid)
    lastLoss = performance.now()
    await Wait.until(`machine ${lost.pid} to be gone`, 30_000, () => (isGone(lost.pid) ? true : undefined))
    await rm(lost.home, { recursive: true, force: true })
    await Bun.write(record, kept)
    return lost.pid
  }

  const ran = async (marker: string) => {
    const file = Bun.file(ledger)
    const lines = (await file.exists()) ? (await file.text()).split("\n") : []
    return lines.filter((line) => line === marker).length
  }

  return {
    url,
    publicLink,
    login,
    browser,
    spaceId,
    defer: (release: () => unknown) => owned.defer(async () => void (await release())),
    sql,
    provider,
    modelLink,
    modelProxy,
    databaseLink,
    database: { name, testConnection },
    renLink,
    renProxy,
    observeMachine,
    chats,
    chat,
    machine,
    running: processes,
    brain: control(run.brain),
    hand: control(run.hand),
    ren: {
      crash: stopServer,
      start: startServer,
      freeze: () => server.child?.kill("SIGSTOP"),
      thaw: () => server.child?.kill("SIGCONT"),
      reads: () => statusOf(`${url}/spaces?page=1&pageSize=1`, { headers: login }),
    },
    brainAnswers: async () => {
      const row = await machine()
      const token = await Effect.runPromise(
        BrainToken.sign(brainKey.privateKey, { scope: "server", gen: row.generation, ...(await claims()) }),
      )
      return statusOf(`${row.url}/ren/state`, { headers: { authorization: `Basic ${btoa(`ren:${token}`)}` } })
    },
    // oxlint-disable-next-line ren/no-comments -- What the relay answers to a call of the space's brain with a token that Ren signed before, for a computer of a person.
    deviceAnswers: async (deviceId: string, token: string) =>
      statusOf(`${url}/relay/devices/${deviceId}/v1/rpc`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/ndjson" },
        body: `${JSON.stringify({ _tag: "Request", id: "1", tag: "executor.hello", payload: {}, headers: [] })}\n`,
      }),
    deviceToken: async (deviceId: string) => {
      const row = await machine()
      const found = await sql<{ id: string; generation: number }[]>`select m.id, m.generation from machine m
        join device d on d.machine_id = m.id where d.id = ${deviceId}`
      const device = Schema.decodeUnknownSync(
        Schema.NonEmptyArray(Schema.Struct({ id: Machine.ID, generation: Schema.Int })),
      )([...found])[0]
      const iat = Math.floor(Date.now() / 1000)
      return Effect.runPromise(
        Signature.sign(
          TestHand.keys.privateKey,
          HandToken.payload({
            machine: device.id,
            generation: device.generation,
            brain: row.id,
            brainGeneration: row.generation,
            iat,
            exp: iat + HandToken.lifetimeSeconds.hand,
          }),
        ),
      )
    },
    handAnswers: async (brainGeneration?: number) => {
      const row = await machine()
      if (!row.binding) return "silent" as const
      // oxlint-disable-next-line ren/no-comments -- Bypass holds on the brain's handshake. Only real traffic may teach the hand the current generation.
      const port = routes.get(row.binding.pid)?.directPort ?? row.binding.handPort
      const rpc = `http://127.0.0.1:${port}/v1/rpc`
      if (brainGeneration === undefined) return statusOf(rpc, { method: "POST" })
      if (brainGeneration >= row.generation) throw new Error("Expected a retired brain generation")
      const iat = Math.floor(Date.now() / 1000)
      const subject = {
        machine: row.machine_id,
        generation: row.generation,
        brain: row.id,
        brainGeneration,
        iat,
        exp: iat + HandToken.lifetimeSeconds.hand,
      }
      const token = await Effect.runPromise(
        Signature.sign(
          TestHand.keys.privateKey,
          row.old_id ? HandToken.oldPayload(subject) : HandToken.payload(subject),
        ),
      )
      return statusOf(rpc, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/ndjson" },
        body: `${JSON.stringify({ _tag: "Request", id: "1", tag: "executor.hello", payload: {}, headers: [] })}\n`,
      })
    },
    loseMachine,
    // oxlint-disable-next-line ren/no-comments -- Start a second process before retirement so it can prove its token worked. A 503 only counts after that same process served a 200.
    splitBrain: async () => {
      const old = await machine()
      if (!old.binding) throw new Error("the brain has no machine to split")
      const home = path.join(folder, `old-${old.generation}`)
      const port = EgressHarness.freePort()
      const address = `http://127.0.0.1:${port}/ren`
      const token = await Effect.runPromise(
        BrainToken.sign(brainKey.privateKey, {
          scope: "server",
          brain: old.id,
          gen: old.generation,
          exp: Math.floor(Date.now() / 1000) + 600,
        }),
      )
      const headers = {
        authorization: `Basic ${btoa(`ren:${token}`)}`,
        [brainTokenHeader]: await Effect.runPromise(
          BrainToken.sign(brainKey.privateKey, {
            scope: "host",
            gen: old.generation,
            ...(await claims()),
          }),
        ),
      }
      const child = Bun.spawn(["bun", run.brain], {
        cwd: folder,
        env: {
          PATH: process.env.PATH,
          HOME: home,
          REN_HOME: home,
          PORT: String(port),
          REN_URL: env.REN_URL,
          REN_BRAIN_ID: old.id,
          REN_BRAIN_GENERATION: String(old.generation),
          BRAIN_PUBLIC_KEYS: Schema.encodeSync(Signature.PublicKeys)([brainKey.publicKey]),
        },
        stdout: "ignore",
        stderr: "ignore",
      })
      owned.defer(async () => {
        child.kill("SIGKILL")
        await child.exited
      })
      const isRunning = () => child.exitCode === null && !child.signalCode
      const state = () => statusOf(`${address}/state`, { headers })
      await Wait.until("the second brain to accept its token", 60_000, async () => {
        if (!isRunning()) throw new Error("The second brain exited during startup")
        return (await state()) === 200 ? true : undefined
      })
      return {
        state,
        isRunning,
        retired: async () => {
          await statusOf(`${address}/pull`, { headers, method: "POST" })
          return Wait.until("the retired brain to close", 30_000, async () => {
            if (!isRunning()) throw new Error("The retired brain exited")
            return (await state()) === 503 ? 503 : undefined
          })
        },
      }
    },
    ran,
    reaches: (marker: string) =>
      Wait.until(`command ${marker} to start`, 60_000, async () => ((await ran(marker)) > 0 ? true : undefined)),
    // oxlint-disable-next-line ren/no-comments -- A call to Ren with the token of the space's brain that runs now.
    asBrain: async (pathname: string, body: unknown) => {
      const answer = await asMachine((await machine()).generation, pathname, body)
      const text = await answer.text()
      return {
        status: answer.status,
        body: Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Json))(text || "null"),
      }
    },
    asksRen: async (generation: number) => (await asMachine(generation, "/host/sync/checkpoints", {})).status,
    // oxlint-disable-next-line ren/no-comments -- The current machine has committed. A retired one must not even open another upload.
    writesToRen: async (chat: Chat, generations: ReadonlyArray<number>) => {
      const uploads = `/host/sync/sessions/${chat.id}/uploads`
      const written = await Promise.all(
        generations.map((generation) => asMachine(generation, uploads, { harness: "opencode", parentId: null })),
      )
      return written.map((answer) => answer.status)
    },
    serverLog: () => server.log,
  }
}

export type Instance = Awaited<ReturnType<typeof start>>

export interface Chat {
  readonly committed: () => Promise<boolean>
  readonly settled: () => Promise<true>
  readonly shell: () => Promise<Shell.Info>
  readonly shellOutput: (shellId: string) => Promise<string>
  readonly id: Session.ID
  readonly sent: ReadonlyArray<string>
  // oxlint-disable-next-line ren/no-comments -- The last answer that the model gives to a message, by the id of the message.
  readonly replies: ReadonlyMap<string, string>
  readonly commands: ReadonlyArray<string>
  readonly access: () => Promise<typeof Access.Type>
  readonly live: () => Promise<(typeof Page.Type)["items"]>
  readonly state: () => Promise<SessionHand.Info>
  readonly saved: () => Promise<(typeof Page.Type)["items"]>
  readonly open: (ms?: number) => Promise<unknown>
  readonly idle: (ms?: number) => Promise<true>
  readonly turn: (
    steps: ReadonlyArray<ModelProvider.Step>,
    takenWithinMs?: number,
  ) => Promise<ReturnType<ModelProvider.Instance["script"]>>
  readonly command: (
    then?: string,
    options?: { readonly hold?: boolean },
  ) => { readonly marker: string; readonly step: ModelProvider.Step }
  readonly waitingCommand: () => {
    readonly marker: string
    readonly step: ModelProvider.Step
    readonly release: () => Promise<number>
  }
}

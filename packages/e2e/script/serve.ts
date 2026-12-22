import { PgClient } from "@effect/sql-pg"
import { Shared, StubModel } from "@ren/cell/testing"
import { Access } from "@ren/core/access"
import { AppRegistry } from "@ren/core/app/registry"
import { Billing } from "@ren/core/billing"
import { Seed, TestDrives } from "@ren/core/testing"
import { Database } from "@ren/db/database"
import { TestHand } from "@ren/executor/testing"
import { Signature } from "@ren/schema/signature"
import { Models } from "@ren/schema/models"
import { Effect, Layer, Redacted, Schema } from "effect"
import { realpathSync } from "fs"
import os from "os"
import path from "path"
import { databaseURL, ports } from "../tests/lib/env.js"
import { StandInInference } from "./inference.js"

const root = path.resolve(import.meta.dir, "../..")
const name = `ren_e2e_${crypto.randomUUID().replaceAll("-", "")}`
const database = new URL(databaseURL)
database.pathname = `/${name}`
const appOrigin = `http://127.0.0.1:${ports.app}`
const serverURL = `http://127.0.0.1:${ports.server}`

const admin = new Bun.SQL(databaseURL.href)
await admin.unsafe(`CREATE DATABASE "${name}"`)

const ModelEntries = Schema.Array(Models.Info)

const ScriptedTool = Schema.Struct({
  name: Schema.String,
  input: Schema.Unknown,
})

const Script = Schema.Struct({
  reply: Schema.optionalKey(Schema.String),
  tools: Schema.optionalKey(Schema.Array(ScriptedTool)),
  status: Schema.optionalKey(Schema.Int),
  code: Schema.optionalKey(Schema.String),
  headers: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
})

const FreeUsed = Schema.Struct({ organizationId: Schema.String, used: Schema.Int })

const held = new Map<string, ReturnType<ReturnType<typeof Shared.stub>["script"]>>()

const stubRoute = (request: Request) => {
  const url = new URL(request.url)
  if (request.method !== "POST") return
  if (url.pathname === "/hold") {
    const script = Shared.stub().script({ hold: true, reply: "held reply" })
    held.set(script.marker, script)
    return Response.json({ marker: script.marker })
  }
  if (url.pathname !== "/release") return
  held.get(url.searchParams.get("marker") ?? "")?.release()
  return new Response(null, { status: 204 })
}

let listed: ReadonlyArray<Models.Info> = StubModel.defaultModels

const usageKey = `ren_usage_${crypto.randomUUID().replaceAll("-", "")}`

let log = ""
const children: Bun.Subprocess[] = []
const mailbox = Bun.serve({
  port: ports.mailbox,
  hostname: "127.0.0.1",
  fetch: async (request) => {
    const endpoint = `${request.method} ${new URL(request.url).pathname}`
    if (endpoint === "POST /access") {
      inference.setAccess(await request.json())
      return new Response(null, { status: 204 })
    }
    if (endpoint === "POST /models") {
      listed = Schema.decodeUnknownSync(ModelEntries)(await request.json())
      Shared.stub().modelInfo.set(listed)
      await fetch(`${serverURL}/internal/inference/changed`, {
        method: "POST",
        headers: { authorization: `Bearer ${usageKey}`, "content-type": "application/json" },
        body: JSON.stringify({ provider: "ren" }),
      })
      return new Response(null, { status: 204 })
    }
    const stubbed = stubRoute(request)
    if (stubbed) return stubbed
    if (endpoint === "POST /script") {
      const script = Shared.stub().script(Schema.decodeUnknownSync(Script)(await request.json()))
      return Response.json({ marker: script.marker })
    }
    if (endpoint === "POST /free") {
      const free = Schema.decodeUnknownSync(FreeUsed)(await request.json())
      inference.setFreeUsed(free.organizationId, free.used)
      return new Response(null, { status: 204 })
    }
    const to = new URL(request.url).searchParams.get("to") ?? ""
    const start = log.lastIndexOf(`Email to ${to}:`)
    if (to === "" || start === -1) return new Response(null, { status: 404 })
    const next = log.indexOf("Email to ", start + 1)
    return new Response(log.slice(start, next === -1 ? undefined : next))
  },
})

const inference = StandInInference.start(Shared.stub().root, { models: () => listed })

let stopping: Promise<void> | undefined
const shutdown = (code: number) =>
  (stopping ??= (async () => {
    void mailbox.stop(true)
    void inference.stop()
    for (const child of children) child.kill()
    await Promise.all(children.map((child) => child.exited))
    await Shared.dispose()
    await admin.unsafe(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`)
    await admin.close()
    process.exit(code)
  })())
process.once("SIGTERM", () => void shutdown(0))
process.once("SIGINT", () => void shutdown(0))

const migrate = Bun.spawn(["bun", "run", "db", "migrate"], {
  cwd: path.join(root, "db"),
  env: { ...process.env, DATABASE_URL: database.href },
  stdout: "inherit",
  stderr: "inherit",
})
children.push(migrate)
if ((await migrate.exited) !== 0) {
  console.error("Migrating the e2e database failed")
  await shutdown(1)
}

const failed = async (error: unknown): Promise<never> => {
  console.error(error)
  await shutdown(1)
  throw error
}

await Effect.runPromise(
  Effect.gen(function* () {
    yield* Seed.ren()
    const registry = yield* AppRegistry.Service
    yield* registry.publish(
      Schema.decodeUnknownSync(AppRegistry.Batch)({
        apps: [
          {
            slug: "e2e-docs",
            name: "Docs",
            description: "Look up library documentation",
            mcps: {
              docs: {
                name: "Docs",
                description: "Library documentation",
                transport: {
                  type: "remote",
                  url: "https://docs.example.com/mcp",
                },
                auth: { type: "none" },
              },
            },
            listing: {
              body: "Answers questions from library docs.",
              examplePrompts: [
                "Show me how to stream a response with the Fetch API.",
                "Find the React docs on useTransition and walk me through a small example.",
              ],
              categories: { roles: ["engineer"] },
            },
          },
          ...Array.from({ length: 110 }, (_, index) => {
            const number = String(index + 1).padStart(3, "0")
            return {
              slug: `e2e-filler-${number}`,
              name: `Filler ${number}`,
              description: "Fills the registry",
              listing: {},
            }
          }),
          {
            slug: "zz-notes",
            name: "Zeta Notes",
            description: "Notes past the first page",
            listing: {},
          },
        ],
      }),
    )
  }).pipe(
    Effect.provide(AppRegistry.layer.pipe(Layer.provide([Access.layer, Billing.layerNone]))),
    Effect.provide(Database.layer.pipe(Layer.provide(PgClient.layer({ url: Redacted.make(database.href) })))),
  ),
).catch(failed)

const brainKey = await Effect.runPromise(Signature.generate("e2e"))
const inferenceKey = await Effect.runPromise(Signature.generate("e2e-inference"))
const billingKey = await Effect.runPromise(Signature.generate("e2e-billing"))
const server = Bun.spawn(["bun", "run", "src/main.ts"], {
  cwd: path.join(root, "server"),
  env: {
    ...process.env,
    NODE_ENV: "test",
    PORT: String(ports.server),
    DATABASE_URL: database.href,
    BETTER_AUTH_SECRET: "e2e-secret-do-not-use-in-production",
    ...TestDrives.config,
    BETTER_AUTH_URL: serverURL,
    TRUSTED_ORIGINS: appOrigin,
    APP_URL: appOrigin,
    GOOGLE_CLIENT_ID: "e2e-google-client-id",
    GOOGLE_CLIENT_SECRET: "e2e-google-client-secret",
    SIGNUP_MX_CHECK: "false",
    ORGANIZATION_LIMIT: "10",
    SANDBOX_PROVIDER: "local",
    // oxlint-disable-next-line ren/no-comments -- OpenCode compares a chat's real paths with its folder, so the folder must not sit under a symlink such as macOS's /var.
    LOCAL_BRAIN_ROOT: path.join(realpathSync(os.tmpdir()), `${name}-brains`),
    LOCAL_BRAIN_OWNER: String(process.pid),
    REN_URL: serverURL,
    // oxlint-disable-next-line ren/no-comments -- A brain's start signs its environment's executor variables, also when it has no environment.
    ENVIRONMENT_KEYS: JSON.stringify([
      {
        id: TestHand.keys.privateKey.id,
        key: Schema.encodeSync(Schema.Uint8ArrayFromBase64Url)(TestHand.keys.privateKey.key),
      },
    ]),
    REN_BILLING_URL: inference.url,
    REN_BILLING_KEYS: JSON.stringify([
      {
        id: billingKey.privateKey.id,
        key: Schema.encodeSync(Schema.Uint8ArrayFromBase64Url)(billingKey.privateKey.key),
      },
    ]),
    REN_INFERENCE_URL: inference.url,
    REN_INFERENCE_KEYS: JSON.stringify([
      {
        id: inferenceKey.privateKey.id,
        key: Schema.encodeSync(Schema.Uint8ArrayFromBase64Url)(inferenceKey.privateKey.key),
      },
    ]),
    REN_INFERENCE_BRAIN_URL: Shared.stub().root,
    USAGE_INGEST_KEY: usageKey,
    ENVELOPE_KEYS: JSON.stringify([
      {
        id: "local:e2e",
        key: Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url"),
      },
    ]),
    BRAIN_KEYS: JSON.stringify([
      {
        id: brainKey.privateKey.id,
        key: Schema.encodeSync(Schema.Uint8ArrayFromBase64Url)(brainKey.privateKey.key),
      },
    ]),
  },
  stdout: "pipe",
  stderr: "inherit",
})
children.push(server)

const build = Bun.spawn([process.execPath, "turbo", "build", "--filter=@ren/app", "--output-logs=errors-only"], {
  cwd: path.resolve(root, ".."),
  env: { ...process.env, VITE_REN_API_URL: serverURL },
  stdout: "inherit",
  stderr: "inherit",
})
children.push(build)
if ((await build.exited) !== 0) {
  console.error("Building the app failed")
  await shutdown(1)
}

const dist = path.join(root, "app", "dist")
Bun.serve({
  port: ports.app,
  hostname: "127.0.0.1",
  fetch: async (request) => {
    const pathname = new URL(request.url).pathname
    const file = Bun.file(path.join(dist, path.normalize(pathname.slice("/app/".length))))
    if (pathname.startsWith("/app/") && (await file.exists())) return new Response(file)
    return new Response(Bun.file(path.join(dist, "index.html")), {
      headers: { "content-type": "text/html" },
    })
  },
})

const decoder = new TextDecoder()
void (async () => {
  for await (const chunk of server.stdout) {
    const text = decoder.decode(chunk, { stream: true })
    log += text
    process.stdout.write(text)
  }
})()

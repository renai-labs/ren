import { expect, setDefaultTimeout } from "bun:test"
import { TestGitHub } from "./lib/github.js"
import { TestHand, testEffect } from "@ren/executor/testing"
import { Machine } from "@ren/schema/machine"
import { Effect, Option, Schedule, Schema } from "effect"
import { mkdir, mkdtemp, realpath, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { ReferenceChat } from "./lib/reference-chat.js"
import { FakeRen } from "./lib/ren.js"

setDefaultTimeout(60_000)

const machineId = Machine.ID.create()
const workspace = await realpath(await mkdtemp(join(tmpdir(), "ren-hand-")))
const freePort = async () => {
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response() })
  const port = server.port ?? 0
  await server.stop(true)
  return port
}

const visits = `import { DurableObject } from "cloudflare:workers"
export class Visits extends DurableObject {
  count() {
    this.ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS visits(at INTEGER)")
    this.ctx.storage.sql.exec("INSERT INTO visits VALUES (1)")
    return this.ctx.storage.sql.exec("SELECT count(*) AS n FROM visits").one().n
  }
}
export default { fetch: async (_, env) => new Response("visit " + (await env.VISITS.get(env.VISITS.idFromName("all")).count())) }
`

const Prepared = Schema.Struct({
  command: Schema.String,
  data: Schema.String,
  baseDeploymentId: Schema.NullOr(Schema.String),
})

const Config = Schema.fromJsonString(Schema.Struct({ assets: Schema.Struct({ directory: Schema.String }) }))

const it = testEffect(TestHand.layer({ machineId, workspace }))

const opened = Effect.gen(function* () {
  const ren = yield* Effect.acquireRelease(
    Effect.sync(() => FakeRen.start()),
    (fake) => Effect.promise(() => fake.stop()),
  )
  const github = yield* TestGitHub.make({ repo: `docs-${crypto.randomUUID().slice(0, 8)}` })
  const chat = yield* Effect.flatMap(TestHand.url, (url) =>
    ReferenceChat.open(
      { url, machineId, directoryOf: (sessionId) => join(workspace, sessionId) },
      github,
      {},
      undefined,
      {
        ren: {
          address: Effect.succeed(Option.some(ren.url)),
          token: Effect.promise(() => FakeRen.brainToken()).pipe(Effect.map(Option.some)),
        },
      },
    ),
  )
  return { ren, chat, folder: join(workspace, chat.sessionId) }
})

it.live(
  "a chat publishes a folder with binary files from its hand and reads it back byte for byte, and the executor unpacks the brain's own archive of inline files",
  () =>
    Effect.gen(function* () {
      const { ren, chat, folder } = yield* opened
      const logo = crypto.getRandomValues(new Uint8Array(512 * 1024))
      const font = new Uint8Array([0, 1, 0, 0, 0, 255, 254])
      yield* Effect.promise(async () => {
        await mkdir(join(folder, "site/fonts"), { recursive: true })
        await writeFile(join(folder, "site/index.html"), '<img src="logo.png">')
        await writeFile(join(folder, "site/logo.png"), logo)
        await writeFile(join(folder, "site/fonts/inter.woff2"), font)
      })
      yield* chat.tool("execute", {
        code: 'return await tools.ren.artifact_create({ title: "Site", directory: "site" })',
      })
      const published = [...ren.artifacts.values()]
      expect(published).toHaveLength(1)
      const first = published[0]
      if (!first) throw new Error("The artifact was not published")
      expect(Object.keys(first.files).toSorted()).toEqual(["fonts/inter.woff2", "index.html", "logo.png"])
      expect(first.files["logo.png"]).toEqual(logo)
      expect(first.files["fonts/inter.woff2"]).toEqual(font)
      expect(first.config.entry).toBe("index.html")

      yield* chat.tool("execute", {
        code: `return await tools.ren.artifact_read({ id: "${first.info.id}", directory: "copy" })`,
      })
      expect(yield* Effect.promise(() => Bun.file(join(folder, "copy/logo.png")).bytes())).toEqual(logo)
      expect(yield* Effect.promise(() => Bun.file(join(folder, "copy/fonts/inter.woff2")).bytes())).toEqual(font)

      const deep = `${"guides/".repeat(16)}résumé.md`
      yield* chat.tool("execute", {
        code: `return await tools.ren.artifact_create({ title: "Notes", files: { "index.md": "# Notes", "${deep}": "# Résumé" } })`,
      })
      const inline = [...ren.artifacts.values()].find((artifact) => artifact.info.title === "Notes")
      if (!inline) throw new Error("The inline artifact was not published")
      yield* chat.tool("execute", {
        code: `return await tools.ren.artifact_read({ id: "${inline.info.id}", directory: "notes" })`,
      })
      expect(yield* Effect.promise(() => Bun.file(join(folder, "notes", deep)).text())).toBe("# Résumé")
    }),
)

it.live(
  "a chat previews a published artifact with its server code and a database of its own, and publishes from the version it read",
  () =>
    Effect.gen(function* () {
      const { ren, chat, folder } = yield* opened
      yield* Effect.promise(async () => {
        await mkdir(join(folder, "revenue"), { recursive: true })
        await writeFile(join(folder, "revenue/index.html"), "<title>Revenue</title>")
        await writeFile(join(folder, "revenue/ren-artifact.json"), '{"durableObjects":{"VISITS":"Visits"}}')
        await writeFile(join(folder, "revenue/_worker.js"), visits)
      })
      yield* chat.tool("execute", {
        code: 'return await tools.ren.artifact_create({ title: "Revenue", directory: "revenue" })',
      })
      const [first] = [...ren.artifacts.values()]
      if (!first) throw new Error("The artifact was not published")
      const base = first.info.publishedDeploymentId
      const port = yield* Effect.promise(freePort)
      yield* chat.tool("execute", {
        code: `await tools.ren.artifact_read({ id: "${first.info.id}", directory: "next" })
const prepared = await tools.ren.artifact_preview({ id: "${first.info.id}", directory: "next", port: ${port} })
await tools.write({ path: "prepared.json", content: JSON.stringify(prepared) })`,
      })
      const prepared = yield* Effect.promise(() => Bun.file(join(folder, "prepared.json")).json()).pipe(
        Effect.flatMap(Schema.decodeUnknownEffect(Prepared)),
      )
      expect(prepared.baseDeploymentId).toBe(base)
      expect(prepared.data).toStartWith(join(folder, ".ren/artifacts"))
      yield* Effect.acquireRelease(
        Effect.sync(() => {
          const wrangler = Bun.resolveSync("wrangler/package.json", import.meta.dir).replace(
            "package.json",
            "bin/wrangler.js",
          )
          const command = prepared.command.replace(/npx --yes wrangler@[\d.]+/u, `node '${wrangler}'`)
          expect(command).not.toBe(prepared.command)
          return Bun.spawn(["sh", "-c", `exec env ${command}`], { cwd: folder, stdout: "ignore", stderr: "ignore" })
        }),
        (child) =>
          Effect.promise(() => {
            child.kill("SIGTERM")
            return child.exited
          }),
      )
      const read = (path: string) => fetch(`http://127.0.0.1:${port}${path}`).then((answer) => answer.text())
      yield* Effect.tryPromise(() => read("/")).pipe(
        Effect.retry({ schedule: Schedule.spaced("200 millis"), times: 150 }),
      )
      expect(yield* Effect.promise(() => read("/"))).toContain("<title>Revenue</title>")
      expect(yield* Effect.promise(() => read("/visit"))).toBe("visit 1")
      expect(yield* Effect.promise(() => read("/visit"))).toBe("visit 2")
      yield* Effect.promise(() => writeFile(join(folder, "next/index.html"), "<title>Sales</title>"))
      yield* Effect.tryPromise(async () => {
        if (!(await read("/")).includes("<title>Sales</title>")) throw new Error("not yet")
      }).pipe(Effect.retry({ schedule: Schedule.spaced("200 millis"), times: 100 }))
      const published = ren.artifacts.get(first.info.id)
      expect(new TextDecoder().decode(published?.files["index.html"])).toContain("Revenue")
      expect(published?.info.publishedDeploymentId).toBe(base)

      yield* chat.tool("execute", {
        code: `return await tools.ren.artifact_update({ id: "${first.info.id}", directory: "next", baseDeploymentId: "${prepared.baseDeploymentId}" })`,
      })
      const next = ren.artifacts.get(first.info.id)
      expect(Object.keys(next?.files ?? {}).toSorted()).toEqual(["_worker.js", "index.html", "ren-artifact.json"])
      expect(new TextDecoder().decode(next?.files["index.html"])).toContain("Sales")
    }),
)

it.live("two drafts in folders of the same name have a configuration and a database each, also of one artifact", () =>
  Effect.gen(function* () {
    const { ren, chat, folder } = yield* opened
    yield* Effect.promise(async () => {
      for (const app of ["shop", "blog"]) {
        await mkdir(join(folder, app, "dist"), { recursive: true })
        await writeFile(join(folder, app, "dist/index.html"), app)
      }
    })
    yield* chat.tool("execute", {
      code: 'return await tools.ren.artifact_create({ title: "Shop", directory: "shop/dist" })',
    })
    const [published] = [...ren.artifacts.values()]
    if (!published) throw new Error("The artifact was not published")
    const drafts = [
      { directory: "shop/dist" },
      { directory: "blog/dist" },
      { directory: "shop/dist", id: published.info.id },
      { directory: "blog/dist", id: published.info.id },
    ]
    yield* chat.tool("execute", {
      code: `const prepared = []
for (const draft of ${JSON.stringify(drafts)}) prepared.push(await tools.ren.artifact_preview({ ...draft, port: 4000 }))
await tools.write({ path: "prepared.json", content: JSON.stringify(prepared) })`,
    })
    const [shop, blog, shopAgain, blogAgain] = yield* Effect.promise(() =>
      Bun.file(join(folder, "prepared.json")).json(),
    ).pipe(Effect.flatMap(Schema.decodeUnknownEffect(Schema.Tuple([Prepared, Prepared, Prepared, Prepared]))))
    expect(shop.data).not.toBe(blog.data)
    expect([shopAgain.data, blogAgain.data]).toEqual([shop.data, blog.data])
    const served = (draft: typeof Prepared.Type) =>
      Effect.promise(() => Bun.file(join(dirname(draft.data), "wrangler.json")).text()).pipe(
        Effect.flatMap(Schema.decodeUnknownEffect(Config)),
        Effect.map((config) => config.assets.directory),
      )
    expect(yield* served(shop)).toBe(join(folder, "shop/dist"))
    expect(yield* served(blog)).toBe(join(folder, "blog/dist"))
  }),
)

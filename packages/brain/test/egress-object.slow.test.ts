import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test"
import { brainTokenHeader } from "@ren/brain-api/brain-api"
import { Brain } from "@ren/schema/brain"
import { Session } from "@ren/schema/session"
import { Effect, Redacted } from "effect"
import { McpPeer } from "./lib/mcp.js"
import { FakeRen } from "./lib/ren.js"
import { Shared } from "./lib/shared.js"
import { TestToken } from "./lib/token.js"

setDefaultTimeout(60_000)

let shared: Shared.Runtime
beforeAll(async () => {
  shared = await Shared.make({ worker: "src/durable-object/worker.ts" })
}, 120_000)
afterAll(() => shared.dispose())

const app = "https://mail.test/mcp"

// oxlint-disable-next-line ren/no-comments -- Answers as the egress's forward entry, with one valid login and one real key. Only the entry reaches the app.
const entry = Effect.fnUntraced(function* (upstream: string) {
  return yield* Effect.acquireRelease(
    Effect.sync(() => {
      const state = { username: "old" }
      const targets: Array<string> = []
      const server = Bun.serve({
        hostname: "127.0.0.1",
        port: 0,
        idleTimeout: 0,
        fetch: async (request) => {
          const headers = new Headers(request.headers)
          const target = headers.get("x-ren-target") ?? ""
          targets.push(target)
          if (headers.get("x-ren-login") !== `${state.username}:secret`)
            return Response.json(
              { error: "generation_retired" },
              { status: 403, headers: { "x-ren-egress": "generation_retired" } },
            )
          for (const name of ["x-ren-target", "x-ren-login", "host"]) headers.delete(name)
          headers.set("authorization", (headers.get("authorization") ?? "").replace(/ren:\w+/u, "real-key"))
          const body = request.body ? await request.arrayBuffer() : null
          return fetch(upstream, { method: request.method, headers, body, signal: request.signal })
        },
      })
      return { state, targets, url: server.url.origin, stop: () => server.stop(true) }
    }),
    (server) => Effect.promise(server.stop),
  )
})

test("a brain on Cloudflare calls an app with a sign-in through the egress and a model directly, and replaces a refused login", () =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const peer = yield* McpPeer.make()
        const egress = yield* entry(peer.url)
        const issued = { username: "old" }
        const replaced = Promise.withResolvers<void>()
        shared.ren.egress((request) => {
          if (request.refusedLogin === "old") {
            issued.username = "new"
            replaced.resolve()
          }
          return { url: egress.url, username: issued.username, password: Redacted.make("secret") }
        })
        shared.ren.apps(
          McpPeer.catalog("apps", [
            {
              slug: "mail",
              url: app,
              auth: { type: "oauth", tokenEndpointAuth: "none" },
              profile: { slug: "acme", name: "Acme" },
            },
          ]),
        )
        const brain = Brain.ID.create()
        const sessionId = Session.ID.create()
        const call = (path: string, body: unknown) =>
          Effect.promise(async () => {
            const response = await fetch(`${shared.url}${path}`, {
              method: "POST",
              headers: {
                authorization: TestToken.basic(
                  await TestToken.sign({ scope: "server", brain, gen: 1, exp: TestToken.exp() }),
                ),
                [brainTokenHeader]: await FakeRen.brainToken(brain),
                "content-type": "application/json",
              },
              body: JSON.stringify(body),
            })
            expect([response.status, await response.text()]).toEqual([200, expect.any(String)])
          })
        const message = (script: ReturnType<typeof McpPeer.execute>) => ({
          messageId: Session.MessageID.create(),
          prompt: { text: `${script.marker} read the marker` },
          sender: { userId: "user_1" },
        })
        const sent = (script: ReturnType<typeof McpPeer.execute>) =>
          call(`/ren/sessions/${sessionId}/messages`, { ...message(script), delivery: "steer" })

        const first = McpPeer.execute("mail__acme.marker")
        yield* call("/ren/sessions", {
          sessionId,
          harness: "opencode",
          interactive: true,
          initialMessage: message(first),
        })
        yield* Effect.promise(() => first.called(2))
        expect(McpPeer.result(first)).toBe("first")
        expect(new Set(peer.headers.map((headers) => headers.get("authorization")))).toEqual(
          new Set(["Bearer real-key"]),
        )
        expect(new Set(egress.targets.map((target) => target.split("?")[0]))).toEqual(new Set([app]))

        expect(shared.ren.pulls.at(-1)?.features).toEqual(["delivered", "notes", "egress"])
        expect(first.calls.at(0)?.system).toContain("cannot use a key that starts with `ren:`")
        expect(first.calls.at(0)?.system).toContain("A command in the background ends soon after your reply")

        egress.state.username = "new"
        const refused = McpPeer.execute("mail__acme.marker")
        yield* sent(refused)
        yield* Effect.promise(() => refused.called(2))
        yield* Effect.promise(() => replaced.promise)

        const next = McpPeer.execute("mail__acme.marker")
        yield* sent(next)
        yield* Effect.promise(() => next.called(2))
        expect(McpPeer.result(next)).toBe("first")
      }),
    ),
  ))

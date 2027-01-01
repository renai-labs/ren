import { afterEach, expect, test } from "bun:test"
import type { EgressLogin } from "@ren/brain-api/ren-api"
import { Effect, Redacted, Result } from "effect"
import { EgressFetch } from "../src/egress-fetch.js"
import { GitSources } from "../src/git-sources.js"

interface Seen {
  readonly at: "entry" | "target"
  readonly target: string
  readonly login: string | null
  readonly authorization: string | null
  readonly method: string
  readonly body: string
}

const servers: Array<ReturnType<typeof Bun.serve>> = []
afterEach(() => Promise.all(servers.splice(0).map((server) => server.stop(true))))

// oxlint-disable-next-line ren/no-comments -- The entry gets the target in a header. The target gets the request itself.
const open = (answers: Readonly<Record<string, () => Response>> = {}) => {
  const seen: Array<Seen> = []
  const serve = (at: Seen["at"]) => {
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: async (request) => {
        const target = request.headers.get("x-ren-target") ?? request.url
        seen.push({
          at,
          target: new URL(target).pathname + new URL(target).search,
          login: request.headers.get("x-ren-login"),
          authorization: request.headers.get("authorization"),
          method: request.method,
          body: await request.text(),
        })
        return answers[new URL(target).pathname]?.() ?? new Response(`from the ${at}`)
      },
    })
    servers.push(server)
    return server.url.origin
  }
  const entry = serve("entry")
  const target = serve("target")
  const refused: Array<string> = []
  const state: { login: EgressLogin | undefined } = {
    login: { url: entry, username: "ren-one", password: Redacted.make("secret") },
  }
  return {
    seen,
    refused,
    target,
    state,
    fetch: EgressFetch.make({ login: () => state.login, refused: (username) => refused.push(username), fetch }),
  }
}

test("a request without a placeholder goes to its target, and one with a placeholder to the entry with the login", async () => {
  const run = open()
  await run.fetch(`${run.target}/plain`, { headers: { authorization: "Bearer real" } })
  const places: ReadonlyArray<readonly [string, RequestInit]> = [
    ["/bearer", { headers: { authorization: "Bearer ren:LINEAR__WORK" } }],
    ["/basic", { headers: { authorization: `Basic ${btoa("x-access-token:ren:GITHUB")}` } }],
    ["/escaped", { headers: { "x-key": "ren%3AKEY.token" } }],
    ["/ren:KEY/mcp", {}],
    ["/query?key=ren%3AKEY.token", {}],
  ]
  for (const [path, init] of places) await run.fetch(run.target + path, init)
  expect(run.seen.map((each) => [each.at, each.target, each.login])).toEqual([
    ["target", "/plain", null],
    ...places.map(([path]) => ["entry", path, "ren-one:secret"]),
  ])
})

test("a placeholder that is only in the body stays text: the request goes to its target", async () => {
  const run = open()
  await run.fetch(`${run.target}/chat`, { method: "POST", body: "what does ren:GITHUB mean?" })
  expect(run.seen).toMatchObject([{ at: "target", method: "POST", body: "what does ren:GITHUB mean?" }])
})

test("each hop of a redirect is looked at again, so the login and a sign-in never follow it to another host", async () => {
  const run = open({
    "/first": () => new Response(null, { status: 307, headers: { location: "/second" } }),
    "/second": () => new Response(null, { status: 302, headers: { location: other() } }),
  })
  const elsewhere = open()
  const other = () => `${elsewhere.target}/third`
  const response = await run.fetch(`${run.target}/first`, {
    method: "POST",
    body: "text",
    headers: { authorization: "Bearer ren:KEY" },
  })
  expect(await response.text()).toBe("from the target")
  expect(run.seen.map((each) => [each.at, each.target, each.method, each.body])).toEqual([
    ["entry", "/first", "POST", "text"],
    ["entry", "/second", "POST", "text"],
  ])
  expect(elsewhere.seen).toEqual([
    { at: "target", target: "/third", login: null, authorization: null, method: "GET", body: "" },
  ])
})

test("a DELETE stays a DELETE after a 302, a 303 makes it a GET, and a caller that allows no redirect gets an error", async () => {
  const run = open({
    "/moved": () => new Response(null, { status: 302, headers: { location: "/there" } }),
    "/there": () => new Response(null, { status: 303, headers: { location: "/result" } }),
  })
  const init = { method: "DELETE", headers: { authorization: "Bearer ren:KEY" } }
  await run.fetch(`${run.target}/moved`, init)
  expect(run.seen.map((each) => [each.method, each.target])).toEqual([
    ["DELETE", "/moved"],
    ["DELETE", "/there"],
    ["GET", "/result"],
  ])
  const refused = run.fetch(`${run.target}/moved`, { ...init, redirect: "error" })
  expect(
    await refused.then(
      () => "followed",
      (error: unknown) => error instanceof TypeError,
    ),
  ).toBe(true)
})

test("without a login a placeholder goes nowhere, and other requests still reach their target", async () => {
  const run = open()
  run.state.login = undefined
  const answer = await run.fetch(`${run.target}/private`, { headers: { authorization: "Bearer ren:KEY" } })
  expect([answer.status, answer.headers.get("x-ren-egress")]).toEqual([503, "unavailable"])
  await run.fetch(`${run.target}/public`)
  expect(run.seen.map((each) => each.target)).toEqual(["/public"])
})

test("a refused login is reported, another refusal is not, and both reach the caller", async () => {
  const deny = (reason: string) => () =>
    Response.json({ error: reason }, { status: 403, headers: { "x-ren-egress": reason } })
  const run = open({ "/retired": deny("generation_retired"), "/missing": deny("credential_missing") })
  const headers = { authorization: "Bearer ren:KEY" }
  expect((await run.fetch(`${run.target}/missing`, { headers })).headers.get("x-ren-egress")).toBe("credential_missing")
  expect(run.refused).toEqual([])
  expect((await run.fetch(`${run.target}/retired`, { headers })).status).toBe(403)
  expect(run.refused).toEqual(["ren-one"])
})

test("an answer streams through the entry, and the caller's abort ends the request there", async () => {
  const gone = Promise.withResolvers<void>()
  const run = open({
    "/events": () =>
      new Response(
        new ReadableStream({
          start: (controller) => controller.enqueue(new TextEncoder().encode("data: one\n\n")),
          cancel: () => gone.resolve(),
        }),
      ),
  })
  const abort = new AbortController()
  const response = await run.fetch(`${run.target}/events`, {
    headers: { authorization: "Bearer ren:KEY" },
    signal: abort.signal,
  })
  const first = await response.body?.getReader().read()
  expect(new TextDecoder().decode(first?.value)).toBe("data: one\n\n")
  abort.abort()
  await gone.promise
})

test("a read of a private repository sends its second try, which has the placeholder, through the entry", async () => {
  const run = open({
    "/acme/private.git/git-upload-pack": () => new Response("not found", { status: 404 }),
  })
  const answer = await Effect.runPromise(
    GitSources.make({
      github: Effect.succeed({ host: "127.0.0.1", git: run.target, api: run.target, raw: run.target }),
    }).pipe(
      Effect.flatMap((sources) => sources.hosts.lookup(`${run.target}/acme/private`)),
      Effect.provideService(EgressFetch.Service, EgressFetch.Service.of({ ...EgressFetch.none, fetch: run.fetch })),
      Effect.scoped,
      Effect.result,
    ),
  )
  expect(Result.isFailure(answer)).toBe(true)
  expect(run.seen.map((each) => [each.at, each.target, each.login])).toEqual([
    ["target", "/acme/private.git/git-upload-pack", null],
    ["entry", "/acme/private.git/git-upload-pack", "ren-one:secret"],
  ])
})

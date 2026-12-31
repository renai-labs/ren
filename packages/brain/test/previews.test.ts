import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test"
import { pageScript } from "@ren/annotations/page-script"
import { Computer, Executor, TestApp, TestComputer, TestHand } from "@ren/executor/testing"
import { Brain } from "@ren/schema/brain"
import type { Hand } from "@ren/schema/hand"
import { Machine } from "@ren/schema/machine"
import { Preview } from "@ren/schema/preview"
import { PreviewPlatform } from "@ren/schema/preview-platform"
import { Session } from "@ren/schema/session"
import { DateTime, Effect, Layer, ManagedRuntime, Option, Schema, Struct } from "effect"
import { mkdir, mkdtemp, realpath } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { PreviewAddress } from "../src/preview-address.js"
import { FakeRen } from "./lib/ren.js"
import { Shared } from "./lib/shared.js"
import { TestBrain } from "./lib/test-brain.js"
import { TestToken } from "./lib/token.js"

setDefaultTimeout(120_000)

const stub = Shared.stub()
const machineId = Machine.ID.create()
const directory = await realpath(await mkdtemp(join(tmpdir(), "ren-previews-")))
const hand = ManagedRuntime.make(TestHand.layer({ machineId, workspace: directory }))
const oldHand = ManagedRuntime.make(
  TestHand.layer({
    machineId,
    workspace: directory,
    executor: Layer.effect(
      Executor.Service,
      Effect.map(Executor.Service, (executor) =>
        Executor.Service.of({
          ...executor,
          hello: Struct.assign(executor.hello, {
            abilities: (executor.hello.abilities ?? []).filter((name) => name !== Machine.Ability.previewPlatforms),
          }),
          platforms: {
            ...executor.platforms,
            report: () => Effect.die(new Error("An old executor does not have this call")),
          },
        }),
      ),
    ).pipe(Layer.provide(Layer.fresh(Executor.layer))),
  }),
)
const host = "https://app.ren.test"
let runtime: Shared.Runtime

beforeAll(async () => {
  runtime = await Shared.make()
}, 180_000)

afterAll(async () => {
  await runtime.dispose()
  await hand.dispose()
  await oldHand.dispose()
})

const freePort = async () => {
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response() })
  const port = server.port ?? 0
  await server.stop(true)
  return port
}

const startApp = async (port: number, cwd: string, name = "Shop") => {
  const child = Bun.spawn([process.execPath, "-e", TestApp.source], {
    cwd,
    env: { ...process.env, APP_PORT: String(port), APP_NAME: name },
    stdout: "pipe",
  })
  await child.stdout.getReader().read()
  return {
    stop: async () => {
      child.kill("SIGKILL")
      await child.exited
    },
  }
}

const begin = async (options: { readonly hand?: typeof hand; readonly template?: Hand.Template } = {}) => {
  const chat = await TestBrain.make({ ...runtime, url: runtime.url })
  const sessionId = Session.ID.make(chat.id)
  const folder = join(directory, sessionId)
  await mkdir(folder, { recursive: true })
  const url = await (options.hand ?? hand).runPromise(TestHand.url)
  runtime.ren.answer(sessionId, async () => ({
    type: "access",
    access: {
      ...(await Effect.runPromise(TestHand.access({ url, machineId, brain: chat.brainId, directory: folder }))),
      ...(options.template && { template: options.template }),
    },
  }))
  expect((await chat.models(Shared.access(), await FakeRen.brainToken(chat.brainId))).status).toBe(204)
  const started = await chat.brain("/ren/sessions", {
    sessionId,
    harness: "opencode",
    interactive: false,
    directory: folder,
  })
  expect(started.status).toBe(200)
  const person = async (userId: string) =>
    TestToken.basic(
      await TestToken.sign({
        scope: "client",
        brain: chat.brainId,
        gen: 1,
        sid: sessionId,
        sub: userId,
        exp: TestToken.exp(),
      }),
    )
  const ana = await person("user_ana")
  const api = async (method: string, path: string, body?: unknown, authorization = ana) => {
    const response = await fetch(`${runtime.url}/chat/session/${sessionId}/preview${path}`, {
      method,
      headers: { authorization, "content-type": "application/json", origin: host },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    })
    return { status: response.status, body: response.status === 204 ? undefined : await response.json() }
  }
  const callTool = async (name: string, input: unknown) => {
    const script = stub.script({
      tool: { name: "execute", input: { code: `return await tools.ren.${name}(${JSON.stringify(input)})` } },
    })
    const sent = await chat.brain(`/ren/sessions/${sessionId}/messages`, {
      messageId: Session.MessageID.create(),
      prompt: { text: `${script.marker} do it` },
      sender: { userId: "user_ana" },
    })
    expect(sent.status).toBe(200)
    const call = await script.called(2)
    return JSON.stringify(call.body.messages.findLast((message) => message.role === "tool")?.content ?? "")
  }
  const infoOf = (answer: { readonly body?: unknown }) => Schema.decodeUnknownSync(Preview.Info)(answer.body)
  return {
    chat,
    folder,
    person,
    api,
    callTool,
    show: (port: number, name = "Shop") => callTool("preview_show", { port, name }),
    platforms: async (way: "read" | "check") => {
      const answer = await (way === "read" ? api("GET", "-platform") : api("POST", "-platform/check"))
      expect(answer.status).toBe(200)
      return Schema.decodeUnknownSync(Schema.Array(PreviewPlatform.Readiness))(answer.body)
    },
    goOffline: () =>
      runtime.ren.answer(sessionId, () => ({ type: "offline", name: "Laptop", since: DateTime.makeUnsafe(0) })),
    list: async () => {
      const answer = await api("GET", "")
      return Schema.decodeUnknownSync(Schema.Array(Preview.Info))(answer.body)
    },
    check: async (id: Preview.ID) => infoOf(await api("POST", `/${id}/check`)),
    open: async (id: Preview.ID, input: Preview.OpenInput = {}, authorization = ana) => {
      const answer = await api("POST", `/${id}/open`, input, authorization)
      expect(answer.status).toBe(200)
      return Schema.decodeUnknownSync(Preview.Opened)(answer.body)
    },
  }
}

// oxlint-disable-next-line ren/no-comments -- A browser finds *.localhost by itself. Here the address stays that of the brain, and the name goes in the header.
const visit = (
  url: string,
  init: { readonly headers?: Record<string, string>; readonly method?: string; readonly body?: string } = {},
) => {
  const target = new URL(url)
  return fetch(new URL(`${target.pathname}${target.search}`, runtime.url), {
    ...init,
    redirect: "manual",
    headers: { ...init.headers, host: target.host },
  })
}

const enter = async (opened: Preview.Opened, cookie?: string) => {
  const response = await visit(opened.url, { headers: { ...(cookie && { cookie }) } })
  expect(response.status).toBe(303)
  return {
    location: response.headers.get("location"),
    cookie: response.headers.get("set-cookie")?.split(";")[0] ?? "",
    attributes: response.headers.get("set-cookie") ?? "",
  }
}

const page = { accept: "text/html", "sec-fetch-dest": "iframe", "sec-fetch-mode": "navigate" }

test("a person opens an app that the agent shows, on an address of its own", async () => {
  const chat = await begin()
  const port = await freePort()
  const app = await startApp(port, chat.folder)
  expect(await chat.show(port)).toContain("localhost")
  const [shown] = await chat.list()
  expect(shown).toMatchObject({ name: "Shop", state: "live", viewers: 0, address: `localhost:${port}` })
  if (!shown) throw new Error("no preview")
  const opened = await chat.open(shown.id, { path: "/headers?a=1" })
  expect(opened.origin).not.toBe(new URL(runtime.url).origin)
  expect((await visit(`${opened.origin}/`)).status).toBe(401)
  const entered = await enter(opened)
  expect(entered.location).toBe("/headers?a=1")
  expect(entered.attributes).toContain("HttpOnly")
  expect(entered.attributes).toContain("Partitioned")
  expect((await visit(opened.url)).status).toBe(401)

  const html = await visit(`${opened.origin}/`, { headers: { ...page, cookie: entered.cookie } })
  expect(html.status).toBe(200)
  expect(await html.text()).toContain(`<head><script src="/.ren/annotations.js" data-host-origin="${host}"></script>`)
  const script = await visit(`${opened.origin}/.ren/annotations.js`, { headers: { cookie: entered.cookie } })
  expect(await script.text()).toBe(pageScript)
  const data = await visit(`${opened.origin}/`, { headers: { cookie: entered.cookie } })
  expect(await data.text()).not.toContain("annotations.js")

  const headers = await visit(`${opened.origin}/headers`, {
    headers: { cookie: `theme=dark; ${entered.cookie}`, authorization: "Bearer app", origin: opened.origin },
  })
  const seen = new Map(
    Schema.decodeUnknownSync(Schema.Array(Schema.Tuple([Schema.String, Schema.String])))(await headers.json()),
  )
  expect(seen.get("cookie")).toBe("theme=dark")
  expect(seen.get("origin")).toBe(`http://localhost:${port}`)
  expect(seen.get("host")).toBe(`localhost:${port}`)
  expect(seen.get("authorization")).toBe("Bearer app")
  expect([...seen.keys()].filter((name) => name.startsWith("ren-") || name.startsWith("cf-"))).toEqual([])

  const redirect = await visit(`${opened.origin}/redirect`, { headers: { cookie: entered.cookie } })
  expect(redirect.headers.get("location")).toBe(`${opened.origin}/next`)
  const cookies = await visit(`${opened.origin}/cookies`, { headers: { cookie: entered.cookie } })
  expect(cookies.headers.getSetCookie()).toEqual([
    "a=1; Secure; SameSite=None; Partitioned",
    "b=2; Path=/; Secure; SameSite=None; Partitioned",
  ])
  const echoed = await visit(`${opened.origin}/echo`, {
    method: "POST",
    body: "x".repeat(300_000),
    headers: { cookie: entered.cookie, origin: opened.origin },
  })
  expect((await echoed.text()).length).toBe(300_000)
  const foreign = await visit(`${opened.origin}/echo`, {
    method: "POST",
    body: "x",
    headers: { cookie: entered.cookie, origin: "https://evil.test" },
  })
  expect(foreign.status).toBe(403)
  const form = (site: string) =>
    visit(`${opened.origin}/echo`, {
      method: "POST",
      body: "x",
      headers: { cookie: entered.cookie, origin: "null", "sec-fetch-site": site, "sec-fetch-mode": "navigate" },
    })
  expect((await form("cross-site")).status).toBe(403)
  expect((await form("same-origin")).status).toBe(200)

  const worker = await visit(`${opened.origin}/worker.js`, {
    headers: { cookie: entered.cookie, "service-worker": "script" },
  })
  expect(await worker.text()).toMatch(/^addEventListener\("fetch",.*\/\.ren\/.*self\.isWorker = true$/u)
  const plain = await visit(`${opened.origin}/worker.js`, { headers: { cookie: entered.cookie } })
  expect(await plain.text()).toBe("self.isWorker = true")
  await app.stop()
})

test("a WebSocket of the app works both ways and ends with the access of its viewer", async () => {
  const chat = await begin()
  const port = await freePort()
  const app = await startApp(port, chat.folder)
  await chat.show(port)
  const [shown] = await chat.list()
  if (!shown) throw new Error("no preview")
  const opened = await chat.open(shown.id)
  const { cookie } = await enter(opened)
  const socketTo = (headers: Record<string, string>) => {
    const messages: Array<string> = []
    const waiting: Array<(text: string) => void> = []
    const socket = new WebSocket(`${runtime.url.replace("http", "ws")}/live`, {
      headers: { ...headers, host: new URL(opened.origin).host },
    })
    socket.addEventListener("message", (event) => {
      const next = waiting.shift()
      if (next) next(String(event.data))
      else messages.push(String(event.data))
    })
    const closed = new Promise<number>((resolve) => socket.addEventListener("close", (event) => resolve(event.code)))
    return {
      socket,
      closed,
      next: () => {
        return messages.shift() ?? new Promise<string>((resolve) => waiting.push(resolve))
      },
    }
  }
  const live = socketTo({ cookie, origin: opened.origin })
  expect(await live.next()).toBe("hello")
  for (const text of ["one", "two", "three"]) live.socket.send(text)
  expect([await live.next(), await live.next(), await live.next()]).toEqual(["one", "two", "three"])
  const stranger = socketTo({ origin: opened.origin })
  expect(await stranger.closed).not.toBe(1000)
  const thief = socketTo({ cookie, origin: "https://evil.test" })
  expect(await thief.closed).not.toBe(1000)
  expect((await chat.api("POST", `/${shown.id}/close`, { grantID: opened.grantID })).status).toBe(204)
  expect(await live.closed).not.toBe(1000)
  expect((await visit(`${opened.origin}/`, { headers: { cookie } })).status).toBe(401)
  await app.stop()
})

test("each viewer has access of their own, and nobody else can renew or close it", async () => {
  const chat = await begin()
  const port = await freePort()
  const app = await startApp(port, chat.folder)
  await chat.show(port)
  const [shown] = await chat.list()
  if (!shown) throw new Error("no preview")
  const ben = await chat.person("user_ben")
  const hers = await chat.open(shown.id)
  const his = await chat.open(shown.id, {}, ben)
  expect((await chat.list())[0]?.viewers).toBe(2)
  const herCookie = (await enter(hers)).cookie
  const hisCookie = (await enter(his)).cookie
  const renew = { grantID: hers.grantID, isVisible: true }
  expect((await chat.api("POST", `/${shown.id}/renew`, renew, ben)).status).toBe(404)
  expect((await chat.api("POST", `/${shown.id}/renew`, renew)).status).toBe(200)
  await chat.api("POST", `/${shown.id}/close`, { grantID: his.grantID }, ben)
  expect((await visit(`${his.origin}/`, { headers: { cookie: hisCookie } })).status).toBe(401)
  expect((await visit(`${hers.origin}/`, { headers: { cookie: herCookie } })).status).toBe(200)
  await app.stop()
})

test("an app that starts again on its port comes back, and an older view of it does not", async () => {
  const chat = await begin()
  const port = await freePort()
  const app = await startApp(port, chat.folder)
  await chat.show(port)
  const [shown] = await chat.list()
  if (!shown) throw new Error("no preview")
  const opened = await chat.open(shown.id)
  const { cookie } = await enter(opened)
  await app.stop()
  expect((await visit(`${opened.origin}/`, { headers: { cookie } })).status).toBeGreaterThanOrEqual(500)
  expect((await chat.list())[0]?.state).not.toBe("live")
  const again = await startApp(port, chat.folder, "Shop 2")
  const back = await Promise.all([chat.check(shown.id), chat.check(shown.id)])
  expect(back.map((each) => each.state)).toEqual(["live", "live"])
  expect(back[0].runID).not.toBe(opened.runID)
  expect((await visit(`${opened.origin}/`, { headers: { cookie } })).status).toBe(401)
  const next = await chat.open(shown.id)
  const entered = await enter(next, cookie)
  expect(await (await visit(`${next.origin}/`, { headers: { cookie: entered.cookie } })).text()).toContain("Shop 2")
  await again.stop()
  expect(await chat.check(shown.id)).toMatchObject({ state: "failed" })
})

test("stop ends the view of everybody, and leaves an app that this chat did not start", async () => {
  const chat = await begin()
  const port = await freePort()
  const app = await startApp(port, chat.folder)
  await chat.show(port)
  const [shown] = await chat.list()
  if (!shown) throw new Error("no preview")
  const opened = await chat.open(shown.id)
  const { cookie } = await enter(opened)
  const stopped = await chat.api("POST", `/${shown.id}/stop`)
  expect(stopped).toMatchObject({ status: 200, body: { state: "stopped", viewers: 0 } })
  expect((await visit(`${opened.origin}/`, { headers: { cookie } })).status).toBe(401)
  expect((await fetch(`http://127.0.0.1:${port}/`)).status).toBe(200)
  expect(await chat.check(shown.id)).toMatchObject({ state: "stopped" })
  await app.stop()
})

test("a stop wins over a check that still looks for the app", async () => {
  const chat = await begin()
  const port = await freePort()
  const app = await startApp(port, chat.folder)
  await chat.show(port)
  const [shown] = await chat.list()
  if (!shown) throw new Error("no preview")
  await app.stop()
  await chat.check(shown.id)
  const checking = chat.check(shown.id)
  // ast-grep-ignore: no-test-sleep -- the state is behind the brain's HTTP API, which has no event for it
  while ((await chat.list())[0]?.state !== "reconnecting") await Bun.sleep(20)
  expect(await chat.api("POST", `/${shown.id}/stop`)).toMatchObject({ body: { state: "stopped" } })
  const again = await startApp(port, chat.folder)
  expect(await checking).toMatchObject({ state: "stopped" })
  expect((await chat.list())[0]).toMatchObject({ state: "stopped" })
  await again.stop()
})

test("behind a proxy that ends TLS, an app keeps the https origin that the browser sees", () => {
  const target = { preview: Preview.ID.create(), brain: Brain.ID.create() }
  const pattern = "https://*.previews.test"
  const origin = Option.getOrThrow(PreviewAddress.originOf(pattern, new URL("https://ren.test"), target))
  expect(origin).toStartWith("https://")
  const found = PreviewAddress.targetOf(pattern, new URL(`${origin.replace("https:", "http:")}/cart`))
  expect(Option.getOrThrow(found)).toEqual({ ...target, origin })
})

test("the agent cannot show an app from outside the chat, and reads why", async () => {
  const chat = await begin()
  const port = await freePort()
  const outside = await realpath(await mkdtemp(join(tmpdir(), "ren-outside-")))
  const app = await startApp(port, outside)
  expect(await chat.show(port)).toContain("chat")
  expect(await chat.list()).toMatchObject([{ state: "failed" }])
  await app.stop()
})

test("a brain that starts again keeps the previews and the access of their viewers", async () => {
  const chat = await begin()
  const port = await freePort()
  const app = await startApp(port, chat.folder)
  await chat.show(port)
  const [shown] = await chat.list()
  if (!shown) throw new Error("no preview")
  const opened = await chat.open(shown.id)
  const { cookie } = await enter(opened)
  await runtime.kill()
  await runtime.start()
  expect(await chat.check(shown.id)).toMatchObject({ id: shown.id, state: "live", runID: opened.runID })
  expect((await visit(`${opened.origin}/`, { headers: { cookie } })).status).toBe(200)
  await app.stop()
})

const tooOld = "Ren on this device is too old to check this. Update Ren on the device and try again."

test("a person and the agent read on which platforms the device can show an app", async () => {
  const chat = await begin()
  const expected = [
    { platform: "web", state: "ready", detail: null, missing: [] },
    { platform: "ios", state: "unsupported", detail: "The iOS Simulator runs only on a Mac.", missing: [] },
    { platform: "android" },
  ]
  expect(await chat.callTool("preview_platforms", { checkAgain: true })).toContain(
    "The iOS Simulator runs only on a Mac.",
  )
  expect(await chat.platforms("read")).toMatchObject(expected)
  expect((await chat.platforms("check")).map((each) => each.platform)).toEqual(["web", "ios", "android"])
})

test("a device with an old Ren says that nobody knows, and to update Ren", async () => {
  const chat = await begin({ hand: oldHand })
  expect(await chat.platforms("read")).toEqual([
    { platform: "web", state: "ready", detail: null, missing: [] },
    { platform: "ios", state: "unableToVerify", detail: tooOld, missing: [] },
    { platform: "android", state: "unableToVerify", detail: tooOld, missing: [] },
  ])
  expect(await chat.callTool("preview_platforms", {})).toContain(tooOld)
})

test("a device that is offline is neither ready nor in need of a setup", async () => {
  const chat = await begin()
  chat.goOffline()
  const found = await chat.platforms("read")
  expect(found.map((each) => each.state)).toEqual(["unableToVerify", "unableToVerify", "unableToVerify"])
  expect(found[0]?.detail).toContain("offline")
})

test("a template that declares a platform without its tools is the problem, not a setup for the person", async () => {
  const fake = TestComputer.make(TestComputer.without(TestComputer.mac, "emulator"))
  const incomplete = ManagedRuntime.make(
    TestHand.layer({
      machineId,
      workspace: directory,
      executor: Layer.fresh(Executor.layer).pipe(Layer.provide(Layer.succeed(Computer.Service, fake.computer))),
    }),
  )
  const readinessOf = async (platforms: Hand.Template["platforms"]) => {
    const chat = await begin({ hand: incomplete, template: { name: "Shop build", platforms } })
    const answer = await chat.callTool("preview_platforms", { checkAgain: true })
    return { answer, found: new Map((await chat.platforms("read")).map((each) => [each.platform, each])) }
  }
  const declared = await readinessOf(["web", "android"])
  expect(declared.found.get("web")).toEqual({ platform: "web", state: "ready", detail: null, missing: [] })
  expect(declared.found.get("android")).toMatchObject({
    state: "unsupported",
    template: "Shop build",
    detail:
      "This is a problem of the machine template “Shop build”: it declares Android, but its machine cannot show it. Android Emulator is missing. An admin must fix the template.",
  })
  expect(declared.answer).toContain("problem of the machine template “Shop build”")
  const undeclared = await readinessOf(["web"])
  expect(undeclared.found.get("android")).toMatchObject({
    state: "setupRequired",
    detail: "Android Emulator is missing.",
  })
  expect(undeclared.found.get("android")).not.toHaveProperty("template")
  await incomplete.dispose()
})

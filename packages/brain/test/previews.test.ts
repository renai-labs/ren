import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test"
import { pageScript } from "@ren/annotations/page-script"
import {
  Computer,
  Executor,
  PreviewPlatforms,
  TestApp,
  TestComputer,
  TestDeviceHub,
  TestHand,
} from "@ren/executor/testing"
import { HandClient } from "@ren/hand-api/hand-client"
import { Brain } from "@ren/schema/brain"
import type { Hand } from "@ren/schema/hand"
import { Machine } from "@ren/schema/machine"
import { Preview } from "@ren/schema/preview"
import { PreviewDevice } from "@ren/schema/preview-device"
import { PreviewPlatform } from "@ren/schema/preview-platform"
import { Session } from "@ren/schema/session"
import { DateTime, Effect, Layer, ManagedRuntime, Option, Redacted, Schema, Stream, Struct } from "effect"
import { TestClock } from "effect/testing"
import { FetchHttpClient } from "effect/http"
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
const handOn = (computer: Computer.Interface) =>
  TestHand.layer({
    machineId,
    workspace: directory,
    executor: Layer.fresh(Executor.layer).pipe(Layer.provide(Layer.succeed(Computer.Service, computer))),
  })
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
  const runTool = async (name: string, input: Readonly<Record<string, unknown>>) => {
    const script = stub.script({ tool: { name, input } })
    const sent = await chat.brain(`/ren/sessions/${sessionId}/messages`, {
      messageId: Session.MessageID.create(),
      prompt: { text: `${script.marker} do it` },
      sender: { userId: "user_ana" },
    })
    expect(sent.status).toBe(200)
    const call = await script.called(2)
    return JSON.stringify(call.body.messages.findLast((message) => message.role === "tool")?.content ?? "")
  }
  const execute = (code: string) => runTool("execute", { code })
  const callTool = (name: string, input: unknown) => execute(`return await tools.ren.${name}(${JSON.stringify(input)})`)
  const infoOf = (answer: { readonly body?: unknown }) => Schema.decodeUnknownSync(Preview.Info)(answer.body)
  return {
    chat,
    folder,
    person,
    api,
    runTool,
    execute,
    callTool,
    show: (port: number, name = "Shop", device: { readonly device?: PreviewDevice.Reference } = {}) =>
      callTool("preview_show", { port, name, ...device }),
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

test("the agent asks a person for what a platform needs, and cannot ask without saying what", async () => {
  const chat = await begin()
  const request = {
    platform: "android",
    ask: "install",
    steps: [{ name: "Android Emulator", detail: "Runs the phone", by: "ren" }],
  }
  const answer = await chat.callTool("preview_request", { request })
  expect(answer).toContain("prq_")
  expect(answer).toContain("Android Emulator")
  expect(await chat.callTool("preview_request", { request: { ...request, steps: [] } })).not.toContain("prq_")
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
  const incomplete = ManagedRuntime.make(handOn(fake.computer))
  const readinessOf = async (platforms: Hand.Template["platforms"]) => {
    const chat = await begin({ hand: incomplete, template: { name: "Shop build", platforms } })
    const answer = await chat.callTool("preview_platforms", { checkAgain: true })
    const launch = await chat.show(await freePort(), "Pixel 9", {
      device: { platform: "android", id: "emulator-5554" },
    })
    return { answer, launch, found: new Map((await chat.platforms("read")).map((each) => [each.platform, each])) }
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
  expect(declared.launch).toContain(declared.found.get("android")?.detail ?? "no words")
  const undeclared = await readinessOf(["web"])
  expect(undeclared.found.get("android")).toMatchObject({
    state: "setupRequired",
    detail: "Android Emulator is missing.",
  })
  expect(undeclared.found.get("android")).not.toHaveProperty("template")
  expect(undeclared.launch).toContain("Android Emulator is missing.")
  await incomplete.dispose()
})

test("the agent reads that Ren cannot show a simulator yet, and the check still answers for iOS", async () => {
  const mac = ManagedRuntime.make(handOn(TestComputer.make(TestComputer.mac).computer))
  const chat = await begin({ hand: mac })
  const answer = await chat.show(await freePort(), "iPhone 17", {
    device: { platform: "ios", id: "0A1B2C3D-0000-4000-8000-0123456789AB" },
  })
  expect(answer).toContain("Ren cannot show an iOS simulator yet")
  await chat.callTool("preview_platforms", {})
  expect(await chat.platforms("read")).toContainEqual({ platform: "ios", state: "ready", detail: null, missing: [] })
  await mac.dispose()
})

for (const platform of ["android", "ios"] as const) {
  const label = PreviewPlatform.labels[platform]
  const command = TestComputer.commandOf[platform]

  test(`a chat uses files, commands and a web preview while its device checks ${label}, after the time limit and after a reconnect`, async () => {
    const fake = TestComputer.make(
      TestComputer.having(TestComputer.mac, { commands: { [command]: TestComputer.hangs } }),
    )
    const held = ManagedRuntime.make(handOn(fake.computer).pipe(Layer.provideMerge(TestClock.layer())))
    const chat = await begin({ hand: held })
    const port = await freePort()
    const app = await startApp(port, chat.folder)
    const tries = () => fake.ran.filter((line) => line === command).length
    const stateOf = async () => (await chat.platforms("read")).find((each) => each.platform === platform)?.state
    const timeOut = () => held.runPromise(TestClock.adjust(PreviewPlatforms.checkWithin))
    const works = async (round: string) => {
      await chat.runTool("write", { path: `${round}.txt`, content: `kept ${round}` })
      expect(await chat.runTool("read", { path: `${round}.txt` })).toContain(`kept ${round}`)
      expect(
        await chat.runTool("shell", { command: `echo "$((40 + 2)) ${round}"`, description: "Add two numbers" }),
      ).toContain(`42 ${round}`)
      await chat.show(port)
      const shown = (await chat.list()).at(0)
      if (!shown) throw new Error("no preview")
      expect(shown.state).toBe("live")
      const opened = await chat.open(shown.id)
      const { cookie } = await enter(opened)
      expect((await visit(`${opened.origin}/`, { headers: { cookie } })).status).toBe(200)
    }

    await works("connected")
    expect(await stateOf()).toBe("checking")
    expect(tries()).toBe(1)
    await timeOut()
    expect(await stateOf()).toBe("unableToVerify")
    await works("timed-out")

    await runtime.kill()
    await runtime.start()
    await works("connected-again")
    expect(await stateOf()).toBe("checking")
    expect(tries()).toBe(2)
    await timeOut()
    expect(await stateOf()).toBe("unableToVerify")
    await works("timed-out-again")

    await app.stop()
    await held.dispose()
  })
}

const startDeviceHub = async (chat: Awaited<ReturnType<typeof begin>>) => {
  const consolePort = await freePort()
  const port = await freePort()
  await hand.runPromise(
    Effect.gen(function* () {
      const url = yield* TestHand.url
      const access = yield* TestHand.access({
        url,
        machineId,
        brain: chat.chat.brainId,
        directory: chat.folder,
      })
      const client = yield* HandClient.make({
        url: new URL(url),
        token: Effect.succeed(Redacted.value(access.token)),
      })
      const spawned = yield* client["process.spawn"]({
        command: "sh",
        arguments: TestDeviceHub.command,
        variables: { HUB_SOURCE: TestDeviceHub.source, HUB_CONSOLE_PORT: String(consolePort), HUB_PORT: String(port) },
        sessionID: Session.ID.make(chat.chat.id),
      })
      yield* client["process.output"]({ id: spawned.id }).pipe(
        Stream.filter((event) => event.type === "stdout"),
        Stream.runHead,
      )
    }).pipe(Effect.scoped, Effect.provide(FetchHttpClient.layer)),
  )
  return { port, device: { platform: "android", id: `emulator-${consolePort}` } as const }
}

test("a person watches the emulator that the agent shows, until their access ends", async () => {
  const chat = await begin()
  const hub = await startDeviceHub(chat)
  expect(await chat.show(hub.port, "Pixel 9", { device: hub.device })).toContain("Pixel 9, Android 16.0")
  const [shown] = await chat.list()
  if (!shown) throw new Error("no preview")
  expect(shown).toMatchObject({ kind: "android", name: "Pixel 9", state: "live", address: "Pixel 9, Android 16.0" })
  expect((await chat.api("POST", `/${shown.id}/open`, { isTab: true })).status).toBe(409)

  const watch = (opened: Preview.Opened, origin = host) => {
    const url = new URL(opened.url)
    const socket = new WebSocket(`${runtime.url.replace("http", "ws")}${url.pathname}${url.search}`, {
      headers: { origin, host: url.host },
    })
    socket.binaryType = "arraybuffer"
    const picture = new Promise<PreviewDevice.VideoFrame | undefined>((resolve) =>
      socket.addEventListener("message", (event: MessageEvent<unknown>) => {
        if (event.data instanceof ArrayBuffer) resolve(PreviewDevice.decodeVideo(event.data))
      }),
    )
    const holder = new Promise<string | null>((resolve) =>
      socket.addEventListener("message", (event: MessageEvent<unknown>) => {
        if (typeof event.data !== "string") return
        const message = Schema.decodeUnknownSync(Schema.fromJsonString(PreviewDevice.ToViewer))(event.data)
        if (message.type === "control" && message.control.holder) resolve(message.control.holder.kind)
      }),
    )
    const closed = new Promise<number>((resolve) => socket.addEventListener("close", (event) => resolve(event.code)))
    return { socket, picture, holder, closed }
  }
  const opened = await chat.open(shown.id)
  expect((await visit(opened.url)).status).toBe(404)
  expect((await visit(`${opened.origin}/`)).status).toBe(404)
  expect((await visit(`${opened.origin}/.ren/open${new URL(opened.url).search}`)).status).toBe(404)
  const view = watch(opened)
  expect(await view.picture).toMatchObject({ kind: "key", bytes: new Uint8Array(TestDeviceHub.picture) })
  expect(await watch(opened).closed).not.toBe(1000)
  expect(await watch(await chat.open(shown.id), "https://evil.test").closed).not.toBe(1000)

  const renamed = await chat.show(hub.port, "Pixel 9", { device: { ...hub.device, app: "com.shop" } })
  expect(renamed).toContain(shown.id)
  const act = (action: PreviewDevice.Action) =>
    `await tools.ren.preview_act(${JSON.stringify({ previewID: shown.id, action })})`
  const looked = await chat.execute(
    `const seen = ${act({ type: "look" })}; ${act({ type: "button", button: "home" })}; return seen`,
  )
  expect(looked).toContain("com.shop:id/title")
  expect(await chat.show(hub.port, "Pixel 9", { device: hub.device })).toContain(shown.id)
  expect(await chat.execute(`${act({ type: "restartApp" })}; return "app started again"`)).toContain(
    "app started again",
  )
  expect(await view.holder).toBe("agent")

  expect((await chat.api("POST", `/${shown.id}/close`, { grantID: opened.grantID })).status).toBe(204)
  expect(await view.closed).not.toBe(1000)
  const other = watch(await chat.open(shown.id))
  await other.picture
  expect(await chat.api("POST", `/${shown.id}/stop`)).toMatchObject({ status: 200, body: { state: "stopped" } })
  expect(await other.closed).not.toBe(1000)
  expect(await fetch(`http://127.0.0.1:${hub.port}/api/devices`).catch(() => "stopped")).toBe("stopped")
})

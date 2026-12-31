import { afterEach, expect, setDefaultTimeout, test } from "bun:test"
import { mkdtemp } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"

setDefaultTimeout(20_000)

const path = (name: string) => fileURLToPath(new URL(`./lib/${name}.ts`, import.meta.url))

const stops: Array<() => unknown> = []

afterEach(async () => {
  for (const stop of stops.splice(0)) await stop()
})

const minute = 60_000

const quote = (text: string) => `'${text.replaceAll("'", `'\\''`)}'`

const fileOf = (version: string) =>
  `#!/bin/sh\nexec ${quote(process.execPath)} ${quote(path("fake-program"))} ${version}\n`

const connected = async (first: string) => {
  const state = { version: first, downloadsToRefuse: 0 }
  const events: Array<string> = []
  const waiting: Array<() => void> = []
  const asked: Array<unknown> = []
  const askers: Array<(what: unknown) => void> = []
  const changed = () => {
    for (const look of waiting.splice(0)) look()
  }
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    idleTimeout: 0,
    fetch: async (request) => {
      const url = new URL(request.url)
      if (url.pathname === "/device-program") {
        events.push(`Ren named ${state.version}`)
        changed()
        return Response.json({
          version: state.version,
          url: `${url.origin}/file/${state.version}`,
          sha256: new Bun.CryptoHasher("sha256").update(fileOf(state.version)).digest("hex"),
          sizeBytes: fileOf(state.version).length,
          isRequired: false,
        })
      }
      if (url.pathname.startsWith("/file/")) {
        state.downloadsToRefuse -= 1
        return state.downloadsToRefuse >= 0
          ? new Response(null, { status: 503 })
          : new Response(fileOf(url.pathname.slice("/file/".length)))
      }
      if (url.pathname === "/events") {
        const said = await request.json()
        events.push(`${said.version} ${said.event}`)
        changed()
        return new Response()
      }
      const next = asked.shift()
      return Response.json(next ?? (await new Promise((resolve) => askers.push(resolve))))
    },
  })
  const home = await mkdtemp(join(tmpdir(), "ren-device-"))
  const start = (options: { readonly downloadsToRefuse: number } = { downloadsToRefuse: 0 }) => {
    Object.assign(state, options)
    const advanced: Array<() => void> = []
    const child = Bun.spawn([process.execPath, path("device-run")], {
      env: { ...process.env, HOME: home, CONTROL: server.url.origin },
      stdin: "ignore",
      stdout: "ignore",
      stderr: "pipe",
      ipc: () => advanced.shift()?.(),
    })
    stops.push(
      () => server.stop(true),
      () => child.kill("SIGKILL"),
    )
    void (async () => {
      for await (const part of child.stderr) {
        events.push(...new TextDecoder().decode(part).split("\n").filter(Boolean))
        changed()
      }
    })()
    return (ms: number) =>
      new Promise<void>((resolve) => {
        advanced.push(resolve)
        child.send({ advance: ms })
      })
  }
  // oxlint-disable-next-line ren/no-comments -- Takes everything that happened up to the text.
  const sees = async (text: string): Promise<ReadonlyArray<string>> => {
    const index = events.findIndex((event) => event.includes(text))
    if (index !== -1) return events.splice(0, index + 1)
    await new Promise<void>((resolve) => waiting.push(resolve))
    return sees(text)
  }
  // oxlint-disable-next-line ren/no-comments -- The end of a program is no event that the test sees, and `ren` then waits for a moment of its own clock.
  const seesAfter = async (advance: (ms: number) => Promise<void>, text: string): Promise<ReadonlyArray<string>> => {
    if (events.some((event) => event.includes(text))) return sees(text)
    await advance(1)
    return seesAfter(advance, text)
  }
  const ask = (what: unknown) => {
    const asker = askers.shift()
    if (asker) asker(what)
    else asked.push(what)
  }
  const release = (version: string) => {
    state.version = version
  }
  const says = (type: string) => ask({ send: { type, reason: "test" } })
  return {
    start,
    sees,
    seesAfter,
    release,
    says,
    // oxlint-disable-next-line ren/no-comments -- `ren` asks for the newest version at each connection.
    offers: async (version: string) => {
      release(version)
      says("online")
      await sees("updateReady")
    },
    exits: (code: number) => ask({ exit: code }),
  }
}

test("an update that loses its connection within a minute is not kept: after its crashes the version before runs again", async () => {
  const laptop = await connected("one")
  const advance = laptop.start({ downloadsToRefuse: 1 })
  await laptop.sees("could not be downloaded. Trying again")
  await advance(5000)
  await laptop.sees("one started")
  laptop.says("online")
  await laptop.sees("● Connected")
  await advance(minute)
  await laptop.offers("two")
  laptop.exits(75)
  await laptop.seesAfter(advance, "two started")
  laptop.says("online")
  await laptop.sees("● Connected")
  await advance(minute / 2)
  laptop.says("offline")
  await laptop.sees("○ Connection lost")
  await advance(minute)
  for (const wait of [1000, 2000]) {
    laptop.exits(9)
    await laptop.seesAfter(advance, "Starting it again")
    await advance(wait)
    await laptop.seesAfter(advance, "two started")
  }
  laptop.exits(9)
  await laptop.seesAfter(advance, "The version from before goes on")
  await laptop.sees("one started")
})

test("an update that Ren took back while a command ran never starts", async () => {
  const laptop = await connected("one")
  const advance = laptop.start()
  await laptop.sees("one started")
  laptop.says("online")
  await laptop.sees("● Connected")
  await laptop.offers("two")
  laptop.release("one")
  laptop.says("online")
  await laptop.sees("Ren named one")
  laptop.exits(75)
  expect(await laptop.seesAfter(advance, "started")).not.toContain("two started")
  laptop.says("online")
  await laptop.sees("● Connected")
  await laptop.offers("two")
  laptop.release("one")
  laptop.exits(75)
  expect(await laptop.seesAfter(advance, "started")).not.toContain("two started")
})

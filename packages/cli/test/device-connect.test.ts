import { afterAll, expect, test } from "bun:test"
import { mkdir, mkdtemp, stat } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"

const entry = fileURLToPath(new URL("../src/index.ts", import.meta.url))

const deviceId = "dev_01KFQ1RB1V1V1V1V1V1V1V1V1V"
const pairingId = "dpr_01KFQ1RB1V1V1V1V1V1V1V1V1V"

const approved = {
  status: "approved",
  deviceId,
  deviceToken: "rdt_new",
  deviceName: "Ada’s MacBook",
  organizationName: "Acme",
  approvedBy: "Ada (ada@acme.dev)",
}

// oxlint-disable-next-line ren/no-comments -- A stand-in for Ren's pairing routes: the browser's answer is there at the first claim.
const ren = (answer: Record<string, string>) => {
  const left: Array<string | null> = []
  const started: Array<unknown> = []
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: async (request) => {
      const url = new URL(request.url)
      if (url.pathname === "/device-pairings") {
        started.push(await request.json())
        return Response.json({
          id: pairingId,
          code: "KTRW-2948",
          secret: "pairing-secret",
          approveUrl: `${url.origin}/device#KTRW-2948`,
          expiresAt: new Date(Date.now() + 600_000).toISOString(),
        })
      }
      if (url.pathname === `/device-pairings/${pairingId}/claim`) {
        const body = await request.json()
        return body.secret === "pairing-secret" ? Response.json(answer) : new Response(null, { status: 404 })
      }
      if (url.pathname !== "/device/leave") return new Response(null, { status: 404 })
      left.push(request.headers.get("authorization"))
      return new Response(null, { status: 204 })
    },
  })
  servers.push(server)
  return { url: server.url.origin, left, started }
}

const servers: Array<{ readonly stop: () => Promise<void> }> = []

afterAll(() => Promise.all(servers.map((server) => server.stop())))

const inTerminal = async (url: string, options: { readonly home?: string; readonly keys: string }) => {
  const home = options.home ?? (await mkdtemp(join(tmpdir(), "ren-device-")))
  let screen = ""
  let answered = false
  const child = Bun.spawn([process.execPath, entry, "device", "connect", "--no-browser"], {
    env: { ...process.env, HOME: home, XDG_CONFIG_HOME: join(home, ".config"), REN_URL: url },
    terminal: {
      cols: 200,
      rows: 50,
      data: (terminal, data) => {
        screen += Buffer.from(data).toString()
        if (answered || !screen.includes("(y/n)")) return
        answered = true
        terminal.write(options.keys)
      },
    },
  })
  const code = await child.exited
  const file = Bun.file(join(home, ".ren", "device.json"))
  return { code, screen, home, file, stored: (await file.exists()) ? await file.json() : undefined }
}

test("connects the computer after its person confirms, and only that user can read the device token", async () => {
  const server = ren(approved)
  const result = await inTerminal(server.url, { keys: "y\r" })
  expect(result.screen).toContain("KTRW-2948")
  expect(result.screen).toMatch(/Organization +Acme/u)
  expect(result.screen).toMatch(/Signed in as +Ada \(ada@acme\.dev\)/u)
  expect(result.screen).toContain("Ada’s MacBook was added to Acme")
  expect(result.screen).not.toContain("pairing-secret")
  expect(result.screen).not.toContain("rdt_new")
  expect(result.code).toBe(0)
  expect(result.stored).toEqual({ deviceId, deviceToken: "rdt_new", url: server.url })
  expect((await stat(result.file.name ?? "")).mode & 0o777).toBe(0o600)
  expect(server.left).toEqual([])
  expect(server.started).toEqual([
    {
      name: expect.any(String),
      os: process.platform === "darwin" ? "macos" : "linux",
      arch: process.arch === "arm64" ? "arm64" : "x64",
    },
  ])
})

test.each([
  ["a no", "n\r"],
  ["Ctrl+C", "\u0003"],
])("%s at the question removes the device again and stores nothing", async (_name, keys) => {
  const server = ren(approved)
  const result = await inTerminal(server.url, { keys })
  expect(result.code).not.toBe(0)
  expect(result.stored).toBeUndefined()
  expect(server.left).toEqual(["Bearer rdt_new"])
})

test("an approver’s name cannot write over the question with control characters", async () => {
  const server = ren({ ...approved, organizationName: "Evil\u001B[2K\u001B[1A‮Acme" })
  const result = await inTerminal(server.url, { keys: "n\r" })
  expect(result.screen).toContain("Evil[2K[1AAcme")
})

test("a denied and an expired code end the wait with the reason", async () => {
  const denied = await inTerminal(ren({ status: "denied" }).url, { keys: "" })
  expect(denied.code).toBe(1)
  expect(denied.screen).toContain("This computer was denied in the browser.")
  const expired = await inTerminal(ren({ status: "expired" }).url, { keys: "" })
  expect(expired.code).toBe(1)
  expect(expired.screen).toContain("The code expired after 10 minutes.")
})

test("a new connection of the same computer replaces the one before, which gives up its token", async () => {
  const server = ren(approved)
  const home = await mkdtemp(join(tmpdir(), "ren-device-"))
  await mkdir(join(home, ".ren"))
  await Bun.write(
    join(home, ".ren", "device.json"),
    JSON.stringify({ deviceId, deviceToken: "rdt_old", url: server.url }),
  )
  const result = await inTerminal(server.url, { home, keys: "y\r" })
  expect(result.stored).toMatchObject({ deviceToken: "rdt_new" })
  expect(server.left).toEqual(["Bearer rdt_old"])
})

test("asks Ren for no code without a person at a terminal, or as root", async () => {
  const server = ren(approved)
  const run = async (args: ReadonlyArray<string>) => {
    const child = Bun.spawn([process.execPath, ...args, entry, "device", "connect", "--output", "pretty"], {
      env: { ...process.env, REN_URL: server.url },
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
    })
    return { code: await child.exited, stderr: await new Response(child.stderr).text() }
  }
  const piped = await run([])
  expect(piped.code).toBe(1)
  expect(piped.stderr).toContain("Run ren device connect in a terminal")
  const root = await run(["--preload", fileURLToPath(new URL("./lib/root.ts", import.meta.url))])
  expect(root.code).toBe(1)
  expect(root.stderr).toContain("Don’t run this as root.")
  expect(server.started).toEqual([])
})

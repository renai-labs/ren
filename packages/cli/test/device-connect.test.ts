import { afterAll, expect, test } from "bun:test"
import { chmod, mkdir, mkdtemp, readdir, stat } from "node:fs/promises"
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
const ren = (
  answer: Record<string, string>,
  program?: { readonly served: string; readonly named?: string },
  options: { leavesToRefuse: number } = { leavesToRefuse: 0 },
) => {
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
      if (program && url.pathname === "/device-program") {
        const named = program.named ?? program.served
        return Response.json({
          version: "aaaaaaaaaaaaaaaa",
          url: `${url.origin}/file`,
          sha256: new Bun.CryptoHasher("sha256").update(named).digest("hex"),
          sizeBytes: named.length,
          isRequired: false,
        })
      }
      if (program && url.pathname === "/file") return new Response(program.served)
      if (url.pathname !== "/device/leave")
        return Response.json({ _tag: "NotFoundError", message: "Not found" }, { status: 404 })
      options.leavesToRefuse -= 1
      if (options.leavesToRefuse >= 0) return new Response(null, { status: 503 })
      left.push(request.headers.get("authorization"))
      return new Response(null, { status: 204 })
    },
  })
  servers.push(server)
  return { url: server.url.origin, left, started }
}

const servers: Array<{ readonly stop: () => Promise<void> }> = []

afterAll(() => Promise.all(servers.map((server) => server.stop())))

const inTerminal = async (
  url: string,
  options: {
    readonly home?: string
    readonly keys: string
    readonly on?: string
    readonly args?: ReadonlyArray<string>
  },
) => {
  const home = options.home ?? (await mkdtemp(join(tmpdir(), "ren-device-")))
  let screen = ""
  let answered = false
  const child = Bun.spawn([process.execPath, entry, "device", "connect", "--no-browser", ...(options.args ?? [])], {
    env: { ...process.env, HOME: home, XDG_CONFIG_HOME: join(home, ".config"), REN_URL: url },
    terminal: {
      cols: 200,
      rows: 50,
      data: (terminal, data) => {
        screen += Buffer.from(data).toString()
        if (answered || !screen.includes(options.on ?? "(y/n)")) return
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
  expect(result.screen).toContain("This Ren has no program for this computer.")
  expect(result.stored).toEqual({
    deviceId,
    deviceToken: "rdt_new",
    url: server.url,
    name: "Ada’s MacBook",
    organization: "Acme",
  })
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

test("a no reaches a Ren that did not answer at first, and one that never answers is no secret", async () => {
  const slow = ren(approved, undefined, { leavesToRefuse: 1 })
  expect((await inTerminal(slow.url, { keys: "n\r" })).screen).not.toContain("Ren could not be told")
  expect(slow.left).toEqual(["Bearer rdt_new"])
  const down = ren(approved, undefined, { leavesToRefuse: Number.POSITIVE_INFINITY })
  const result = await inTerminal(down.url, { keys: "n\r" })
  expect(result.screen).toContain(`Remove it in ${down.url}/settings/machines`)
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

test("a computer that is connected needs no code again, and a new code replaces the connection before", async () => {
  const server = ren(approved)
  const home = await mkdtemp(join(tmpdir(), "ren-device-"))
  await mkdir(join(home, ".ren"))
  await Bun.write(
    join(home, ".ren", "device.json"),
    JSON.stringify({ deviceId, deviceToken: "rdt_old", url: server.url }),
  )
  const same = await inTerminal(server.url, { home, keys: "" })
  expect(same.screen).not.toContain("KTRW-2948")
  expect(same.stored).toMatchObject({ deviceToken: "rdt_old" })
  const result = await inTerminal(server.url, { home, keys: "y\r", args: ["--new-code"] })
  expect(result.stored).toMatchObject({ deviceToken: "rdt_new" })
  expect(server.left).toEqual(["Bearer rdt_old"])
})

test("asks Ren for no code without a person at a terminal, or as root", async () => {
  const server = ren(approved)
  const home = await mkdtemp(join(tmpdir(), "ren-device-"))
  const run = async (args: ReadonlyArray<string>) => {
    const child = Bun.spawn([process.execPath, ...args, entry, "device", "connect", "--output", "pretty"], {
      env: { ...process.env, HOME: home, REN_URL: server.url },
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

const script = (home: string) => `#!/bin/sh\ntouch ${join(home, "it-ran")}\n`

test.each([
  ["another file", (home: string) => ({ named: script(home), served: script(home).replace("it-ran", "it-run") })],
  ["half of the file", (home: string) => ({ named: script(home), served: script(home).slice(0, 20) })],
  [
    "a file that goes on",
    (home: string) => ({ named: script(home), served: `${script(home)}touch ${join(home, "more")}\n` }),
  ],
])("a download that is %s never starts, and nothing of it stays", async (_name, program) => {
  const home = await mkdtemp(join(tmpdir(), "ren-device-"))
  const result = await inTerminal(ren(approved, program(home)).url, { home, keys: "y\r" })
  expect(result.code).toBe(1)
  expect(result.screen).toMatch(/The download is (not the program that Ren named|larger than Ren said)/u)
  expect(await readdir(home)).toEqual([".ren"])
  expect(await readdir(join(home, ".ren", "bin"))).toEqual([])
})

test("other users of the computer cannot write where the program and the device token are", async () => {
  const home = await mkdtemp(join(tmpdir(), "ren-device-"))
  await mkdir(join(home, ".ren", "bin"), { recursive: true })
  await Promise.all([".ren", ".ren/bin"].map((folder) => chmod(join(home, folder), 0o777)))
  await inTerminal(ren(approved).url, { home, keys: "y\r" })
  const modes = await Promise.all([".ren", ".ren/bin"].map(async (folder) => (await stat(join(home, folder))).mode))
  expect(modes.map((mode) => mode & 0o777)).toEqual([0o700, 0o700])
  for (const mode of [0o777, 0o770]) {
    await chmod(home, mode)
    const refused = await inTerminal(ren(approved).url, { home, keys: "y\r" })
    expect(refused.screen).toContain("Other users of this computer can write in")
    expect(refused.screen).not.toContain("KTRW-2948")
  }
})

test("a program is not taken from a server without HTTPS on another computer", async () => {
  const result = await inTerminal("http://ren.example.com", { keys: "" })
  expect(result.code).toBe(1)
  expect(result.screen).toContain("has no HTTPS")
})

test("without a network at the start it says so, tries again, and stops at Ctrl+C", async () => {
  const home = await mkdtemp(join(tmpdir(), "ren-device-"))
  const closed = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response() })
  const url = closed.url.origin
  await closed.stop(true)
  await mkdir(join(home, ".ren"))
  await Bun.write(join(home, ".ren", "device.json"), JSON.stringify({ deviceId, deviceToken: "rdt_old", url }))
  const result = await inTerminal(url, { home, keys: "\u0003", on: "Trying again" })
  expect(result.screen).toContain("Ren can’t be reached. Trying again…")
  expect(result.screen).not.toContain("rdt_old")
  expect(result.stored).toMatchObject({ deviceToken: "rdt_old" })
})

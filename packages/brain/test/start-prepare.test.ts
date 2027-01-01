import { afterAll, describe, expect, test } from "bun:test"
import { Processes } from "@ren/executor/testing"
import { HandApi } from "@ren/hand-api/hand-api"
import { Bundle } from "@ren/schema/bundle"
import { Effect, Schema, Struct } from "effect"
import { createHash } from "node:crypto"
import { chmod, mkdir, mkdtemp, readdir, readFile, realpath, rm, symlink, utimes } from "node:fs/promises"
import { tmpdir } from "node:os"
import { basename, dirname, join } from "node:path"
import { Entrypoints } from "../machine/entrypoints.js"
import { MachineStart } from "../machine/start.js"

const start = join(import.meta.dir, "../machine/start.ts")

const work = await realpath(await mkdtemp(join(tmpdir(), "ren-prepare-")))

afterAll(() => rm(work, { recursive: true, force: true }))

const archives = new Map<string, Uint8Array>()

const requests: Array<string> = []

// oxlint-disable-next-line ren/no-comments -- A download of a held path waits until the test releases it; `arrived` has one promise per request, which resolves when that request arrives.
const held = new Map<
  string,
  {
    readonly arrived: readonly [PromiseWithResolvers<void>, PromiseWithResolvers<void>]
    readonly released: Promise<void>
  }
>()

// oxlint-disable-next-line ren/no-comments -- How many of the next answers for a path end in the middle of the archive.
const cuts = new Map<string, number>()

// oxlint-disable-next-line ren/no-comments -- What the programs of one machine tell the test: each start posts a line to /reports/<machine>/<program>.
const reports = new Map<
  string,
  { readonly push: (line: string) => void; readonly first: (times: number) => Promise<ReadonlyArray<string>> }
>()

const reportsOf = (key: string) => {
  const existing = reports.get(key)
  if (existing) return existing
  const lines: Array<string> = []
  const waiting: Array<() => void> = []
  const made = {
    push: (line: string) => {
      lines.push(line.trim())
      for (const wake of waiting.splice(0)) wake()
    },
    first: async (times: number): Promise<ReadonlyArray<string>> => {
      if (lines.length >= times) return lines.slice(0, times)
      await new Promise<void>((wake) => waiting.push(wake))
      return made.first(times)
    },
  }
  reports.set(key, made)
  return made
}

const reported = (home: string, program: string, times: number) =>
  reportsOf(`${basename(home)}/${program}`).first(times)

// oxlint-disable-next-line ren/no-comments -- The bucket, as a signed link reaches it: any path that holds an archive answers it.
const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch: async (request) => {
    const path = new URL(request.url).pathname
    if (path.startsWith("/reports/")) {
      reportsOf(path.slice("/reports/".length)).push(await request.text())
      return new Response()
    }
    requests.push(path)
    const hold = held.get(path)
    if (hold) {
      hold.arrived[requests.filter((each) => each === path).length - 1]?.resolve()
      await hold.released
    }
    const body = archives.get(path)
    const left = cuts.get(path) ?? 0
    if (body && left > 0) {
      cuts.set(path, left - 1)
      return new Response(body.slice(0, body.length / 2))
    }
    return body ? new Response(body) : new Response(null, { status: 404 })
  },
})

afterAll(() => server.stop(true))

// oxlint-disable-next-line ren/no-comments -- Runs start.js or start.sh in its own process group, so the end of the tests stops it and everything it started.
const running: Array<Bun.Subprocess> = []

afterAll(() => {
  for (const machine of running) Bun.spawnSync(["kill", "-KILL", `-${machine.pid}`])
})

const versionOf = (name: string) => name.padStart(16, "0")

// oxlint-disable-next-line ren/no-comments -- Packs files into an archive that the fake bucket serves, and gives its bundle with the dependencies it unpacks onto.
const bundle = async (
  kind: Bundle.Kind,
  name: string,
  files: Readonly<Record<string, string>>,
  dependencies = "d1",
) => {
  const tree = join(work, `${kind}-${name}`)
  await Promise.all(
    Object.entries({
      ...(kind === "dependencies" && {
        "packages/brain/node_modules/@anthropic-ai/claude-agent-sdk/package.json": '{"version":"1"}',
      }),
      ...(kind === "claude" && { "package.json": '{"version":"1"}' }),
      ...(kind === "starter" && { "iron-proxy": "#!/bin/sh\nexit 0" }),
      ...files,
    }).map(async (entry) => {
      await mkdir(join(tree, entry[0], ".."), { recursive: true })
      await Bun.write(join(tree, entry[0]), entry[1])
      if (entry[0] === "iron-proxy" || entry[0] === "claude") await chmod(join(tree, entry[0]), 0o755)
    }),
  )
  const archive = `${tree}.tar.gz`
  await Bun.$`tar -czf ${archive} -C ${tree} .`.quiet()
  const bytes = await Bun.file(archive).bytes()
  const version = versionOf(name)
  const path = `/bundles/${Bundle.keyOf({ kind, version })}`
  archives.set(path, bytes)
  return {
    kind,
    version,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    url: `${server.url.origin}${path}`,
    tree: kind === "brain" || kind === "executor" ? `${version}-${versionOf(dependencies)}` : version,
  } satisfies Bundle.Download
}

const encoded = (bundles: ReadonlyArray<Bundle.Download>) => Schema.encodeSync(Bundle.Downloads)(bundles)

const prepare = (home: string, bundles: ReadonlyArray<Bundle.Download>) =>
  MachineStart.prepare(home, bundles).then(
    () => true,
    () => false,
  )

// oxlint-disable-next-line ren/no-comments -- Ends when a prepare or an update says that it waits, or when it ends.
const waits = async (stderr: ReadableStream<Uint8Array>) => {
  const reader = stderr.getReader()
  const decoder = new TextDecoder()
  const read = async (text: string): Promise<void> => {
    if (text.includes("waits")) return
    const chunk = await reader.read()
    if (!chunk.done) return read(text + decoder.decode(chunk.value))
  }
  await read("")
}

const versionIn = (home: string, kind: string) => readFile(join(home, ".ren", `${kind}.version`), "utf8")

const dependencies = await bundle("dependencies", "d1", { "node_modules/shared/index.js": "export const shared = 1" })

const brain = await bundle("brain", "b1", { "packages/cell/src/bun.ts": "export {}" })

const executor = await bundle("executor", "e1", { "packages/executor/src/main.ts": "export {}" })

// oxlint-disable-next-line ren/no-comments -- start.js with a fake bun first on PATH.
const started = async (home: string, env: Readonly<Record<string, string>>, fakeBun: string) => {
  const bin = join(home, "bin")
  await mkdir(join(home, ".ren"), { recursive: true })
  await Bun.write(join(bin, "bun"), fakeBun)
  await Bun.$`chmod +x ${join(bin, "bun")}`
  const machine = Bun.spawn(["perl", "-e", "setpgrp; exec @ARGV", process.execPath, start], {
    env: {
      ...env,
      HOME: home,
      REN_BUNDLES: encoded([dependencies, brain, executor]),
      REPORTS: `${server.url.origin}/reports/${basename(home)}`,
      PATH: `${bin}:${process.env.PATH}`,
    },
    stdout: "ignore",
    stderr: "ignore",
  })
  running.push(machine)
}

describe("start.js prepare", () => {
  test("rolling back to a frozen release drops the separate claude and restores it on repair", async () => {
    const home = await mkdtemp(join(work, "home-"))
    const current = [
      await starter("c7"),
      dependencies,
      await bundle("claude", "c6", { claude: "current" }),
      brain,
      executor,
    ]
    await MachineStart.prepare(home, current)
    const old = await bundle("brain", "b0", { "packages/cell/src/bun.ts": "export {}" })
    await MachineStart.prepare(home, [dependencies, old, executor])
    expect(await Bun.file(join(home, ".ren/claude.version")).exists()).toBe(false)
    expect(await versionIn(home, "brain")).toBe(old.tree)
    await MachineStart.prepare(home, current)
    expect(await versionIn(home, "claude")).toBe(versionOf("c6"))
  })
  test("a failed activation leaves one complete generation, and retry reconciles the running executor", async () => {
    const home = await mkdtemp(join(work, "home-"))
    const ren = join(home, ".ren")
    const before = await starter("ac")
    const after = await starter("ad")
    const claude = await bundle("claude", "c4", { claude: "first" })
    const next = await bundle("claude", "c5", { claude: "second" })
    await MachineStart.prepare(home, [before, dependencies, claude, brain, executor])
    await mkdir(join(ren, "current.next"))
    const release = [after, dependencies, next, brain, executor]
    expect(await prepare(home, release)).toBe(false)
    expect([await versionIn(home, "starter"), await versionIn(home, "claude")]).toEqual([before.tree, claude.tree])
    await rm(join(ren, "current.next"), { recursive: true })
    await MachineStart.prepare(home, release)
    const old = Bun.spawn(["sleep", "30"])
    try {
      await Bun.write(join(ren, "executor.pid"), String(old.pid))
      await Bun.write(
        join(ren, "executor.running"),
        JSON.stringify({ pid: old.pid, tree: executor.tree, starter: before.tree }),
      )
      await MachineStart.prepare(home, release)
      expect(await old.exited).not.toBe(0)
      expect(await Bun.file(join(ren, "code/starter", before.tree, ".ready")).exists()).toBe(true)
    } finally {
      old.kill()
    }
  })
  test("an archive cannot link a file outside the installed tree", async () => {
    const home = await mkdtemp(join(work, "home-"))
    await mkdir(join(work, "brain-bd"))
    await symlink("../../outside", join(work, "brain-bd/escape"))
    const unsafe = await bundle("brain", "bd", { "packages/cell/src/bun.ts": "export {}" })
    expect(await prepare(home, [dependencies, unsafe, executor])).toBe(false)
  })
  test("a checked but corrupt archive reports tar's error and releases space, including staging abandoned at a crash", async () => {
    const home = await mkdtemp(join(work, "home-"))
    const code = join(home, ".ren/code")
    const broken = await bundle("brain", "ba", { "packages/cell/src/bun.ts": "export {}" })
    const bytes = new TextEncoder().encode("broken")
    archives.set(new URL(broken.url).pathname, bytes)
    await Bun.write(join(code, "downloads/abandoned.tar.gz.part"), "old")
    await Bun.write(join(code, "brain/abandoned.part/file"), "old")
    const failure = MachineStart.prepare(home, [
      dependencies,
      { ...broken, sha256: createHash("sha256").update(bytes).digest("hex") },
      executor,
    ])
    await expect(failure).rejects.toThrow(/tar:|archive format|gzip:/iu)
    expect(await readdir(join(code, "downloads"))).toEqual([])
    expect(await readdir(join(code, "brain"))).toEqual([])
  })

  test("an abandoned lock with no pid does not strand the next prepare", async () => {
    const home = await mkdtemp(join(work, "home-"))
    await mkdir(join(home, ".ren/code/.lock"), { recursive: true })
    expect(await prepare(home, [dependencies, brain, executor])).toBe(true)
  })

  test("a wrong tree, a duplicate or incomplete release and an unsafe download fail before any writes", async () => {
    const home = await mkdtemp(join(work, "home-"))
    requests.length = 0
    for (const parts of [
      [dependencies, { ...brain, tree: "../../outside" }, executor],
      [dependencies, brain, brain, executor],
      [brain, executor],
      [dependencies, { ...brain, url: "file:///etc/passwd" }, executor],
    ]) {
      // oxlint-disable-next-line no-await-in-loop -- each rejection must leave the machine untouched
      expect(await prepare(home, parts)).toBe(false)
    }
    expect(requests).toEqual([])
  })

  test("a source missing its entry point is never ready", async () => {
    const home = await mkdtemp(join(work, "home-"))
    const bad = await bundle("brain", "bc", { "wrong.ts": "export {}" })
    expect(await prepare(home, [dependencies, bad, executor])).toBe(false)
    expect(await Bun.file(join(home, ".ren/code/brain", bad.tree, ".ready")).exists()).toBe(false)
  })
  test("unpacks each source bundle on a copy of the dependencies and names it current; a second prepare downloads nothing", async () => {
    const home = await mkdtemp(join(work, "home-"))
    expect(await prepare(home, [dependencies, brain, executor])).toBe(true)
    expect(await versionIn(home, "brain")).toBe(brain.tree)
    const tree = join(home, ".ren/code/brain", brain.tree)
    expect(await Bun.file(join(tree, "packages/cell/src/bun.ts")).text()).toBe("export {}")
    expect(await Bun.file(join(tree, "node_modules/shared/index.js")).text()).toBe("export const shared = 1")
    requests.length = 0
    expect(await prepare(home, [dependencies, brain, executor])).toBe(true)
    expect(requests).toEqual([])
  })

  test("a new executor bundle stops the running executor, and keeps the brain's version", async () => {
    const home = await mkdtemp(join(work, "home-"))
    expect(await prepare(home, [dependencies, brain, executor])).toBe(true)
    const old = Bun.spawn(["sleep", "30"])
    await Bun.write(join(home, ".ren/executor.pid"), String(old.pid))
    const next = await bundle("executor", "e2", { "packages/executor/src/main.ts": "export const next = 2" })
    expect(await prepare(home, [dependencies, brain, next])).toBe(true)
    expect(await old.exited).not.toBe(0)
    expect(await versionIn(home, "executor")).toBe(next.tree)
    expect(await versionIn(home, "brain")).toBe(brain.tree)
  })

  test("keeps only the code that the brain and the executor run now or ran before", async () => {
    const home = await mkdtemp(join(work, "home-"))
    const release = async (number: number) => [
      await bundle("dependencies", `d${number}`, { "node_modules/shared/index.js": `export const shared = ${number}` }),
      await bundle("brain", `b${number}`, { "packages/cell/src/bun.ts": "export {}" }, `d${number}`),
      await bundle("executor", `e${number}`, { "packages/executor/src/main.ts": "export {}" }, `d${number}`),
    ]
    expect(await prepare(home, await release(7))).toBe(true)
    expect(await prepare(home, await release(8))).toBe(true)
    expect(await prepare(home, await release(9))).toBe(true)
    const code = join(home, ".ren/code")
    const both = (kind: string) => [8, 9].map((number) => `${versionOf(`${kind}${number}`)}-${versionOf(`d${number}`)}`)
    expect((await readdir(join(code, "dependencies"))).toSorted()).toEqual([versionOf("d8"), versionOf("d9")])
    expect((await readdir(join(code, "brain"))).toSorted()).toEqual(both("b"))
    expect((await readdir(join(code, "executor"))).toSorted()).toEqual(both("e"))
  })

  test("a second prepare waits until the first one ends, and downloads nothing", async () => {
    const home = await mkdtemp(join(work, "home-"))
    expect(await prepare(home, [dependencies, brain, executor])).toBe(true)
    const slow = await bundle("brain", "b5", { "packages/cell/src/bun.ts": "export const slow = 5" })
    const path = new URL(slow.url).pathname
    const released = Promise.withResolvers<void>()
    const arrived = [Promise.withResolvers<void>(), Promise.withResolvers<void>()] as const
    held.set(path, { arrived, released: released.promise })
    const first = prepare(home, [dependencies, slow, executor])
    await arrived[0].promise
    const second = Bun.spawn([process.execPath, start, "prepare", encoded([dependencies, slow, executor])], {
      env: { HOME: home, PATH: process.env.PATH },
      stdout: "ignore",
      stderr: "pipe",
    })
    await Promise.race([waits(second.stderr), arrived[1].promise])
    released.resolve()
    expect(await first).toBe(true)
    expect(await second.exited).toBe(0)
    expect(requests.filter((each) => each === path)).toEqual([path])
    expect(await versionIn(home, "brain")).toBe(slow.tree)
  })

  const broken = {
    "does not match its sha256": (whole: Bundle.Download) => Struct.assign(whole, { sha256: "0".repeat(64) }),
    "is cut in the middle": (whole: Bundle.Download) => {
      cuts.set(new URL(whole.url).pathname, 3)
      return whole
    },
    "is not in the storage": (whole: Bundle.Download) => Struct.assign(whole, { url: `${whole.url}.gone` }),
    "comes from a storage that does not answer": (whole: Bundle.Download) =>
      Struct.assign(whole, { url: "http://127.0.0.1:1/" }),
  }
  test.each(Object.entries(broken))(
    "an archive that %s fails the prepare, and the machine keeps all of its old code",
    async (_, breaks) => {
      const home = await mkdtemp(join(work, "home-"))
      expect(await prepare(home, [dependencies, brain, executor])).toBe(true)
      const old = Bun.spawn(["sleep", "30"])
      await Bun.write(join(home, ".ren/executor.pid"), String(old.pid))
      const files = { "packages/cell/src/bun.ts": "export {}" }
      const next = await bundle("executor", "e3", { "packages/executor/src/main.ts": "export {}" })
      expect(await prepare(home, [dependencies, next, breaks(await bundle("brain", "b2", files))])).toBe(false)
      expect([await versionIn(home, "brain"), await versionIn(home, "executor")]).toEqual([brain.tree, executor.tree])
      expect(old.exitCode).toBeNull()
      expect(await readdir(join(home, ".ren/code/downloads"))).toEqual([])
      old.kill()
    },
  )

  test("an archive that is cut once is downloaded again", async () => {
    const home = await mkdtemp(join(work, "home-"))
    const cut = await bundle("brain", "b4", { "packages/cell/src/bun.ts": "export const cut = 4" })
    cuts.set(new URL(cut.url).pathname, 1)
    expect(await prepare(home, [dependencies, cut, executor])).toBe(true)
    expect(await versionIn(home, "brain")).toBe(cut.tree)
  })

  test("a machine whose copy of the npm packages is old downloads the new ones, and one with a current copy does not", async () => {
    const homes = [await mkdtemp(join(work, "home-")), await mkdtemp(join(work, "home-"))] as const
    const copies = [versionOf("d0"), dependencies.version] as const
    await Promise.all(
      homes.map(async (home, index) => {
        const copy = join(home, ".ren/code/dependencies", copies[index] ?? "")
        await mkdir(copy, { recursive: true })
        await Bun.write(join(copy, ".ready"), "")
      }),
    )
    const path = new URL(dependencies.url).pathname
    requests.length = 0
    expect(await prepare(homes[1], [dependencies, brain, executor])).toBe(true)
    expect(requests).not.toContain(path)
    expect(await prepare(homes[0], [dependencies, brain, executor])).toBe(true)
    expect(requests).toContain(path)
    expect(await readdir(join(homes[0], ".ren/code/dependencies"))).toEqual([dependencies.version])
  })

  test("a new claude is the only download of its update, and leaves the running executor alone", async () => {
    const home = await mkdtemp(join(work, "home-"))
    const claude = await bundle("claude", "c1", { claude: "one" })
    const first = await starter("aa")
    expect(await prepare(home, [first, dependencies, claude, brain, executor])).toBe(true)
    const old = Bun.spawn(["sleep", "30"])
    await Bun.write(join(home, ".ren/executor.pid"), String(old.pid))
    const next = await bundle("claude", "c2", { claude: "two" })
    requests.length = 0
    expect(await prepare(home, [first, dependencies, next, brain, executor])).toBe(true)
    expect(requests).toEqual([new URL(next.url).pathname])
    expect(await versionIn(home, "claude")).toBe(next.version)
    expect(old.exitCode).toBeNull()
    old.kill()
  })

  test("claude for a different SDK is rejected even when its checksum is right", async () => {
    const home = await mkdtemp(join(work, "home-"))
    const mismatch = await bundle("claude", "c3", { claude: "wrong", "package.json": '{"version":"2"}' })
    await expect(
      MachineStart.prepare(home, [await starter("ab"), dependencies, mismatch, brain, executor]),
    ).rejects.toThrow(/SDK/)
    expect(await Bun.file(join(home, ".ren/code/claude", mismatch.tree, ".ready")).exists()).toBe(false)
  })
})

describe("start.js", () => {
  test("the executor and the agent's commands do not get the bundle links", async () => {
    const home = await mkdtemp(join(work, "home-"))
    await started(
      home,
      { REN_HAND: "1", REN_URL: "http://ren.test" },
      `#!/bin/sh\nenv | curl -s --data-binary @- "$REPORTS/executor"\nexec sleep 30\n`,
    )
    const seen = (await reported(home, "executor", 1)).join()
    expect(seen).toContain("REN_URL=http://ren.test")
    expect(seen).not.toContain("REN_BUNDLES")
  })

  test("the executor's pid file names the executor process, so a new executor bundle stops it", async () => {
    const home = await mkdtemp(join(work, "home-"))
    await started(
      home,
      { REN_HAND: "1" },
      `#!/bin/sh\nwhile [ ! -s "$HOME/.ren/executor.pid" ]; do sleep 0.05; done\ncurl -s --data "$$ $(cat "$HOME/.ren/executor.pid")" "$REPORTS/executor"\nexec sleep 30\n`,
    )
    const pids = (await reported(home, "executor", 1)).join().split(" ")
    expect(pids).toHaveLength(2)
    expect(pids[0]).toBe(pids[1])
  })

  test("a brain in a space with remote hands also runs the executor, for the chats that use its own machine", async () => {
    const home = await mkdtemp(join(work, "home-"))
    await started(
      home,
      { REN_HAND_PLACEMENT: "remote" },
      `#!/bin/sh\ncurl -s --data "$1 $EXECUTOR_HOST" "$REPORTS/start"\nexec sleep 30\n`,
    )
    const seen = (await reported(home, "start", 2)).join(" ")
    expect(seen).toContain(Entrypoints.brain)
    // oxlint-disable-next-line ren/no-comments -- Ren itself calls it from outside, when a chat moves.
    expect(seen).toContain(`${Entrypoints.executor} 0.0.0.0`)
  })
})

// oxlint-disable-next-line ren/no-comments -- start.js as machine/bundle.ts builds it, with a line before it that reports each run of this version.
const starter = async (name: string) => {
  const built = await Bun.build({ entrypoints: [start], target: "bun" })
  const output = built.outputs.at(0)
  if (!output) throw new Error("start.ts did not build")
  const report = `if (!process.argv[2]) await fetch(process.env.REPORTS + "/starter", { method: "POST", body: "${name}" })`
  return bundle("starter", name, {
    "start.js": `${report}\n${await output.text()}`,
    "iron-proxy": `#!/bin/sh\necho ${name}\n`,
  })
}

// oxlint-disable-next-line ren/no-comments -- A program that reports its pid and one variable that start.js gave it, and then waits.
const reporting = (name: string, variable: string) =>
  `await fetch(process.env.REPORTS + "/${name}", { method: "POST", body: process.pid + " " + process.env.${variable} }); setInterval(() => {}, 1000)`

const booted = async (
  home: string,
  bundles: ReadonlyArray<Bundle.Download>,
  role: "brain" | "hand" = "brain",
  env: Readonly<Record<string, string>> = {},
) => {
  const quoted = `'${encoded(bundles)}'`
  await Bun.write(
    join(home, ".ren/brain.env"),
    `REN_BUNDLES=${quoted}\nREPORTS=${server.url.origin}/reports/${basename(home)}\n${role === "hand" ? "REN_HAND=1\n" : ""}`,
  )
  const machine = Bun.spawn(["perl", "-e", "setpgrp; exec @ARGV", "sh", join(import.meta.dir, "../machine/start.sh")], {
    env: { HOME: home, PATH: `${dirname(process.execPath)}:${process.env.PATH}`, ...env },
    stdout: "ignore",
    stderr: "pipe",
  })
  running.push(machine)
  return machine
}

const startsOf = async (home: string, name: string, times: number) =>
  (await reported(home, name, times)).map((line) => ({
    pid: Number(line.split(" ")[0]),
    value: line.split(" ")[1] ?? "",
  }))

// oxlint-disable-next-line ren/no-comments -- A command of a step that waits until the test releases it. `arrived` is as for a held download.
const holding = (name: string) => {
  const path = `/held/${name}`
  const released = Promise.withResolvers<void>()
  const arrived = [Promise.withResolvers<void>(), Promise.withResolvers<void>()] as const
  archives.set(path, new Uint8Array())
  held.set(path, { arrived, released: released.promise })
  return { command: `curl -fsS ${server.url.origin}${path}`, arrived, release: () => released.resolve() }
}

const updating = (
  home: string,
  input: { readonly parts?: ReadonlyArray<Bundle.Download>; readonly steps?: ReadonlyArray<string> },
  env: Readonly<Record<string, string>> = {},
) =>
  Bun.spawn(
    [
      process.execPath,
      start,
      "update",
      Schema.encodeSync(Schema.fromJsonString(HandApi.UpdateInput))({
        image: "image-1",
        parts: input.parts ?? [],
        steps: (input.steps ?? []).map((command) => ({ command, user: "user" })),
      }),
    ],
    { cwd: home, env: { HOME: home, PATH: process.env.PATH, REN_HAND: "1", ...env }, stderr: "pipe" },
  )

const isInstalled = (home: string, part: Bundle.Download) =>
  Bun.file(join(home, ".ren/code", part.kind, part.tree, ".ready")).exists()

describe("start.js update", () => {
  test("the fallback of a hand is the last release that proved itself, until a newer one does, and never the release that it runs", async () => {
    const home = await mkdtemp(join(work, "home-"))
    const release = (name: string) => bundle("executor", name, { "packages/executor/src/main.ts": "export {}" })
    const first = await release("1a")
    const second = await release("1b")
    const third = await release("1c")
    const install = async (part: Bundle.Download) => {
      expect(await updating(home, { parts: [dependencies, part] }).exited).toBe(0)
      return (await Bun.file(join(home, ".ren/current/previous")).json()).executor
    }
    await install(first)
    expect(await install(second)).toBe(first.tree)
    expect(await install(third)).toBe(first.tree)
    expect(await isInstalled(home, first)).toBe(true)
    await Bun.write(join(home, ".ren/current/proven"), "")
    expect(await install(second)).toBe(third.tree)
    expect(await isInstalled(home, first)).toBe(false)
    expect(await install(third)).toBeUndefined()
    expect(await versionIn(home, "executor")).toBe(third.tree)
  })

  test("an update that ends after a newer one changes nothing, and Ren can still go back to its release", async () => {
    const home = await mkdtemp(join(work, "home-"))
    const older = await bundle("executor", "2a", { "packages/executor/src/main.ts": "export {}" })
    const newer = await bundle("executor", "2b", { "packages/executor/src/main.ts": "export {}" })
    await prepare(home, [dependencies, executor])
    const gate = holding("late")
    const late = updating(home, { parts: [dependencies, older], steps: [gate.command] })
    await gate.arrived[0].promise
    expect(await updating(home, { parts: [dependencies, newer] }).exited).toBe(0)
    gate.release()
    expect(await late.exited).toBe(1)
    expect(await versionIn(home, "executor")).toBe(newer.tree)
    expect(await updating(home, { parts: [dependencies, older] }).exited).toBe(0)
    expect(await versionIn(home, "executor")).toBe(older.tree)
  })

  test("a retry waits for the step that the update before it still runs, and does not run it again", async () => {
    const home = await mkdtemp(join(work, "home-"))
    const gate = holding("running")
    const steps = [`echo start >>ran; ${gate.command}; echo end >>ran`]
    const first = updating(home, { steps })
    await gate.arrived[0].promise
    const retry = updating(home, { steps })
    await Promise.race([waits(retry.stderr), gate.arrived[1].promise])
    gate.release()
    await first.exited
    expect(await retry.exited).toBe(0)
    expect(await Bun.file(join(home, "ran")).text()).toBe("start\nend\n")
  })

  // oxlint-disable-next-line ren/no-comments -- macOS has neither `flock` nor `timeout`, which every machine has.
  describe.skipIf(process.platform !== "linux")("a step on Linux", () => {
    test("a step that a killed update left running ends before a retry starts it again", async () => {
      const home = await mkdtemp(join(work, "home-"))
      const gate = holding("orphan")
      const steps = [`echo start >>ran; ${gate.command}; echo end >>ran`]
      const first = updating(home, { steps })
      await gate.arrived[0].promise
      first.kill("SIGKILL")
      await first.exited
      const retry = updating(home, { steps })
      const queued = async (): Promise<void> => {
        const waiting = Processes.matching(`^flock -o ${join(home, ".ren/steps.lock")}`).length
        // ast-grep-ignore: no-test-sleep -- the process list has no event
        if (waiting < 2 && retry.exitCode === null) return Bun.sleep(20).then(queued)
      }
      await Promise.race([queued(), gate.arrived[1].promise])
      gate.release()
      expect(await retry.exited).toBe(0)
      expect(await Bun.file(join(home, "ran")).text()).toBe("start\nend\nstart\nend\n")
    })

    test("a step that does not end is stopped with all that it started and named, and the next update runs", async () => {
      const home = await mkdtemp(join(work, "home-"))
      const step = "trap '' TERM; sleep 300 & echo $! >pid; wait"
      const stuck = updating(home, { steps: [step] }, { EXECUTOR_UPDATE_MS: "2000" })
      expect(await stuck.exited).toBe(1)
      expect(await new Response(stuck.stderr).text()).toContain(`The step ${step} did not end in time`)
      expect(await Effect.runPromise(Processes.exits(Number(await Bun.file(join(home, "pid")).text())))).toBe(true)
      expect(await updating(home, { steps: ["echo fixed >ran"] }).exited).toBe(0)
      expect(await Bun.file(join(home, "ran")).text()).toBe("fixed\n")
    }, 15_000)
  })

  test("runs each step one time, before the new parts, and never shows it the variables that Ren hides", async () => {
    const home = await mkdtemp(join(work, "home-"))
    await prepare(home, [dependencies, executor])
    const next = await bundle("executor", "e7", { "packages/executor/src/main.ts": "export {}" })
    const update = async (commands: ReadonlyArray<string>, image = "image-1") => {
      const child = Bun.spawn(
        [
          process.execPath,
          start,
          "update",
          Schema.encodeSync(Schema.fromJsonString(HandApi.UpdateInput))({
            parts: [dependencies, next],
            steps: commands.map((command) => ({ command, user: "user" })),
            image,
          }),
        ],
        {
          cwd: home,
          env: { HOME: home, PATH: process.env.PATH, REN_HAND: "1", SECRET: "x", EXECUTOR_HIDDEN_VARIABLES: "SECRET" },
          stderr: "pipe",
        },
      )
      return { code: await child.exited, error: await new Response(child.stderr).text() }
    }
    const first = 'echo "first $(cat .ren/executor.version) ${SECRET:-hidden}" >>ran'
    expect(await update([first, "echo no space >&2; exit 3"])).toEqual({
      code: 1,
      error: "Error: The step echo no space >&2; exit 3 failed: no space\n\n",
    })
    expect(await versionIn(home, "executor")).toBe(executor.tree)
    expect((await update([first, "echo second >>ran"])).code).toBe(0)
    expect(await Bun.file(join(home, "ran")).text()).toBe(`first ${executor.tree} hidden\nsecond\n`)
    expect(await versionIn(home, "executor")).toBe(next.tree)
    // oxlint-disable-next-line ren/no-comments -- Each next change of the template begins with a command that ran for the one before. A retry has the same image.
    expect((await update(["echo again >>ran"], "image-2")).code).toBe(0)
    expect((await update(["echo again >>ran"], "image-2")).code).toBe(0)
    expect((await update(["echo again >>ran", "echo third >>ran"], "image-3")).code).toBe(0)
    expect((await update(["echo again >>ran", "echo fourth >>ran", "echo again >>ran"], "image-4")).code).toBe(0)
    expect((await Bun.file(join(home, "ran")).text()).split("\n").slice(2, -1)).toEqual([
      "again",
      "again",
      "third",
      "again",
      "fourth",
      "again",
    ])
  })

  test("refuses for ten minutes the release that did not start here, so that a retry finds the old executor", async () => {
    const home = await mkdtemp(join(work, "home-"))
    await prepare(home, [dependencies, executor])
    const next = await bundle("executor", "e9", { "packages/executor/src/main.ts": "export {}" })
    const marker = join(home, ".ren/executor.failed")
    const update = async () => {
      const input = Schema.encodeSync(Schema.fromJsonString(HandApi.UpdateInput))({
        parts: [dependencies, next],
        steps: [],
      })
      const child = Bun.spawn([process.execPath, start, "update", input], {
        env: { HOME: home, PATH: process.env.PATH, REN_HAND: "1" },
        stderr: "ignore",
      })
      return { code: await child.exited, version: await versionIn(home, "executor") }
    }
    await Bun.write(marker, next.tree)
    expect(await update()).toEqual({ code: 1, version: executor.tree })
    const past = new Date(Date.now() - 11 * 60_000)
    await utimes(marker, past, past)
    expect(await update()).toEqual({ code: 0, version: next.tree })
  })

  test("leaves the executor that asked for the update running, so that it can answer", async () => {
    const home = await mkdtemp(join(work, "home-"))
    await prepare(home, [dependencies, executor])
    const asking = Bun.spawn(["sleep", "30"])
    try {
      await Bun.write(join(home, ".ren/executor.pid"), String(asking.pid))
      await Bun.write(
        join(home, ".ren/executor.running"),
        JSON.stringify({ pid: asking.pid, tree: executor.tree, starter: "" }),
      )
      const next = await bundle("executor", "e8", { "packages/executor/src/main.ts": "export {}" })
      await MachineStart.prepare(home, [dependencies, next], { keepsExecutor: true })
      expect(await versionIn(home, "executor")).toBe(next.tree)
      expect(Processes.running(asking.pid)).toBe(true)
    } finally {
      asking.kill()
    }
  })
})

describe("start.sh", () => {
  test("a hand whose new starter crashes goes back to the parts from before it, one time, with its files", async () => {
    const home = await mkdtemp(join(work, "home-"))
    const files = { "packages/executor/src/main.ts": reporting("executor", "REN_EXECUTOR_VERSION") }
    const old = await bundle("executor", "f6", files)
    const next = await bundle("executor", "f7", files)
    const first = await starter("f8")
    const broken = await bundle("starter", "f9", { "start.js": "process.exit(1)" })
    await booted(home, [first, dependencies, old], "hand")
    await startsOf(home, "executor", 1)
    await Bun.write(join(home, "workspace/unsaved"), "work")
    await MachineStart.prepare(home, [broken, dependencies, next])
    const versions = (await startsOf(home, "executor", 2)).map((each) => each.value)
    expect(versions).toEqual([`${old.tree}-${first.version}`, `${old.tree}-${first.version}`])
    expect(await Bun.file(join(home, ".ren/executor.failed")).text()).toBe(`${next.tree}-${broken.version}`)
    expect(await Bun.file(join(home, "workspace/unsaved")).text()).toBe("work")
  }, 20_000)

  test("a hand that ran the image's starter does not start again a newer starter that crashed, and takes the next update", async () => {
    const home = await mkdtemp(join(work, "home-"))
    const image = await starter("e0")
    const folder = join(home, ".ren/code/starter", image.version)
    await mkdir(folder, { recursive: true })
    await Bun.$`tar -xzf ${join(work, "starter-e0.tar.gz")} -C ${folder}`.quiet()
    await Bun.write(join(folder, ".ready"), "")
    const files = { "packages/executor/src/main.ts": reporting("executor", "REN_EXECUTOR_VERSION") }
    const old = await bundle("executor", "f3", files)
    const next = await bundle("executor", "f4", files)
    const crashed = await bundle("starter", "f5", {
      "start.js": `await fetch(process.env.REPORTS + "/starter", { method: "POST", body: "f5" }); process.exit(1)`,
    })
    const good = await starter("fa")
    await booted(home, [dependencies, old], "hand")
    await startsOf(home, "executor", 1)
    await Bun.write(
      join(home, ".ren/brain.env"),
      `REN_HAND=1\nREPORTS=${server.url.origin}/reports/${basename(home)}\nREN_BUNDLES='${encoded([crashed, dependencies, next])}'\n`,
    )
    expect((await startsOf(home, "executor", 2)).at(1)?.value).toBe(old.tree)
    await MachineStart.prepare(home, [good, dependencies, next])
    expect(await Bun.file(join(home, ".ren/current/previous")).json()).toEqual({
      dependencies: dependencies.tree,
      executor: old.tree,
    })
    expect(await Bun.file(join(home, ".ren/executor.failed")).exists()).toBe(false)
    expect((await startsOf(home, "executor", 3)).at(2)?.value).toBe(`${next.tree}-${good.version}`)
    expect(await reported(home, "starter", 4)).toEqual(["e0", "f5", "e0", "fa"])
  }, 20_000)

  test("a hand whose new executor runs but never answers goes back too", async () => {
    const home = await mkdtemp(join(work, "home-"))
    const main = "packages/executor/src/main.ts"
    const report = `await fetch(process.env.REPORTS + "/executor", { method: "POST", body: process.pid + " " + process.env.REN_EXECUTOR_VERSION })`
    const old = await bundle("executor", "e2", {
      [main]: `Bun.serve({ port: Number(process.env.PORT), fetch: () => new Response("", { status: 401 }) }); ${report}`,
    })
    const silent = await bundle("executor", "e3", { [main]: `${report}; setInterval(() => {}, 1000)` })
    const only = await starter("e4")
    const probe = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response() })
    const port = probe.port
    await probe.stop(true)
    await booted(home, [only, dependencies, old], "hand", { EXECUTOR_PORT: String(port), EXECUTOR_READY_MS: "1000" })
    await startsOf(home, "executor", 1)
    await MachineStart.prepare(home, [only, dependencies, silent])
    const versions = (await startsOf(home, "executor", 5)).map((each) => each.value.split("-")[0])
    expect(versions).toEqual(["e2", "e3", "e3", "e3", "e2"].map(versionOf))
  }, 30_000)

  test("a hand that two updates reached before its restart goes back to the executor that ran, also when the newest one ran well before it crashed", async () => {
    const home = await mkdtemp(join(work, "home-"))
    const answering = {
      "packages/executor/src/main.ts": `Bun.serve({ port: Number(process.env.PORT), fetch: () => new Response("", { status: 401 }) }); ${reporting("executor", "REN_EXECUTOR_VERSION")}`,
    }
    const old = await bundle("executor", "3a", answering)
    const skipped = await bundle("executor", "3b", answering)
    const newest = await bundle("executor", "3c", answering)
    const only = await starter("3d")
    const probe = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response() })
    const port = probe.port
    await probe.stop(true)
    await booted(home, [only, dependencies, old], "hand", { EXECUTOR_PORT: String(port), EXECUTOR_PROVEN_MS: "500" })
    await startsOf(home, "executor", 1)
    for (const part of [skipped, newest])
      // oxlint-disable-next-line no-await-in-loop -- one update after the other
      expect(await updating(home, { parts: [only, dependencies, part] }).exited).toBe(0)
    const end = async (run: number) => process.kill((await startsOf(home, "executor", run)).at(-1)?.pid ?? 0, "SIGKILL")
    await end(1)
    await startsOf(home, "executor", 2)
    const proven = async (): Promise<void> => {
      // ast-grep-ignore: no-test-sleep -- start.js writes the file in another process
      if (!(await Bun.file(join(home, ".ren/current/proven")).exists())) return Bun.sleep(50).then(proven)
    }
    await proven()
    for (const run of [2, 3, 4, 5])
      // oxlint-disable-next-line no-await-in-loop -- one run after the other
      await end(run)
    const versions = (await startsOf(home, "executor", 6)).map((each) => each.value.split("-")[0])
    expect(versions).toEqual(["3a", "3c", "3c", "3c", "3c", "3a"].map(versionOf))
  }, 30_000)

  test("a hand whose new executor does not start goes back to its old executor and starter, and takes the next update", async () => {
    const home = await mkdtemp(join(work, "home-"))
    const main = "packages/executor/src/main.ts"
    const report = reporting("executor", "REN_EXECUTOR_VERSION")
    const old = await bundle("executor", "5a", { [main]: report })
    const broken = await bundle("executor", "5b", { [main]: `${report}\nprocess.exit(1)` })
    const fixed = await bundle("executor", "5c", { [main]: report })
    const first = await starter("5d")
    const second = await starter("5e")
    await booted(home, [first, dependencies, old], "hand")
    await startsOf(home, "executor", 1)
    await Bun.write(join(home, "workspace/unsaved"), "work")
    await MachineStart.prepare(home, [second, dependencies, broken])
    const versions = (await startsOf(home, "executor", 5)).map((each) => each.value)
    const running = `${old.tree}-${first.version}`
    const failing = `${broken.tree}-${second.version}`
    expect(versions).toEqual([running, failing, failing, failing, running])
    expect(await reported(home, "starter", 3)).toEqual(["5d", "5e", "5d"])
    await MachineStart.prepare(home, [second, dependencies, fixed])
    expect((await startsOf(home, "executor", 6)).at(5)?.value).toBe(`${fixed.tree}-${second.version}`)
    expect(await Bun.file(join(home, "workspace/unsaved")).text()).toBe("work")
  }, 20_000)

  test("a hand returns to the verified image starter and forwarder after two releases", async () => {
    const home = await mkdtemp(join(work, "home-"))
    const seed = await starter("c8")
    const folder = join(home, ".ren/code/starter", seed.version)
    await mkdir(folder, { recursive: true })
    await Bun.$`tar -xzf ${join(work, "starter-c8.tar.gz")} -C ${folder}`.quiet()
    await Bun.write(join(folder, ".ready"), "")
    const files = { "packages/executor/src/main.ts": reporting("executor", "REN_EXECUTOR_VERSION") }
    const old = await bundle("executor", "ec", files)
    const next = await bundle("executor", "ed", files)
    const first = await starter("a5")
    const second = await starter("a6")
    await booted(home, [first, dependencies, old], "hand")
    const before = await startsOf(home, "executor", 1)
    await Bun.write(join(home, "workspace/unsaved"), "work")
    const change = async (parts: ReadonlyArray<Bundle.Download>) =>
      Bun.write(
        join(home, ".ren/brain.env"),
        `REN_HAND=1\nREPORTS=${server.url.origin}/reports/${basename(home)}\nREN_BUNDLES='${encoded(parts)}'\n`,
      )
    await change([second, dependencies, next])
    const after = await startsOf(home, "executor", 2)
    expect(before.at(0)?.pid).not.toBe(after.at(1)?.pid)
    expect(after.at(1)?.value).toBe(`${next.tree}-${second.version}`)
    expect(await Bun.file(join(folder, "iron-proxy")).exists()).toBe(true)
    await change([dependencies, next])
    expect((await startsOf(home, "executor", 3)).at(2)?.value).toBe(next.tree)
    expect(await reported(home, "starter", 3)).toEqual(["a5", "a6", "c8"])
    expect(await Bun.file(join(folder, "iron-proxy")).text()).toContain("c8")
    expect(await Bun.file(join(home, "workspace/unsaved")).text()).toBe("work")
  }, 10000)

  test("a hand that Ren rolled back with a call stays there, whatever its start file asked for", async () => {
    const home = await mkdtemp(join(work, "home-"))
    const image = await starter("b8")
    const folder = join(home, ".ren/code/starter", image.version)
    await mkdir(folder, { recursive: true })
    await Bun.$`tar -xzf ${join(work, "starter-b8.tar.gz")} -C ${folder}`.quiet()
    await Bun.write(join(folder, ".ready"), "")
    const files = { "packages/executor/src/main.ts": reporting("executor", "REN_EXECUTOR_VERSION") }
    const frozen = await bundle("executor", "b9", files)
    const newer = await bundle("executor", "ba", files)
    const separate = await starter("bb")
    await booted(home, [separate, dependencies, newer], "hand")
    const first = (await startsOf(home, "executor", 1)).at(0)
    const script = join(home, ".ren/code/starter", separate.version, "start.js")
    const input = Schema.encodeSync(Schema.fromJsonString(HandApi.UpdateInput))({
      parts: [dependencies, frozen],
      steps: [],
    })
    const update = Bun.spawn([process.execPath, script, "update", input], {
      env: { HOME: home, PATH: process.env.PATH, REN_HAND: "1" },
    })
    expect(await update.exited).toBe(0)
    process.kill(first?.pid ?? 0, "SIGTERM")
    const second = (await startsOf(home, "executor", 2)).at(1)
    process.kill(second?.pid ?? 0, "SIGTERM")
    expect((await startsOf(home, "executor", 3)).map((each) => each.value)).toEqual([
      `${newer.tree}-${separate.version}`,
      frozen.tree,
      frozen.tree,
    ])
    expect(await reported(home, "starter", 2)).toEqual(["bb", "b8"])
    // oxlint-disable-next-line ren/no-comments -- An image can have an older starter, which reads this line at each of its starts.
    expect(await Bun.file(join(home, ".ren/brain.env")).text()).toContain("REN_BUNDLES='[]'\nREPORTS=")
  }, 20_000)

  test("a corrupt fallback forwarder cannot be activated at rollback", async () => {
    const home = await mkdtemp(join(work, "home-"))
    const seed = await starter("ff")
    const folder = join(home, ".ren/code/starter", seed.version)
    await mkdir(folder, { recursive: true })
    await Bun.$`tar -xzf ${join(work, "starter-ff.tar.gz")} -C ${folder}`.quiet()
    await Bun.write(join(folder, ".ready"), "")
    const current = await starter("a7")
    const program = await bundle("executor", "ef", {
      "packages/executor/src/main.ts": reporting("executor", "REN_EXECUTOR_VERSION"),
    })
    await booted(home, [current, dependencies, program], "hand")
    await startsOf(home, "executor", 1)
    await Bun.write(join(folder, "iron-proxy"), "changed")
    await expect(MachineStart.prepare(home, [dependencies, program])).rejects.toThrow(/fallback/iu)
    expect(await versionIn(home, "starter")).toBe(current.version)
  })

  test("a boot with multiple ready starters and no recorded selection fails closed", async () => {
    const home = await mkdtemp(join(work, "home-"))
    for (const name of ["d7", "d8"]) {
      const folder = join(home, ".ren/code/starter", versionOf(name))
      // oxlint-disable-next-line no-await-in-loop -- the two possible starters
      await Promise.all([
        Bun.write(join(folder, ".ready"), ""),
        Bun.write(join(folder, "start.js"), "process.exit(42)"),
        Bun.write(join(folder, "iron-proxy"), "stub").then(() => chmod(join(folder, "iron-proxy"), 0o755)),
      ])
    }
    const child = await booted(home, [dependencies, brain, executor])
    expect(await child.exited).toBe(1)
    expect(await new Response(child.stderr).text()).toContain("fallback")
  })
  test("an interrupted boot discards staging and never executes an unmarked starter", async () => {
    const home = await mkdtemp(join(work, "home-"))
    const first = await starter("af")
    const folder = join(home, ".ren/code/starter")
    await Bun.write(join(folder, first.version, "start.js"), "process.exit(77)")
    await Bun.write(join(folder, ".boot.abcdefgh.tar.gz"), "cut")
    const report = await bundle("brain", "bf", { "packages/cell/src/bun.ts": reporting("brain", "REN_START_SCRIPT") })
    const child = await booted(home, [
      first,
      dependencies,
      await bundle("claude", "cf", { claude: "one" }),
      report,
      executor,
    ])
    const ran = await Promise.race([reported(home, "starter", 1), child.exited])
    expect(ran).toEqual(["af"])
    await startsOf(home, "brain", 1)
    expect(await readdir(folder)).toEqual([first.version])
  })

  test("a starter with a missing part is rejected before the first request", async () => {
    const home = await mkdtemp(join(work, "home-"))
    const first = await starter("a9")
    requests.length = 0
    const child = await booted(home, [first, dependencies, brain, executor])
    expect(await child.exited).not.toBe(0)
    expect(requests).toEqual([])
  })
  test("only one shell can boot a machine, and no second copy of the download links is saved", async () => {
    const home = await mkdtemp(join(work, "home-"))
    const parts = [
      await starter("ae"),
      dependencies,
      await bundle("claude", "ce", { claude: "one" }),
      await bundle("brain", "be", { "packages/cell/src/bun.ts": reporting("brain", "REN_START_SCRIPT") }),
      executor,
    ]
    await booted(home, parts)
    await startsOf(home, "brain", 1)
    expect(await Bun.file(join(home, ".ren/started.bundles")).exists()).toBe(false)
    const second = await booted(home, parts)
    expect(await second.exited).not.toBe(0)
    expect(await new Response(second.stderr).text()).toContain("already running")
  })
  test("runs the starter that Ren names; an update to a newer starter runs that one, with a new brain and executor, and never the links of the start again", async () => {
    const home = await mkdtemp(join(work, "home-"))
    const parts = [
      dependencies,
      await bundle("claude", "c1", { claude: "one" }),
      await bundle("brain", "b6", { "packages/cell/src/bun.ts": reporting("brain", "REN_START_SCRIPT") }),
      await bundle("executor", "e6", {
        "packages/executor/src/main.ts": reporting("executor", "REN_EXECUTOR_VERSION"),
      }),
    ]
    const first = await starter("a1")
    const next = await starter("a2")
    await booted(home, [first, ...parts])
    const brains = await startsOf(home, "brain", 1)
    const executors = await startsOf(home, "executor", 1)
    const script = (version: string) => join(home, ".ren/code/starter", version, "start.js")
    expect(brains.map((each) => each.value)).toEqual([script(first.version)])
    const updated = Bun.spawn([process.execPath, brains[0]?.value ?? "", "prepare", encoded([next, ...parts])], {
      env: { HOME: home, PATH: process.env.PATH },
    })
    expect(await updated.exited).toBe(0)
    requests.length = 0
    process.kill(brains[0]?.pid ?? 0, "SIGTERM")
    expect((await startsOf(home, "brain", 2)).map((each) => each.value)).toEqual([
      script(first.version),
      script(next.version),
    ])
    const restarted = await startsOf(home, "executor", 2)
    expect(restarted.map((each) => each.value)).toEqual(
      [first, next].map((part) => `${versionOf("e6")}-${dependencies.version}-${part.version}`),
    )
    expect(await reported(home, "starter", 2)).toEqual(["a1", "a2"])
    expect(Processes.running(executors[0]?.pid ?? 0)).toBe(false)
    expect(requests).toEqual([])
  }, 20_000)

  test("never runs a starter that does not match its checksum", async () => {
    const home = await mkdtemp(join(work, "home-"))
    const wrong = { ...(await starter("a3")), sha256: "0".repeat(64) }
    const machine = await booted(home, [
      wrong,
      dependencies,
      await bundle("claude", "cd", { claude: "one" }),
      brain,
      executor,
    ])
    const reader = machine.stderr.getReader()
    const decoder = new TextDecoder()
    const said = async (text: string): Promise<string> => {
      if (text.includes("is not ready")) return text
      const chunk = await reader.read()
      return chunk.done ? text : said(text + decoder.decode(chunk.value))
    }
    expect(await said("")).toContain(`The starter ${wrong.version} is not ready`)
    expect(await machine.exited).not.toBe(0)
    expect((await Bun.file(join(home, ".ren/boot.error")).text()).trim()).toBe("starter")
    expect((await readdir(join(home, ".ren/code/starter"))).filter((name) => !name.includes(".part"))).toEqual([])
  })

  test("runs the image's copy of the starter for bundles from before starters were a download", async () => {
    const home = await mkdtemp(join(work, "home-"))
    const copy = await starter("a4")
    const folder = join(home, ".ren/code/starter", copy.version)
    await mkdir(folder, { recursive: true })
    await Bun.$`tar -xzf ${join(work, "starter-a4.tar.gz")} -C ${folder}`.quiet()
    await Bun.write(join(folder, ".ready"), "")
    const old = await bundle("brain", "b7", { "packages/cell/src/bun.ts": reporting("brain", "REN_START_SCRIPT") })
    await booted(home, [dependencies, old, executor])
    expect((await startsOf(home, "brain", 1)).map((each) => each.value)).toEqual([join(folder, "start.js")])
  })
})

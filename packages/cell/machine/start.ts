export * as MachineStart from "./start.js"

import { ExecutorVariables } from "@ren/hand-api/executor-variables"
import { Bundle } from "@ren/schema/bundle"
import { Schema } from "effect"
import { closeSync, openSync } from "node:fs"
import { mkdir, readdir, rename, rm, symlink } from "node:fs/promises"
import { dirname, join, relative } from "node:path"
import { Entrypoints } from "./entrypoints.js"

// oxlint-disable-next-line ren/no-comments -- What a machine runs: a brain with its tools' executor, a brain whose tools run on remote hands (no executor), or a remote hand (the executor only, open to the brains).
type Mode = "brain" | "brain-remote" | "hand"

const modeOf = (env: Readonly<Record<string, string | undefined>>): Mode => {
  if (env.REN_HAND) return "hand"
  return env.REN_HAND_PLACEMENT === "remote" ? "brain-remote" : "brain"
}

const isRunning = (pid: number) => Bun.spawnSync(["kill", "-0", String(pid)]).exitCode === 0

const exists = (path: string) => Bun.file(path).exists()

const readText = (path: string) =>
  Bun.file(path)
    .text()
    .then(
      (text) => text.trim(),
      () => "",
    )

const writeAtomic = async (path: string, content: string) => {
  await Bun.write(`${path}.next`, content)
  await rename(`${path}.next`, path)
}

// oxlint-disable-next-line ren/no-comments -- Takes the lock, or waits a second and tries again. A lock whose process is gone is free.
const acquire = async (lock: string, options: { readonly hasSaid: boolean }): Promise<void> => {
  if (
    await mkdir(lock).then(
      () => true,
      () => false,
    )
  )
    return Bun.write(join(lock, "pid"), String(process.pid)).then(() => {})
  const holder = Number(await readText(join(lock, "pid")))
  if (holder > 0 && !isRunning(holder)) await rm(lock, { recursive: true, force: true })
  else {
    if (!options.hasSaid) process.stderr.write("Another prepare runs; this one waits\n")
    await Bun.sleep(1000)
  }
  return acquire(lock, { hasSaid: true })
}

// oxlint-disable-next-line ren/no-comments -- One prepare at a time: an update can arrive while a slow download of the last one runs. mkdir is atomic.
const withLock = async <A>(code: string, run: () => Promise<A>) => {
  const lock = join(code, ".lock")
  await mkdir(code, { recursive: true })
  await acquire(lock, { hasSaid: false })
  try {
    return await run()
  } finally {
    await rm(lock, { recursive: true, force: true })
  }
}

const sha256Of = async (path: string) => {
  const hasher = new Bun.CryptoHasher("sha256")
  // oxlint-disable-next-line no-await-in-loop -- the chunks of one file, in order
  for await (const chunk of Bun.file(path).stream()) hasher.update(chunk)
  return hasher.digest("hex")
}

// oxlint-disable-next-line ren/no-comments -- A download through the egress meets the egress's certificate, so it trusts the bundle that caBundleOf writes: the system store is not ready yet when the first download starts.
const download = async (bundle: Bundle.Download, archive: string, ca: string | undefined) => {
  const response = await fetch(bundle.url, ca ? { tls: { ca: Bun.file(ca) } } : {})
  if (!response.ok) throw new Error(`The bundle ${bundle.kind} ${bundle.version} answered ${response.status}`)
  await mkdir(dirname(archive), { recursive: true })
  await Bun.write(`${archive}.part`, response)
  if ((await sha256Of(`${archive}.part`)) !== bundle.sha256) {
    await rm(`${archive}.part`, { force: true })
    throw new Error(`The bundle ${bundle.kind} ${bundle.version} does not match its sha256`)
  }
  await rename(`${archive}.part`, archive)
}

// oxlint-disable-next-line ren/no-comments -- Only the workspace links must resolve against this version's sources. Share the installed modules through one relative link instead of hard-linking every file on every source update.
const unpack = async (archive: string, target: string, dependencies: string | undefined) => {
  const part = `${target}.part`
  await rm(part, { recursive: true, force: true })
  await mkdir(part, { recursive: true })
  if (dependencies) {
    const entries = await readdir(dependencies)
    const workspace = entries
      .filter((name) => name !== "node_modules" && name !== ".ready")
      .map((name) => join(dependencies, name))
    if (workspace.length) await Bun.$`cp -a ${workspace} ${part}`.quiet()
    if (entries.includes("node_modules"))
      await symlink(relative(part, join(dependencies, "node_modules")), join(part, "node_modules"))
  }
  await Bun.$`tar -xzf ${archive} -C ${part}`.quiet()
  await rm(target, { recursive: true, force: true })
  await rename(part, target)
  await Bun.write(join(target, ".ready"), "")
  await rm(archive, { force: true })
}

const versionsIn = (home: string) =>
  Promise.all(["brain", "executor"].map((kind) => readText(join(home, ".ren", `${kind}.version`))))

// oxlint-disable-next-line ren/no-comments -- Keeps the code that the brain and the executor run now, and the code they ran before this prepare: the old brain still runs for a moment after an update.
const removeUnused = async (code: string, kept: ReadonlySet<string>) => {
  const trees = await Array.fromAsync(
    new Bun.Glob("{brain,executor,dependencies}/*").scan({ cwd: code, onlyFiles: false }),
  )
  const isKept = (tree: string) => {
    const name = tree.slice(tree.indexOf("/") + 1)
    if (name.endsWith(".part")) return true
    return tree.startsWith("dependencies/") ? [...kept].some((each) => each.endsWith(`-${name}`)) : kept.has(name)
  }
  await Promise.all(
    trees.filter((tree) => !isKept(tree)).map((tree) => rm(join(code, tree), { recursive: true, force: true })),
  )
}

// oxlint-disable-next-line ren/no-comments -- Unpacks one bundle unless it is there already. A source bundle becomes current; a new executor stops the running one, which its supervisor starts again on the new tree. The brain stops itself (CodeUpdate).
const install = async (home: string, bundle: Bundle.Download, dependencies: Bundle.Download | undefined) => {
  const code = join(home, ".ren", "code")
  const target = join(code, bundle.kind, bundle.tree)
  if (!(await exists(join(target, ".ready")))) {
    const archive = join(code, "downloads", `${bundle.kind}-${bundle.version}.tar.gz`)
    const base =
      bundle.kind === "dependencies" || !dependencies ? undefined : join(code, "dependencies", dependencies.tree)
    await unpack(archive, target, base)
  }
  if (bundle.kind === "dependencies") return
  const file = join(home, ".ren", `${bundle.kind}.version`)
  const previous = await readText(file)
  await writeAtomic(file, bundle.tree)
  const executor = Number(await readText(join(home, ".ren", "executor.pid")))
  if (bundle.kind === "executor" && previous && previous !== bundle.tree && executor > 0)
    Bun.spawnSync(["kill", "-TERM", String(executor)])
}

export const prepare = (home: string, bundles: ReadonlyArray<Bundle.Download>, ca?: string) =>
  withLock(join(home, ".ren", "code"), async () => {
    const before = await versionsIn(home)
    const code = join(home, ".ren", "code")
    const dependencies = bundles.find((bundle) => bundle.kind === "dependencies")
    const missing = (
      await Promise.all(
        bundles.map(async (bundle) => ({
          bundle,
          isReady: await exists(join(code, bundle.kind, bundle.tree, ".ready")),
        })),
      )
    )
      .filter((each) => !each.isReady)
      .map((each) => each.bundle)
    // oxlint-disable-next-line ren/no-comments -- Every archive downloads at once: the network is the slow part of a cold start.
    await Promise.all(
      missing.map((bundle) => download(bundle, join(code, "downloads", `${bundle.kind}-${bundle.version}.tar.gz`), ca)),
    )
    // oxlint-disable-next-line ren/no-comments -- The dependencies unpack first, because each source bundle unpacks onto a copy of them; the sources then unpack beside each other.
    await Promise.all(
      bundles.filter((bundle) => bundle.kind === "dependencies").map((bundle) => install(home, bundle, undefined)),
    )
    await Promise.all(
      bundles.filter((bundle) => bundle.kind !== "dependencies").map((bundle) => install(home, bundle, dependencies)),
    )
    await removeUnused(code, new Set([...before, ...(await versionsIn(home))].filter(Boolean)))
  })

const prepareUntilReady = async (
  home: string,
  bundles: ReadonlyArray<Bundle.Download>,
  ca: string | undefined,
): Promise<void> => {
  const isReady = await prepare(home, bundles, ca).then(
    () => true,
    (error: unknown) => {
      process.stderr.write(`The bundles are not ready; the next try is in 5 s: ${String(error)}\n`)
      return false
    },
  )
  if (isReady) return
  await Bun.sleep(5000)
  return prepareUntilReady(home, bundles, ca)
}

const caVariables = [
  "SSL_CERT_FILE",
  "REQUESTS_CA_BUNDLE",
  "NODE_EXTRA_CA_CERTS",
  "CURL_CA_BUNDLE",
  "GIT_SSL_CAINFO",
  "AWS_CA_BUNDLE",
]

const attempt = async (description: string, command: Promise<{ readonly exitCode: number }>) => {
  if ((await command).exitCode !== 0) process.stderr.write(`${description} failed; the machine goes on without it\n`)
}

// oxlint-disable-next-line ren/no-comments -- The CA bundle that every client trusts: the system store plus the egress CA. It is written before the bundles download, because a download through the egress meets the egress's certificate.
const caBundleOf = async (home: string) => {
  const ca = join(home, ".ren", "egress-ca.pem")
  if (!(await exists(ca))) return
  const bundle = join(home, ".ren", "ca-bundle.pem")
  await writeAtomic(
    bundle,
    `${await Bun.file("/etc/ssl/certs/ca-certificates.crt").text()}${await Bun.file(ca).text()}`,
  )
  return bundle
}

// oxlint-disable-next-line ren/no-comments -- Ren uploads the egress CA before brain.env. Every client trusts the system store plus that CA, from a bundle in the user's home, so no root is needed. Docker reads only the system store and Chromium only its NSS store; the full template has both. Both stores are slow to change, so they change beside the downloads, which trust the bundle file itself.
const isInstalled = async (home: string) => {
  const installed = Bun.file("/usr/local/share/ca-certificates/ren-egress.crt")
  const uploaded = Bun.file(join(home, ".ren", "egress-ca.pem"))
  return (await installed.exists()) && (await uploaded.exists()) && (await installed.text()) === (await uploaded.text())
}
const trustEgress = async (home: string, bundle: string | undefined): Promise<void> => {
  if (!bundle) return
  const ca = join(home, ".ren", "egress-ca.pem")
  // oxlint-disable-next-line ren/no-comments -- An image built with this deployment's egress CA trusts it already; the store update is most of this function's time.
  if (!(await isInstalled(home)) && (await Bun.$`sudo -n true`.nothrow().quiet()).exitCode === 0) {
    await attempt(
      "Adding the egress CA to the system store",
      Bun.$`sudo cp ${ca} /usr/local/share/ca-certificates/ren-egress.crt && sudo update-ca-certificates`
        .nothrow()
        .quiet(),
    )
    if ((await Bun.$`sudo systemctl is-active --quiet docker`.nothrow().quiet()).exitCode === 0)
      await attempt("Restarting Docker for the egress CA", Bun.$`sudo systemctl restart docker`.nothrow().quiet())
  }
  if (Bun.which("certutil")) {
    const nssdb = join(home, ".pki", "nssdb")
    await mkdir(nssdb, { recursive: true })
    if (!(await exists(join(nssdb, "cert9.db"))))
      await attempt(
        "Making Chromium's certificate store",
        Bun.$`certutil -d sql:${nssdb} -N --empty-password`.nothrow().quiet(),
      )
    await Bun.$`certutil -d sql:${nssdb} -D -n ren-egress`.nothrow().quiet()
    await attempt(
      "Adding the egress CA to Chromium",
      Bun.$`certutil -d sql:${nssdb} -A -t C,, -n ren-egress -i ${ca}`.nothrow().quiet(),
    )
  }
}

// oxlint-disable-next-line ren/no-comments -- The executor runs in the ren-tools slice when the machine has systemd, so the tools' memory has its own limit (75%) and the brain survives a tool that fills memory. OOMPolicy=continue: an out-of-memory kill stops one process, not the whole scope. setpriv gives the user's groups (docker); systemd-run --uid gives root's.
const toolsOf = async (home: string) => {
  const slice = ["systemd-run", "--quiet", "--scope", "--slice=ren-tools.slice", "-p", "OOMPolicy=continue"]
  if ((await Bun.$`sudo -n ${slice} true`.nothrow().quiet()).exitCode !== 0) return { prefix: [], env: {} }
  return {
    prefix: [
      "sudo",
      "-E",
      "env",
      `PATH=${process.env.PATH ?? ""}`,
      `HOME=${home}`,
      ...slice,
      "--",
      "setpriv",
      `--reuid=${process.getuid?.() ?? 0}`,
      `--regid=${process.getgid?.() ?? 0}`,
      "--init-groups",
      "--",
    ],
    env: { REN_TOOLS_MEMORY_EVENTS: "/sys/fs/cgroup/ren.slice/ren-tools.slice/memory.events" },
  }
}

// oxlint-disable-next-line ren/no-comments -- Starts a process with its output appended to its log.
const spawnLogged = (
  command: ReadonlyArray<string>,
  options: { readonly log: string; readonly cwd?: string; readonly env: Readonly<Record<string, string | undefined>> },
) => {
  const log = openSync(options.log, "a")
  const child = Bun.spawn([...command], {
    ...(options.cwd && { cwd: options.cwd }),
    env: options.env,
    stdout: log,
    stderr: log,
  })
  closeSync(log)
  return child
}

// oxlint-disable-next-line ren/no-comments -- Runs the process once; the next delay is 1 s after a run of a minute or more, else double the last one, up to 30 s.
const runOnce = async (name: string, start: () => Promise<Bun.Subprocess>, home: string, delay: number) => {
  const startedAt = Date.now()
  const code = await (await start()).exited
  await Bun.write(join(home, ".ren", `${name}.exit`), String(code))
  const next = Date.now() - startedAt >= 60_000 ? 1000 : Math.min(delay * 2, 30_000)
  await Bun.sleep(next)
  return next
}

const supervise = async (name: string, start: () => Promise<Bun.Subprocess>, home: string) => {
  let delay = 500
  // oxlint-disable-next-line no-await-in-loop -- a supervisor runs its process again for the life of the machine
  for (;;) delay = await runOnce(name, start, home, delay)
}

// oxlint-disable-next-line ren/no-comments -- A brain that does not answer /ren/state for a minute is stopped with SIGKILL, so its supervisor starts it again; brain.stuck tells Ren why it ended.
const probe = async (brain: Bun.Subprocess, port: string, home: string, missed: number) => {
  await Bun.sleep(5000)
  const answered = await fetch(`http://127.0.0.1:${port}/ren/state`, { signal: AbortSignal.timeout(5000) }).then(
    () => true,
    () => false,
  )
  const next = answered ? 0 : missed + 1
  if (next >= 12 && brain.exitCode === null) {
    await Bun.write(join(home, ".ren", "brain.stuck"), "120")
    brain.kill("SIGKILL")
  }
  return next
}

const watch = async (brain: Bun.Subprocess, port: string, home: string) => {
  let missed = 0
  // oxlint-disable-next-line no-await-in-loop -- one probe every 5 s while the brain runs
  while (brain.exitCode === null) missed = await probe(brain, port, home, missed)
}

// oxlint-disable-next-line ren/no-comments -- Before Ren uploads brain.env, a brain from the code the image holds loads its modules and waits for its variables (src/bun.ts). A template keeps it waiting, so a new machine starts with the brain's code loaded; brain.env then decides if it serves or a new brain starts.
export interface Waiting {
  readonly tree: string
  readonly child: Bun.Subprocess
  readonly file: string
}
export const early = async (home: string): Promise<Waiting | undefined> => {
  const ren = join(home, ".ren")
  const trees = await readdir(join(ren, "code", "brain")).catch(() => [])
  const ready = (
    await Promise.all(
      trees.map(async (tree) => ((await exists(join(ren, "code", "brain", tree, ".ready"))) ? [tree] : [])),
    )
  ).flat()
  const tree = ready.length === 1 ? ready.at(0) : undefined
  if (!tree) return undefined
  const file = join(ren, "brain.go")
  await Promise.all([rm(file, { force: true }), rm(`${file}.waiting`, { force: true })])
  await mkdir(join(home, "workspace"), { recursive: true })
  const child = spawnLogged(["bun", join(ren, "code", "brain", tree, Entrypoints.brain)], {
    log: join(ren, "brain.log"),
    cwd: join(home, "workspace"),
    env: { ...process.env, REN_HOME: home, REN_WAIT_FILE: file },
  })
  const loaded = async (deadline: number): Promise<void> => {
    if ((await exists(`${file}.waiting`)) || child.exitCode !== null || Date.now() > deadline) return
    await Bun.sleep(50)
    return loaded(deadline)
  }
  await loaded(Date.now() + 120_000)
  return child.exitCode === null ? { tree, child, file } : undefined
}
// oxlint-disable-next-line ren/no-comments -- Ren writes brain.env as shell assignments; the shell reads it, as start.sh once did.
export const variablesOf = async (home: string): Promise<Readonly<Record<string, string>>> => {
  const file = join(home, ".ren", "brain.env")
  if (!(await exists(file)) || Bun.file(file).size === 0) return Bun.sleep(25).then(() => variablesOf(home))
  const read = Bun.spawnSync(["sh", "-c", 'set -a; . "$1"; env -0', "sh", file], { env: {} })
  return Object.fromEntries(
    read.stdout
      .toString()
      .split("\0")
      .flatMap((entry) => {
        const at = entry.indexOf("=")
        const name = entry.slice(0, at)
        return at > 0 && !["PWD", "OLDPWD", "SHLVL", "_"].includes(name) ? [[name, entry.slice(at + 1)]] : []
      }),
  )
}
const main = async (env: Readonly<Record<string, string | undefined>>, waiting?: Waiting) => {
  const home = env.HOME ?? "/home/user"
  const ren = join(home, ".ren")
  await mkdir(join(home, "workspace"), { recursive: true })
  const ca = await caBundleOf(home)
  const trusted = ca ? Object.fromEntries(caVariables.map((name) => [name, ca])) : {}
  // oxlint-disable-next-line ren/no-comments -- The certificate stores, the tools probe and the bundles are independent: the downloads trust the bundle file, so they run side by side. The processes start after all three: starting the brain beside the stores' CPU work made it load slower.
  const [, tools] = await Promise.all([
    trustEgress(home, ca),
    toolsOf(home),
    prepareUntilReady(home, Schema.decodeUnknownSync(Bundle.Downloads)(env.REN_BUNDLES), ca),
  ])
  // oxlint-disable-next-line ren/no-comments -- The download links are for this start only. An update brings its own, so the brain, the executor and the agent's commands do not get them.
  const base = { ...Object.fromEntries(Object.entries(env).filter((entry) => entry[0] !== "REN_BUNDLES")), ...trusted }
  const mode = modeOf(env)
  const executor = async () => {
    const tree = await readText(join(ren, "executor.version"))
    const own = {
      ...tools.env,
      PORT: env.EXECUTOR_PORT ?? "4100",
      EXECUTOR_HOST: mode === "hand" ? "0.0.0.0" : "127.0.0.1",
      EXECUTOR_WORKSPACE: join(home, "workspace"),
    }
    const child = spawnLogged([...tools.prefix, "bun", join(ren, "code", "executor", tree, Entrypoints.executor)], {
      log: join(ren, "executor.log"),
      env: {
        ...base,
        ...own,
        ...ExecutorVariables.hiding([...ExecutorVariables.hiddenIn(env), ...Object.keys(own)]),
      },
    })
    await Bun.write(join(ren, "executor.pid"), String(child.pid))
    return child
  }
  const port = env.BRAIN_PORT ?? "4800"
  const adoptable = { waiting }
  // oxlint-disable-next-line ren/no-comments -- The waiting brain serves only when it runs the code Ren wants and the image's store already trusts the egress, since a process reads its CA at start.
  const isTrusted = !ca || (await isInstalled(home))
  const brain = async () => {
    const tree = await readText(join(ren, "brain.version"))
    const variables = { ...base, REN_HOME: home, PORT: port, REN_BRAIN_VERSION: tree }
    const found = adoptable.waiting
    adoptable.waiting = undefined
    if (found?.tree === tree && isTrusted && mode !== "hand") {
      await writeAtomic(found.file, JSON.stringify(variables))
      void watch(found.child, port, home)
      return found.child
    }
    found?.child.kill("SIGKILL")
    const child = spawnLogged(["bun", join(ren, "code", "brain", tree, Entrypoints.brain)], {
      log: join(ren, "brain.log"),
      cwd: join(home, "workspace"),
      env: variables,
    })
    void watch(child, port, home)
    return child
  }
  if (mode === "hand") adoptable.waiting?.child.kill("SIGKILL")
  await Promise.all([
    ...(mode === "brain-remote" ? [] : [supervise("executor", executor, home)]),
    ...(mode === "hand" ? [] : [supervise("brain", brain, home)]),
  ])
}

if (import.meta.main) {
  const home = process.env.HOME ?? "/home/user"
  if (process.argv[2] === "prepare") {
    const isPrepared = await prepare(
      home,
      Schema.decodeUnknownSync(Bundle.Downloads)(process.argv[3]),
      await caBundleOf(home),
    ).then(
      () => true,
      (error: unknown) => {
        process.stderr.write(`${String(error)}\n`)
        return false
      },
    )
    process.exit(isPrepared ? 0 : 1)
  }
  const waiting = process.env.REN_BUNDLES ? undefined : await early(home)
  // oxlint-disable-next-line ren/no-comments -- The template's start check waits for this file, so its snapshot holds the waiting brain.
  await Bun.write(join(home, ".ren", "start.ready"), "")
  await main(process.env.REN_BUNDLES ? process.env : { ...process.env, ...(await variablesOf(home)) }, waiting)
}

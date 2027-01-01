export * as MachineStart from "./start.js"

import { ExecutorVariables } from "@ren/hand-api/executor-variables"
import { Forwarder } from "@ren/hand-api/forwarder"
import { HandApi } from "@ren/hand-api/hand-api"
import { Bundle } from "@ren/schema/bundle"
import { Option, Schema } from "effect"
import { Database, SQLiteError } from "bun:sqlite"
import { closeSync, openSync, watchFile } from "node:fs"
import { lstat, mkdir, mkdtemp, readdir, readlink, realpath, rename, rm, symlink, writeFile } from "node:fs/promises"
import { userInfo } from "node:os"
import { basename, dirname, isAbsolute, join, resolve } from "node:path"
import { Entrypoints } from "./entrypoints.js"

// oxlint-disable-next-line ren/no-comments -- What a machine runs: a brain with its tools' executor, a brain whose tools run on remote hands (no executor), or a remote hand (the executor only, open to the brains).
type Mode = "brain" | "brain-remote" | "hand"

const modeOf = (env: Readonly<Record<string, string | undefined>>): Mode => {
  if (env.REN_HAND) return "hand"
  return env.REN_HAND_PLACEMENT === "remote" ? "brain-remote" : "brain"
}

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

// oxlint-disable-next-line ren/no-comments -- SQLite holds an OS lock until close, including when the process dies. Never remove the lock file: contenders must open the same inode.
const withLock = async <A>(
  code: string,
  run: () => Promise<A>,
  options: { readonly name: "prepare" | "steps"; readonly within: number } = { name: "prepare", within: 60_000 },
) => {
  await mkdir(code, { recursive: true })
  using lock = new Database(join(code, `${options.name}.sqlite`))
  lock.run("PRAGMA busy_timeout = 0")
  const startedAt = performance.now()
  let isWaiting = false
  while (!lock.inTransaction) {
    try {
      lock.run("BEGIN IMMEDIATE")
    } catch (error) {
      if (!(error instanceof SQLiteError) || error.code !== "SQLITE_BUSY") throw error
      if (performance.now() - startedAt >= options.within) throw new Error("Another update of this machine still runs")
      if (!isWaiting) process.stderr.write("Another update of this machine runs; this one waits\n")
      isWaiting = true
      // oxlint-disable-next-line no-await-in-loop -- let the current writer run, including one in this process
      await Bun.sleep(250)
    }
  }
  return await run()
}

const sha256Of = async (path: string) => {
  const hasher = new Bun.CryptoHasher("sha256")
  // oxlint-disable-next-line no-await-in-loop -- the chunks of one file, in order
  for await (const chunk of Bun.file(path).stream()) hasher.update(chunk)
  return hasher.digest("hex")
}

const downloadWithin = 180_000

const downloadTries = 3

const downloadOnce = async (bundle: Bundle.Download, part: string) => {
  const response = await fetch(bundle.url, { signal: AbortSignal.timeout(downloadWithin), redirect: "error" }).catch(
    () => {
      throw new Error(`Could not download ${bundle.kind} ${bundle.version} within ${downloadWithin / 1000} seconds`)
    },
  )
  if (!response.ok) throw new Error(`The bundle ${bundle.kind} ${bundle.version} answered ${response.status}`)
  await Bun.write(part, response)
  if ((await sha256Of(part)) !== bundle.sha256)
    throw new Error(`The bundle ${bundle.kind} ${bundle.version} does not match its sha256`)
}

// oxlint-disable-next-line ren/no-comments -- The archive has its name only when it is whole: a cut or wrong download is deleted and tried again.
const download = async (bundle: Bundle.Download, archive: string, tried = 1): Promise<void> => {
  const part = `${archive}.part`
  await mkdir(dirname(archive), { recursive: true })
  const failure = await downloadOnce(bundle, part).then(
    () => undefined,
    (error: unknown) => ({ error }),
  )
  if (!failure) return rename(part, archive)
  await rm(part, { force: true })
  if (tried >= downloadTries) throw failure.error
  await Bun.sleep(tried * 500)
  return download(bundle, archive, tried + 1)
}

const versionFile = (home: string, kind: Bundle.Kind) => join(home, ".ren", `${kind}.version`)

// oxlint-disable-next-line ren/no-comments -- The folder of each part that the machine runs now.
const versionsIn = async (home: string): Promise<Bundle.Versions> => {
  const ren = join(home, ".ren")
  const folder = await realpath(join(ren, "current")).catch(() => ren)
  return Object.fromEntries(
    (
      await Promise.all(
        Bundle.kinds.map(async (kind) => [kind, await readText(join(folder, `${kind}.version`))] as const),
      )
    ).filter((entry) => entry[1] !== ""),
  )
}

const executorVersionOf = (versions: Bundle.Versions) =>
  Bundle.executorVersion(versions.executor ?? "", versions.starter ?? "")

const inCode = (versions: Bundle.Versions, kind: string) => join(kind, versions[kind] ?? "")

const restarting = (process: "brain" | "executor") =>
  Bundle.kinds.filter((kind) => Bundle.restarts[kind].includes(process))

const Running = Schema.fromJsonString(Schema.Struct({ pid: Schema.Int, tree: Schema.String, starter: Schema.String }))
const Previous = Schema.fromJsonString(Bundle.Versions)

// oxlint-disable-next-line ren/no-comments -- Of each part it got, keeps the versions that the machine runs now or can go back to, and the one from before this prepare: it still runs for a moment after an update.
const removeUnused = async (code: string, kinds: ReadonlyArray<Bundle.Kind>, kept: ReadonlyArray<Bundle.Versions>) => {
  const trees = await Array.fromAsync(new Bun.Glob(`{${kinds.join(",")}}/*`).scan({ cwd: code, onlyFiles: false }))
  await Promise.all(
    trees
      .filter((tree) => !tree.endsWith(".part") && !kept.some((versions) => tree === inCode(versions, dirname(tree))))
      .map((tree) => rm(join(code, tree), { recursive: true, force: true })),
  )
}

const programs = {
  brain: [Entrypoints.brain],
  executor: [Entrypoints.executor],
  starter: ["start.js", "iron-proxy"],
  claude: ["claude"],
  dependencies: [],
}
const Package = Schema.Struct({ version: Schema.NonEmptyString })
const packageVersion = async (path: string) =>
  Schema.decodeUnknownSync(Package)(await Bun.file(join(path, "package.json")).json()).version

const checkTree = async (folder: string, kind: Bundle.Kind, dependencies: string) => {
  const root = await realpath(folder)
  if (!(await lstat(folder)).isDirectory()) throw new Error(`Invalid ${kind} folder`)
  await Promise.all(
    programs[kind].map(async (name) => {
      const file = join(folder, name)
      const stat = await lstat(file)
      if (
        !stat.isFile() ||
        !stat.size ||
        (await realpath(file)) !== join(root, name) ||
        ((name === "iron-proxy" || name === "claude") && !(stat.mode & 0o111))
      )
        throw new Error(`Invalid ${kind} program: ${name}`)
    }),
  )
  if (
    kind === "claude" &&
    (await packageVersion(folder)) !==
      (await packageVersion(join(dependencies, "packages/brain/node_modules/@anthropic-ai/claude-agent-sdk")))
  )
    throw new Error("The claude program does not match the installed SDK version")
}

const unpackMissing = async (code: string, bundle: Bundle.Download, dependencies: string) => {
  const target = join(code, bundle.kind, bundle.tree)
  await mkdir(dirname(target), { recursive: true })
  if ((await realpath(dirname(target))) !== join(await realpath(code), bundle.kind))
    throw new Error(`Invalid ${bundle.kind} directory`)
  if (await exists(join(target, ".ready"))) return checkTree(target, bundle.kind, dependencies)
  const archive = join(code, "downloads", `${bundle.kind}-${bundle.version}.tar.gz`)
  const part = `${target}.part`
  try {
    await download(bundle, archive)
    if (bundle.kind === "brain" || bundle.kind === "executor") {
      const copied = await Bun.$`cp ${process.platform === "linux" ? "-al" : "-R"} ${dependencies} ${part}`
        .nothrow()
        .quiet()
      if (copied.exitCode !== 0) throw new Error(`Copying dependencies failed: ${copied.stderr.toString().slice(-350)}`)
      await rm(join(part, ".ready"), { force: true })
    } else await mkdir(part)
    const unpacked = await Bun.$`tar -xzf ${archive} -C ${part}`.nothrow().quiet()
    if (unpacked.exitCode !== 0)
      throw new Error(`tar: unpacking ${bundle.kind} failed: ${unpacked.stderr.toString().slice(-350)}`)
    const links = (await Bun.$`find ${part} -type l -print0`.text()).split("\0").filter(Boolean)
    await Promise.all(
      links.map(async (file) => {
        const link = await readlink(file)
        if (isAbsolute(link) || !resolve(dirname(file), link).startsWith(`${part}/`))
          throw new Error(`Link outside the ${bundle.kind} archive`)
      }),
    )
    await checkTree(part, bundle.kind, dependencies)
    await rm(join(part, ".ready"), { force: true })
    await Bun.write(join(part, ".ready"), "")
    await rm(target, { recursive: true, force: true })
    await rename(part, target)
  } finally {
    await Promise.all([part, archive, `${archive}.part`].map((path) => rm(path, { force: true, recursive: true })))
  }
}

const previousIn = async (home: string) =>
  Schema.decodeUnknownSync(Previous)((await readText(join(home, ".ren/current/previous"))) || "{}")

// oxlint-disable-next-line ren/no-comments -- What a machine goes back to after `after`. A hand keeps its last release that proved itself until the one it runs did too, however many updates come before that. A release from before this record has no mark, so its fallback stays.
const fallbackFor = async (
  home: string,
  before: Bundle.Versions,
  after: Bundle.Versions,
  options: { readonly isHand?: boolean },
) => {
  const kept = await previousIn(home)
  const isTrial = options.isHand && kept.executor && !(await exists(join(home, ".ren/current/proven")))
  const fallback = isTrial ? kept : before
  return executorVersionOf(fallback) === executorVersionOf(after) ? {} : fallback
}

// oxlint-disable-next-line ren/no-comments -- The compatibility links stay fixed. One rename commits the whole release, including the versions retained for recovery.
const activate = async (home: string, after: Bundle.Versions, previous: Bundle.Versions) => {
  const ren = join(home, ".ren")
  const current = join(ren, "current")
  const generations = join(ren, "generations")
  await mkdir(generations, { recursive: true })
  const generation = await mkdtemp(join(generations, "release-"))
  await Promise.all(Object.entries(after).map((entry) => Bun.write(join(generation, `${entry[0]}.version`), entry[1])))
  await Bun.write(join(generation, "previous"), Schema.encodeSync(Previous)(previous))
  for (const kind of Bundle.kinds) {
    const path = versionFile(home, kind)
    const link = `current/${kind}.version`
    // oxlint-disable-next-line no-await-in-loop -- install the permanent readers before switching the pointer
    if ((await readlink(path).catch(() => "")) === link) continue
    // oxlint-disable-next-line no-await-in-loop -- an unexpected file must fail the entire switch
    await symlink(link, path)
  }
  const pending = `${current}.next`
  await rm(pending, { force: true })
  await symlink(`generations/${basename(generation)}`, pending)
  await rename(pending, current)
  await Promise.all(
    (await readdir(generations))
      .filter((name) => name !== basename(generation))
      .map((name) => rm(join(generations, name), { force: true, recursive: true })),
  )
}

// oxlint-disable-next-line ren/no-comments -- Makes the parts from before the failed version current again. False when another update came meanwhile, or when the machine has no older executor.
const goBack = (home: string, failed: string) =>
  withLock(join(home, ".ren", "code"), async () => {
    const previous = await previousIn(home)
    if (executorVersionOf(await versionsIn(home)) !== failed || !previous.executor) return false
    await activate(home, previous, {})
    await writeAtomic(join(home, ".ren", "executor.failed"), failed)
    return true
  })

const Steps = Schema.fromJsonString(
  Schema.Struct({ image: Schema.optionalKey(Schema.String), ran: Schema.Array(Schema.String) }),
)

// oxlint-disable-next-line ren/no-comments -- From the time that the request came. Ren waits 10 minutes for the answer, and has to hear which step took too long.
const updateWithin = 9 * 60_000

interface StepOptions {
  readonly env: Readonly<Record<string, string | undefined>>
  readonly within: number
  readonly endsAt: number
}

const stopGroup = async (pid: number) => {
  // oxlint-disable-next-line no-await-in-loop -- until the last process of the group is gone
  while (Bun.spawnSync(["kill", "-KILL", "--", `-${pid}`]).exitCode === 0) await Bun.sleep(10)
}

// oxlint-disable-next-line ren/no-comments -- A step can outlive an update that was killed, so it holds its own lock while it runs, and ends with its whole process group when its time is over.
const runStep = async (home: string, step: HandApi.UpdateInput["steps"][number], options: StepOptions) => {
  const left = options.endsAt - Date.now()
  // oxlint-disable-next-line ren/no-comments -- The next try begins with this step, and gives it all the time.
  if (left < options.within / 2) throw new Error(`There was no time left for the step ${step.command}`)
  const seconds = String(Math.ceil(left / 1000))
  const guard =
    process.platform === "linux"
      ? ["timeout", "-s", "KILL", seconds, "flock", "-o", join(home, ".ren", "steps.lock")]
      : []
  const child = Bun.spawn([...(step.user === "root" ? ["sudo", "-n"] : []), ...guard, "sh", "-c", step.command], {
    env: options.env,
    stdin: "ignore",
    stdout: "ignore",
    stderr: "pipe",
  })
  // oxlint-disable-next-line ren/no-comments -- `timeout` has its own process group, which a stop of this update does not reach.
  const stopping: { done?: Promise<never> } = {}
  const stop = () => {
    stopping.done = stopGroup(child.pid).then(() => process.exit(1))
  }
  process.once("SIGTERM", stop)
  const error = lastOf(child.stderr)
  const code = await child.exited
  process.off("SIGTERM", stop)
  await stopping.done
  if (code === 0) return
  if (Date.now() >= options.endsAt)
    throw new Error(`The step ${step.command} did not end in time, so the machine stopped it`)
  // oxlint-disable-next-line ren/no-comments -- A program that the step left running can hold stderr open.
  throw new Error(`The step ${step.command} failed: ${await Promise.race([error, Bun.sleep(1000).then(() => "")])}`)
}

// oxlint-disable-next-line ren/no-comments -- Runs the steps that the template added, one update at a time. The record has the image that the machine counted as, and the steps that ran for it, in order: the same update goes on after them, also when it got longer meanwhile. Any other update runs from its start, so a command that repeats runs again.
const runSteps = async (
  home: string,
  update: HandApi.UpdateInput,
  options: StepOptions & { readonly checkNewest: () => Promise<void> },
) => {
  const record = join(home, ".ren", "steps.json")
  const hashes = update.steps.map((step) =>
    new Bun.CryptoHasher("sha256").update(`${step.user}\n${step.command}`).digest("hex"),
  )
  const recorded = Schema.decodeUnknownSync(Steps)((await readText(record)) || '{"ran":[]}')
  const isSame =
    recorded.image === update.image &&
    recorded.ran.every((hash, index) => index >= hashes.length || hashes[index] === hash)
  const ran = isSame ? Math.min(recorded.ran.length, hashes.length) : 0
  const hidden = new Set([ExecutorVariables.hidden, ...ExecutorVariables.hiddenIn(options.env)])
  const visible = Object.fromEntries(Object.entries(options.env).filter((entry) => !hidden.has(entry[0])))
  for (const [index, step] of update.steps.entries()) {
    if (index < ran) continue
    // oxlint-disable-next-line no-await-in-loop -- a newer update can come during any step
    await options.checkNewest()
    // oxlint-disable-next-line no-await-in-loop -- a step can need the ones before it, and the first that failed ends the update
    await runStep(home, step, { ...options, env: visible })
    // oxlint-disable-next-line no-await-in-loop -- each step counts as soon as it ran
    await writeAtomic(
      record,
      Schema.encodeSync(Steps)({ ...(update.image && { image: update.image }), ran: hashes.slice(0, index + 1) }),
    )
  }
}

const lastOf = async (stream: ReadableStream<Uint8Array>) => {
  const decoder = new TextDecoder()
  let last = ""
  // oxlint-disable-next-line no-await-in-loop -- the chunks of one stream, in order
  for await (const chunk of stream) last = (last + decoder.decode(chunk, { stream: true })).slice(-500)
  return last
}

const legacyHand = ["dependencies", "executor"] as const

const fallbackOf = async (home: string) => {
  const path = join(home, ".ren/starter.fallback")
  const record = await readText(path)
  const version = record.split("\n").at(0) ?? ""
  if (record && !Schema.is(Bundle.Version)(version)) throw new Error("Invalid fallback starter version")
  return { version, record, path }
}

const stopOutdatedExecutor = async (home: string, before: Bundle.Versions, after: Bundle.Versions) => {
  const ren = join(home, ".ren")
  const executor = Number(await readText(join(ren, "executor.pid")))
  const running = Schema.decodeUnknownOption(Running)(await readText(join(ren, "executor.running")))
  const stale = Option.match(running, {
    onNone: () => restarting("executor").some((kind) => before[kind] && before[kind] !== after[kind]),
    onSome: (child) =>
      child.pid === executor && (child.tree !== after.executor || child.starter !== (after.starter ?? "")),
  })
  if (executor > 1 && stale) Bun.spawnSync(["kill", "-TERM", String(executor)])
}

const checkDownloads = (bundles: ReadonlyArray<Bundle.Download>) => {
  if (
    ![Bundle.kinds, Bundle.legacy, Bundle.needs.hand, legacyHand].some((expected) => Bundle.complete(bundles, expected))
  )
    throw new Error("Incomplete or duplicate machine downloads")
  for (const part of bundles) {
    const url = URL.parse(part.url)
    if (
      !Schema.is(Bundle.Version)(part.version) ||
      !url ||
      url.username ||
      url.password ||
      url.hash ||
      !(["https:", "http:"].includes(url.protocol) || part.url === `file:///tmp/bundles/${Bundle.keyOf(part)}`) ||
      part.tree !== Bundle.treeOf(bundles, part.kind)
    )
      throw new Error(`Invalid ${part.kind} download`)
  }
}

// oxlint-disable-next-line ren/no-comments -- Notes what Ren asked for last. An update that an ended executor left running goes on only while that is still the same, whether the newer request names a newer or an older release. The download links are different in each request.
const accept = async (home: string, update: HandApi.UpdateInput) => {
  const path = join(home, ".ren", "update.newest")
  const wanted = new Bun.CryptoHasher("sha256")
    .update(JSON.stringify([update.image, update.steps, Bundle.versionsOf(update.parts)]))
    .digest("hex")
  await Bun.write(path, wanted)
  return async () => {
    if ((await readText(path)) !== wanted) throw new Error("A newer update of this machine replaced this one")
  }
}

// oxlint-disable-next-line ren/no-comments -- Gets the parts that the machine lacks, and makes them current only when all of them are there, so a failed download leaves the machine on its old code. A new executor stops the running one, which start.js starts again; the brain stops itself (CodeUpdate).
export const prepare = async (
  home: string,
  bundles: ReadonlyArray<Bundle.Download>,
  options: {
    readonly isHand?: boolean
    readonly keepsExecutor?: boolean
    readonly checkNewest?: () => Promise<void>
  } = {},
) => {
  if (!bundles.length) return
  checkDownloads(bundles)
  const checkNewest = options.checkNewest ?? (await accept(home, { parts: bundles, steps: [] }))
  const code = join(home, ".ren", "code")
  return withLock(code, async () => {
    const abandoned = await Array.fromAsync(
      new Bun.Glob(`{${Bundle.kinds.join(",")}}/*.part`).scan({ cwd: code, onlyFiles: false }),
    )
    await Promise.all([...abandoned, "downloads"].map((path) => rm(join(code, path), { force: true, recursive: true })))
    await mkdir(join(code, "downloads"))
    const before = await versionsIn(home)
    const dependencies = join(code, "dependencies", Bundle.treeOf(bundles, "dependencies"))
    for (const bundle of bundles.toSorted(
      (a, b) => Number(b.kind === "dependencies") - Number(a.kind === "dependencies"),
    ))
      // oxlint-disable-next-line no-await-in-loop -- one archive on the disk at a time
      await unpackMissing(code, bundle, dependencies)
    const ren = join(home, ".ren")
    const after: Bundle.Versions = Object.fromEntries(bundles.map((bundle) => [bundle.kind, bundle.tree]))
    // oxlint-disable-next-line ren/no-comments -- With no image seed (including a self-host build), pin the first verified download. Never promote a later update to fallback.
    const fallback = await fallbackOf(home).then(async (pin) => {
      if (pin.version && after.starter) return pin.version
      if (!pin.version && before.starter) throw new Error("No verified fallback starter for rollback")
      const selected = pin.version || after.starter
      if (!selected) return ""
      const folder = join(code, "starter", selected)
      await checkTree(folder, "starter", dependencies)
      const hashes = await Bun.$`sha256sum start.js iron-proxy`.cwd(folder).text()
      const checked = `${selected}\n${hashes.trim()}`
      if (!(await exists(join(folder, ".ready"))) || (pin.record && pin.record !== checked))
        throw new Error("The fallback starter or forwarder changed")
      if (!pin.record) await writeAtomic(pin.path, checked)
      return selected
    })
    await checkNewest()
    const changed = Bundle.kinds.some((kind) => before[kind] !== after[kind])
    const previous = changed ? await fallbackFor(home, before, after, options) : await previousIn(home)
    if (changed) await activate(home, after, previous)
    await rm(join(ren, "executor.failed"), { force: true })
    if (!options.keepsExecutor) await stopOutdatedExecutor(home, before, after)
    await removeUnused(
      code,
      bundles.map((bundle) => bundle.kind),
      [previous, before, after, { starter: fallback }],
    )
  })
}

const requestLine = /^REN_BUNDLES='(.*)'$/mu

// oxlint-disable-next-line ren/no-comments -- The release that Ren asks for in brain.env, which it writes at the start of a machine, and later for a hand that cannot update itself.
const requestIn = async (home: string) =>
  requestLine
    .exec(await readText(join(home, ".ren", "brain.env")))
    ?.at(1)
    ?.replaceAll(`'"'"'`, "'") ?? ""

// oxlint-disable-next-line ren/no-comments -- A request counts one time. Else a later start would install it again over the release that Ren chose since then. A newer request stays.
const endRequest = async (home: string, request?: string) => {
  if (!request || (await requestIn(home)) !== request) return
  const path = join(home, ".ren", "brain.env")
  await writeAtomic(path, (await Bun.file(path).text()).replace(requestLine, "REN_BUNDLES='[]'"))
}

const caVariables = [
  "SSL_CERT_FILE",
  "REQUESTS_CA_BUNDLE",
  "NODE_EXTRA_CA_CERTS",
  "CURL_CA_BUNDLE",
  "GIT_SSL_CAINFO",
  "AWS_CA_BUNDLE",
]

const systemCA = "/usr/local/share/ca-certificates/ren-egress.crt"

const attempt = async (description: string, command: Promise<{ readonly exitCode: number }>) => {
  if ((await command).exitCode !== 0) process.stderr.write(`${description} failed; the machine goes on without it\n`)
}

// oxlint-disable-next-line ren/no-comments -- Ren uploads the egress CA before brain.env; in split mode it is the forwarder's CA. Every client trusts the system store plus that CA, from a bundle in the user's home. Docker, Chromium and Java read only their own stores.
const trustEgress = async (home: string): Promise<Readonly<Record<string, string>>> => {
  const ca = join(home, ".ren", "egress-ca.pem")
  if (!(await exists(ca))) return {}
  const bundle = join(home, ".ren", "ca-bundle.pem")
  await Bun.write(bundle, `${await Bun.file("/etc/ssl/certs/ca-certificates.crt").text()}${await Bun.file(ca).text()}`)
  // oxlint-disable-next-line ren/no-comments -- A restart of Docker stops the agent's containers, so a newer start.js on a machine that trusts the CA leaves it alone.
  const isTrusted = (await Bun.$`cmp -s ${ca} ${systemCA}`.nothrow().quiet()).exitCode === 0
  if (!isTrusted && (await Bun.$`sudo -n true`.nothrow().quiet()).exitCode === 0) {
    await attempt(
      "Adding the egress CA to the system store",
      Bun.$`sudo cp ${ca} ${systemCA} && sudo update-ca-certificates`.nothrow().quiet(),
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
  if (Bun.which("keytool")) {
    const keytool = ["keytool", "-cacerts", "-storepass", "changeit", "-noprompt", "-alias", "ren-egress"]
    await Bun.$`sudo -n ${keytool} -delete`.nothrow().quiet()
    await attempt(
      "Adding the egress CA to Java's keystore",
      Bun.$`sudo -n ${keytool} -importcert -file ${ca}`.nothrow().quiet(),
    )
  }
  return Object.fromEntries(caVariables.map((name) => [name, bundle]))
}

// oxlint-disable-next-line ren/no-comments -- Split mode: the forwarder takes all outbound TCP and sends credential requests to the egress. When it cannot start, the boot stops and Ren replaces the machine.
const forwarder = {
  port: "15001",
  user: "ren-forward",
  keys: "/etc/ren-forward",
  folder: "/var/lib/ren-forward",
  program: "/opt/ren/iron-proxy",
}

// oxlint-disable-next-line ren/no-comments -- Loaded at once, so the redirect never runs without its exceptions. UDP 443 is refused, so clients fall back to TCP.
const redirectRules = `
table inet ren_forward
delete table inet ren_forward
table inet ren_forward {
  chain output {
    type nat hook output priority -100; policy accept;
    ip daddr 127.0.0.0/8 return
    ip6 daddr ::1 return
    meta skuid "${forwarder.user}" return
    meta l4proto tcp redirect to :${forwarder.port}
  }
  chain prerouting {
    type nat hook prerouting priority -100; policy accept;
    iifname "docker0" meta l4proto tcp redirect to :${forwarder.port}
    iifname "br-*" meta l4proto tcp redirect to :${forwarder.port}
  }
  chain http3 {
    type filter hook output priority 0; policy accept;
    udp dport 443 reject
  }
  chain http3_containers {
    type filter hook forward priority 0; policy accept;
    iifname "docker0" udp dport 443 reject
    iifname "br-*" udp dport 443 reject
  }
}
`

// oxlint-disable-next-line ren/no-comments -- The program comes with the starter, in a home that the forwarder's user cannot enter, so root copies it out.
const setUpForwarder = (user: string) => `
set -e
install -m 0755 "${join(import.meta.dir, "iron-proxy")}" ${forwarder.program}
if [ ! -s ${forwarder.keys}/ca.crt ]; then
  rm -rf ${forwarder.keys} && mkdir -p ${forwarder.keys}
  ${forwarder.program} generate-ca --outdir ${forwarder.keys} --name "Ren sandbox forwarder" --alg rsa4096 >/dev/null
  chown -R ${forwarder.user} ${forwarder.keys} && chmod 0700 ${forwarder.keys} && chmod 0644 ${forwarder.keys}/ca.crt
fi
mkdir -p ${forwarder.folder} && chown ${user}:${forwarder.user} ${forwarder.folder} && chmod 0770 ${forwarder.folder}
cat ${forwarder.keys}/ca.crt
`

const isListening = (port: string) =>
  Bun.connect({ hostname: "127.0.0.1", port: Number(port), socket: { data: () => {} } }).then(
    (socket) => {
      socket.end()
      return true
    },
    () => false,
  )

const waitForPort = async (port: string, tries: number): Promise<boolean> => {
  if (await isListening(port)) return true
  if (tries <= 0) return false
  await Bun.sleep(100)
  return waitForPort(port, tries - 1)
}

// oxlint-disable-next-line ren/no-comments -- Until the brain's first pull, the list names Ren.
const seedDecryptList = async (renUrl: string | undefined) => {
  const file = Forwarder.decryptListIn(forwarder.folder)
  if ((await exists(file)) || !renUrl) return
  const url = new URL(renUrl)
  await writeAtomic(
    file,
    JSON.stringify({ hosts: [url.hostname], ports: url.port === "" ? [] : [Number(url.port)], includesAnyHost: false }),
  )
}

const startForwarder = async (
  home: string,
  egress: string,
  renUrl: string | undefined,
  supervisor: ReturnType<typeof supervising>,
) => {
  if ((await Bun.$`sudo -n true`.nothrow().quiet()).exitCode !== 0)
    throw new Error("Split mode needs sudo for the forwarder")
  const ca = await Bun.$`sudo -n sh -c ${setUpForwarder(userInfo().username)}`.nothrow().quiet()
  if (ca.exitCode !== 0) throw new Error(`Setting up the forwarder failed: ${ca.stderr.toString()}`)
  await Bun.write(join(home, ".ren", "egress-ca.pem"), ca.stdout)
  await seedDecryptList(renUrl)
  const command = [
    "sudo",
    "-n",
    "-u",
    forwarder.user,
    forwarder.program,
    "forward",
    "--port",
    forwarder.port,
    "--decrypt-list",
    Forwarder.decryptListIn(forwarder.folder),
    "--events",
    Forwarder.eventsIn(forwarder.folder),
    "--egress",
    egress,
    "--ca-cert",
    `${forwarder.keys}/ca.crt`,
    "--ca-key",
    `${forwarder.keys}/ca.key`,
  ]
  void supervisor.run("forwarder", async () =>
    spawnLogged(command, { log: join(home, ".ren", "forwarder.log"), env: { PATH: process.env.PATH } }),
  )
  if (!(await waitForPort(forwarder.port, 100))) throw new Error("The forwarder did not listen within 10 s")
  const rules = await Bun.$`sudo -n nft -f - < ${new Response(redirectRules)}`.nothrow().quiet()
  if (rules.exitCode !== 0) throw new Error(`Sending outbound TCP to the forwarder failed: ${rules.stderr.toString()}`)
  return forwarder.folder
}

// oxlint-disable-next-line ren/no-comments -- The executor, and each chat's `claude` through the brain's REN_TOOLS_PREFIX, run in the ren-tools slice when the machine has systemd, so the tools' memory has its own limit (75%) and the brain survives a tool or a chat that fills memory. OOMPolicy=continue: an out-of-memory kill stops one process, not the whole scope. setpriv gives the user's groups (docker); systemd-run --uid gives root's. --pdeathsig: a SIGKILL to sudo, which it cannot pass on, also ends the process instead of leaving it running.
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
      "--pdeathsig=SIGKILL",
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

const stopWithin = 10_000

const provenMsOf = (env: Readonly<Record<string, string | undefined>>) => Number(env.EXECUTOR_PROVEN_MS ?? 60_000)

const failedStarts = 3

const readyWithin = 60_000

const refusedFor = 10 * 60_000

// oxlint-disable-next-line ren/no-comments -- True when this run of the executor answered and lasted. One that runs but does not answer is stopped, so that it counts as a failed start.
const provesItself = async (executor: Bun.Subprocess, port: string, within: number, provenMs: number) => {
  const startedAt = Date.now()
  const deadline = startedAt + within
  while (executor.exitCode === null) {
    // oxlint-disable-next-line no-await-in-loop -- one probe after the other
    const answered = await fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(5000) }).then(
      (response) => response.status < 500,
      () => false,
    )
    if (answered)
      return Promise.race([
        executor.exited.then(() => false),
        Bun.sleep(Math.max(0, startedAt + provenMs - Date.now())).then(() => true),
      ])
    if (Date.now() >= deadline) {
      executor.kill("SIGKILL")
      return false
    }
    // oxlint-disable-next-line no-await-in-loop -- one probe after the other
    await Bun.sleep(500)
  }
  return false
}

// oxlint-disable-next-line ren/no-comments -- What a process does after a run: true when other code is current now, which starts at once.
type Ended = () => Promise<boolean>

// oxlint-disable-next-line ren/no-comments -- Runs each process again for the life of the machine, or until an update made another starter current: then nothing starts again, and start.sh starts the new start.js.
const supervising = (home: string, provenMs: number) => {
  const running = new Map<string, Bun.Subprocess>()
  const isReplaced = async () => {
    if (!(await exists(join(home, ".ren/current/previous")))) return false
    const current = (await readText(versionFile(home, "starter"))) || (await fallbackOf(home)).version
    return current !== "" && current !== basename(import.meta.dir)
  }
  // oxlint-disable-next-line ren/no-comments -- The next delay is 1 s after a run of a minute or more, else double the last one, up to 30 s.
  const runOnce = async (name: string, start: () => Promise<Bun.Subprocess>, delay: number, ended: Ended) => {
    const startedAt = Date.now()
    const child = await start()
    running.set(name, child)
    await Bun.write(join(home, ".ren", `${name}.exit`), String(await child.exited))
    if (await ended()) return 500
    const next = Date.now() - startedAt >= provenMs ? 1000 : Math.min(delay * 2, 30_000)
    if (!(await isReplaced())) await Bun.sleep(next)
    return next
  }
  return {
    run: async (name: string, start: () => Promise<Bun.Subprocess>, ended: Ended = async () => false) => {
      let delay = 500
      // oxlint-disable-next-line no-await-in-loop -- one run after the other
      while (!(await isReplaced())) delay = await runOnce(name, start, delay, ended)
    },
    stop: async (name: string) => {
      const child = running.get(name)
      if (!child) return
      child.kill("SIGTERM")
      const limit = setTimeout(() => child.kill("SIGKILL"), stopWithin)
      await child.exited
      clearTimeout(limit)
    },
  }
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

const main = async (env: Readonly<Record<string, string | undefined>>) => {
  const home = env.HOME ?? "/home/user"
  const ren = join(home, ".ren")
  await mkdir(join(home, "workspace"), { recursive: true })
  await mkdir(ren, { recursive: true })
  const mode = modeOf(env)
  const needed = Bundle.needs[mode === "hand" ? "hand" : "brain"]
  const bundles = decodeDownloads(env.REN_BUNDLES)
  const provenMs = provenMsOf(env)
  const supervisor = supervising(home, provenMs)
  const forwarderFolder = env.REN_EGRESS_FORWARD
    ? await startForwarder(home, env.REN_EGRESS_FORWARD, env.REN_URL, supervisor)
    : undefined
  const trusted = await trustEgress(home)
  await prepare(
    home,
    bundles.filter((bundle) => needed.includes(bundle.kind)),
    { isHand: mode === "hand" },
  )
  // oxlint-disable-next-line ren/no-comments -- Ren can restart between activation and hello, so another release can arrive through this file even after the first switch.
  if (mode === "hand") {
    if (bundles.length) await endRequest(home, env.REN_BUNDLES)
    const receive = async () => {
      const request = await requestIn(home)
      if (!request) return
      const parts = decodeDownloads(request)
      if (!Bundle.complete(parts, Bundle.needs.hand) && !Bundle.complete(parts, legacyHand)) return
      await prepare(home, parts, { isHand: true })
      await endRequest(home, request)
    }
    const changed = () =>
      void receive().catch(() => process.stderr.write("The executor update failed; Ren can retry it\n"))
    watchFile(join(ren, "brain.env"), { interval: 500 }, changed)
    // oxlint-disable-next-line ren/no-comments -- After a failed update, brain.env can still name the parts that did not start. Only a new write of the file asks for them again.
    if (!(await readText(versionFile(home, "starter"))) && !(await exists(join(ren, "executor.failed")))) changed()
  }
  // oxlint-disable-next-line ren/no-comments -- The download links are for this start only. An update brings its own, so the brain, the executor and the agent's commands do not get them.
  const base = { ...Object.fromEntries(Object.entries(env).filter((entry) => entry[0] !== "REN_BUNDLES")), ...trusted }
  const tools = await toolsOf(home)
  const trial = { version: "", failures: 0, isProven: false }
  const executorPort = env.EXECUTOR_PORT ?? "4100"
  const executor = async () => {
    const release = await realpath(join(ren, "current")).catch(() => ren)
    const versions = await versionsIn(home)
    const version = executorVersionOf(versions)
    Object.assign(trial, { version, isProven: false, ...(trial.version !== version && { failures: 0 }) })
    const tree = versions.executor ?? ""
    const starter = versions.starter ?? ""
    const receipt = join(ren, "executor.ready")
    await rm(receipt, { force: true })
    const own = {
      ...tools.env,
      PORT: executorPort,
      EXECUTOR_HOST: mode === "hand" ? "0.0.0.0" : "127.0.0.1",
      EXECUTOR_WORKSPACE: join(home, "workspace"),
      REN_EXECUTOR_VERSION: version,
      ...(mode === "hand" && { REN_START_SCRIPT: import.meta.path }),
      ...(mode === "brain" && { REN_EXECUTOR_RECEIPT: receipt }),
      ...(forwarderFolder && { REN_FORWARD_DIR: forwarderFolder }),
    }
    const child = spawnLogged([...tools.prefix, "bun", join(ren, "code", "executor", tree, Entrypoints.executor)], {
      log: join(ren, "executor.log"),
      env: {
        ...base,
        ...own,
        ...ExecutorVariables.hiding([...ExecutorVariables.hiddenIn(env), ...Object.keys(own)]),
      },
    })
    await writeAtomic(join(ren, "executor.running"), Schema.encodeSync(Running)({ pid: child.pid, tree, starter }))
    await writeAtomic(join(ren, "executor.pid"), String(child.pid))
    if (mode === "hand")
      void provesItself(child, executorPort, Number(env.EXECUTOR_READY_MS ?? readyWithin), provenMs).then(
        async (isProven) => {
          if (!isProven) return
          trial.isProven = true
          // oxlint-disable-next-line ren/no-comments -- Fails when an update made another release current meanwhile, and this folder is gone.
          await writeFile(join(release, "proven"), "").catch(() => {})
        },
      )
    return child
  }
  // oxlint-disable-next-line ren/no-comments -- Only a hand goes back: a brain needs the executor of its own release, so Ren replaces that machine.
  const executorEnded: Ended = async () => {
    trial.failures = trial.isProven ? 0 : trial.failures + 1
    return mode === "hand" && trial.failures >= failedStarts && (await goBack(home, trial.version))
  }
  const port = env.BRAIN_PORT ?? "4800"
  const brain = async () => {
    const versions = await versionsIn(home)
    const running = Object.fromEntries(
      restarting("brain").flatMap((kind) => (versions[kind] ? [[kind, versions[kind]]] : [])),
    )
    const child = spawnLogged(["bun", join(ren, "code", inCode(versions, "brain"), Entrypoints.brain)], {
      log: join(ren, "brain.log"),
      cwd: join(home, "workspace"),
      env: {
        ...base,
        ...tools.env,
        ...(tools.prefix.length > 0 && { REN_TOOLS_PREFIX: JSON.stringify(tools.prefix) }),
        REN_HOME: home,
        PORT: port,
        REN_BRAIN_VERSION: versions.brain,
        REN_BRAIN_PARTS: Schema.encodeSync(Schema.fromJsonString(Bundle.Versions))(running),
        REN_START_SCRIPT: import.meta.path,
        ...(versions.claude && { REN_CLAUDE: join(ren, "code", inCode(versions, "claude"), "claude") }),
        ...(forwarderFolder && { REN_FORWARD_DIR: forwarderFolder }),
      },
    })
    void watch(child, port, home)
    return child
  }
  // oxlint-disable-next-line ren/no-comments -- For a newer starter, the executor stops only after the brain ended: the brain first answers the update that brought it.
  await Promise.all([
    ...(mode === "brain-remote" ? [] : [supervisor.run("executor", executor, executorEnded)]),
    ...(mode === "hand" ? [] : [supervisor.run("brain", brain).then(() => supervisor.stop("executor"))]),
  ])
  await supervisor.stop("forwarder")
}

const decodeDownloads = (text: string | undefined) => {
  const decoded = Schema.decodeUnknownOption(Bundle.Downloads)(text)
  if (Option.isNone(decoded)) throw new Error("Invalid machine downloads")
  return decoded.value
}

if (import.meta.main) {
  const home = process.env.HOME ?? "/home/user"
  const command = process.argv[2]
  if (command === "prepare" || command === "update") {
    const isHand = modeOf(process.env) === "hand"
    const run = async () => {
      if (command === "prepare") return prepare(home, decodeDownloads(process.argv[3]), { isHand })
      const update = Schema.decodeUnknownSync(Schema.fromJsonString(HandApi.UpdateInput))(process.argv[3])
      const checkNewest = await accept(home, update)
      const within = Number(process.env.EXECUTOR_UPDATE_MS ?? updateWithin)
      const endsAt = Number(process.argv[4] ?? Date.now()) + within
      if (update.steps.length)
        await withLock(
          join(home, ".ren", "code"),
          () => runSteps(home, update, { env: process.env, checkNewest, within, endsAt }),
          { name: "steps", within: endsAt - Date.now() },
        )
      const failed = join(home, ".ren", "executor.failed")
      const wanted = Bundle.executorVersion(
        Bundle.treeOf(update.parts, "executor"),
        Bundle.versionsOf(update.parts).starter,
      )
      if (isHand && (await readText(failed)) === wanted && Date.now() - Bun.file(failed).lastModified < refusedFor)
        throw new Error("This release did not start here just now. The hand goes on with the one from before it.")
      const request = isHand && update.parts.length ? await requestIn(home) : ""
      await prepare(home, update.parts, { isHand, keepsExecutor: isHand, checkNewest })
      await endRequest(home, request)
    }
    const isPrepared = await run().then(
      () => true,
      (error: unknown) => {
        process.stderr.write(`${String(error)}\n`)
        return false
      },
    )
    process.exit(isPrepared ? 0 : 1)
  }
  await main(process.env)
  process.exit(0)
}

export * as DeviceProgramFile from "./program.js"

import { Database } from "bun:sqlite"
import { DeviceProcess } from "@ren/schema/device-process"
import type { Device } from "@ren/schema/device"
import { Effect, Option, Schema, Stream } from "effect"
import { HttpClient } from "effect/http"
import { chmod, lstat, mkdir, open, readdir, realpath, rename, rm, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import { join } from "node:path"
import { Output } from "../services/output.js"

export const home = () => join(homedir(), ".ren")

const bin = () => join(home(), "bin")

const prefix = "ren-device-"

const partial = ".partial"

export interface Installed extends Schema.Schema.Type<typeof Installed> {}
export const Installed = Schema.Struct({ version: Schema.String, sha256: Schema.String })

const State = Schema.fromJsonString(Schema.Struct({ current: Installed }))

const stateFile = () => join(home(), "device-program.json")

export const pathOf = (program: Pick<Installed, "version">) => join(bin(), `${prefix}${program.version}`)

const failure = (message: string) => new Output.Failure({ message })

// oxlint-disable-next-line ren/no-comments -- Only the way to the file failed, so the same download can work later.
export class CutOff extends Schema.TaggedError<CutOff>()("DeviceProgramFile.CutOff", { message: Schema.String }) {}

const messageOf = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause))

// oxlint-disable-next-line ren/no-comments -- Somebody else who can write in one of these folders could put another program there, or read the device token.
const secure = async (path: string) => {
  await mkdir(path, { recursive: true, mode: 0o700 })
  const real = await realpath(path)
  const found = await lstat(real)
  if (!found.isDirectory() || found.uid !== process.getuid?.())
    throw new Error(`${path} belongs to another user of this computer. Remove it, then run ren device connect again.`)
  if (found.mode & 0o077) await chmod(real, 0o700)
}

export const prepare = Effect.tryPromise({
  try: async () => {
    const own = await lstat(await realpath(homedir()))
    if (own.mode & 0o022)
      throw new Error(`Other users of this computer can write in ${homedir()}. Run: chmod go-w ${homedir()}`)
    await secure(home())
    await secure(bin())
  },
  catch: (cause) => failure(messageOf(cause)),
})

// oxlint-disable-next-line ren/no-comments -- What a download that was cut off left behind. Only with the lock: another `ren` can download now.
export const clean = Effect.tryPromise(async () => {
  for (const name of await readdir(bin()))
    if (name.startsWith(prefix) && name.endsWith(partial)) await rm(join(bin(), name), { force: true })
}).pipe(Effect.ignore)

// oxlint-disable-next-line ren/no-comments -- The system frees the lock when this process ends, also when it is killed, so there is never an old lock to clean up.
export const alone = Effect.acquireRelease(
  Effect.try({
    try: () => {
      const lock = new Database(join(home(), "device.lock"), { create: true })
      lock.run("pragma busy_timeout = 0")
      lock.run("begin exclusive")
      return lock
    },
    catch: () => failure("ren device connect runs already on this computer. Stop it there first."),
  }),
  (lock) => Effect.sync(() => lock.close()),
)

// oxlint-disable-next-line ren/no-comments -- Only this user can read it from its first byte, and nobody finds half of it. Bun.write does not use the mode.
const replace = async (path: string, text: string) => {
  const temporary = `${path}.${process.pid}`
  await rm(temporary, { force: true })
  await writeFile(temporary, text, { mode: 0o600, flag: "wx" })
  await rename(temporary, path)
}

const hashOf = async (path: string) => {
  const hash = new Bun.CryptoHasher("sha256")
  for await (const part of Bun.file(path).stream()) hash.update(part)
  return hash.digest("hex")
}

// oxlint-disable-next-line ren/no-comments -- Before each start, so a file that changed on the disk never runs.
export const isIntact = (program: Installed) =>
  Effect.tryPromise(async () => (await hashOf(pathOf(program))) === program.sha256).pipe(
    Effect.orElseSucceed(() => false),
  )

export const stored = Effect.tryPromise(() => Bun.file(stateFile()).text()).pipe(
  Effect.flatMap(Schema.decodeEffect(State)),
  Effect.map((state) => state.current),
  Effect.option,
)

// oxlint-disable-next-line ren/no-comments -- Called when a program proved that it works. The other versions go, but not one that waits for its turn or that still downloads. `coming` is asked after the list of files, because a download can end meanwhile.
export const keep = Effect.fn("DeviceProgramFile.keep")(
  function* (program: Installed, coming: () => ReadonlyArray<string>) {
    const text = yield* Schema.encodeEffect(State)({ current: { version: program.version, sha256: program.sha256 } })
    yield* Effect.tryPromise(async () => {
      await replace(stateFile(), text)
      const names = (await readdir(bin())).filter((name) => name.startsWith(prefix) && !name.endsWith(partial))
      const kept = new Set([program.version, ...coming()].map((version) => `${prefix}${version}`))
      for (const name of names) if (!kept.has(name)) await rm(join(bin(), name), { force: true })
    })
  },
  Effect.ignore({ log: "Warn" }),
)

const isLocal = (url: URL) => ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)

// oxlint-disable-next-line ren/no-comments -- The checksum is only worth something when nobody on the way can change it.
export const refusePlain = (server: URL) =>
  server.protocol === "https:" || isLocal(server)
    ? Effect.void
    : Effect.fail(
        failure(`${server.origin} has no HTTPS, so this computer cannot trust the program that it gets there.`),
      )

const Safe = Schema.String.check(Schema.isPattern(/^[0-9A-Za-z.-]{1,64}$/u))

export const download = Effect.fn("DeviceProgramFile.download")(function* (program: Device.Program) {
  yield* Schema.decodeUnknownEffect(Safe)(program.version).pipe(
    Effect.mapError(() => failure("Ren named a version that cannot be a file name.")),
  )
  const installed = { version: program.version, sha256: program.sha256 }
  if (yield* isIntact(installed)) return installed
  const http = HttpClient.filterStatusOk(yield* HttpClient.HttpClient)
  const target = pathOf(program)
  const temporary = `${target}.${process.pid}${partial}`
  const hash = new Bun.CryptoHasher("sha256")
  const size = { bytes: 0 }
  yield* Effect.gen(function* () {
    const file = yield* Effect.acquireRelease(
      Effect.tryPromise(() => open(temporary, "wx", 0o600)),
      (opened) => Effect.promise(() => opened.close()),
    )
    const response = yield* http.get(program.url)
    yield* response.stream.pipe(
      Stream.runForEach((bytes) =>
        Effect.gen(function* () {
          size.bytes += bytes.length
          if (size.bytes > program.sizeBytes) return yield* failure("The download is larger than Ren said.")
          hash.update(bytes)
          yield* Effect.tryPromise(() => file.appendFile(bytes))
        }),
      ),
    )
    if (size.bytes !== program.sizeBytes || hash.digest("hex") !== program.sha256)
      return yield* failure("The download is not the program that Ren named, so it was deleted.")
    yield* Effect.tryPromise(() => file.sync())
  }).pipe(
    Effect.scoped,
    Effect.andThen(
      Effect.tryPromise(async () => {
        await chmod(temporary, 0o700)
        await rename(temporary, target)
      }),
    ),
    Effect.timeout("15 minutes"),
    Effect.ensuring(Effect.promise(() => rm(temporary, { force: true }))),
    Effect.mapError((error) => {
      if (error instanceof Output.Failure) return error
      if (error._tag === "HttpClientError" || error._tag === "TimeoutError")
        return new CutOff({ message: "The program for this computer could not be downloaded." })
      const text = "cause" in error ? messageOf(error.cause) : error.message
      return failure(
        text.includes("ENOSPC")
          ? "The disk is full, so the program for this computer could not be saved."
          : "The program for this computer could not be downloaded.",
      )
    }),
  )
  return installed
})

const Stored = Schema.fromJsonString(DeviceProcess.StoredDevice)

const deviceFile = () => join(home(), "device.json")

export const device = Effect.tryPromise(() => Bun.file(deviceFile()).text()).pipe(
  Effect.flatMap(Schema.decodeEffect(Stored)),
  Effect.option,
)

export const store = Effect.fn("DeviceProgramFile.store")(function* (found: DeviceProcess.StoredDevice) {
  const text = yield* Schema.encodeEffect(Stored)(found)
  yield* Effect.tryPromise(async () => {
    await replace(deviceFile(), text)
  })
})

export const forget = Effect.promise(() => rm(deviceFile(), { force: true }))

export const isSame = (left: Option.Option<Installed>, right: Installed) =>
  Option.exists(left, (found) => found.version === right.version && found.sha256 === right.sha256)

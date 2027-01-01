import { describe, expect } from "bun:test"
import { DriveCopy } from "@ren/hand-api/drive-copy"
import { TestDevice } from "@ren/executor/testing"
import { Brain } from "@ren/schema/brain"
import type { Session } from "@ren/schema/session"
import { Database } from "@ren/db/database"
import { eq } from "drizzle-orm"
import { Effect, Exit, Schedule, Scope } from "effect"
import { FetchHttpClient } from "effect/http"
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { DeviceDrive } from "../src/device/drive.js"
import { Drives } from "../src/drives.js"
import { DeviceChat } from "./lib/device-chat.js"

const it = DeviceChat.it

type Chat = Effect.Success<ReturnType<typeof DeviceChat.make>>

const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes)

const inDrive = Effect.fnUntraced(function* (chat: Chat, path: string) {
  const drives = yield* Drives.Service
  return yield* drives.read(chat.owner, path).pipe(
    Effect.map(text),
    Effect.orElseSucceed(() => undefined),
  )
})

const putInDrive = Effect.fnUntraced(function* (chat: Chat, path: string, content: string) {
  const drives = yield* Drives.Service
  yield* drives.put(chat.owner, path, new TextEncoder().encode(content), "text/plain")
})

const onLaptop = (folder: string, path: string) =>
  Effect.promise(() => readFile(join(folder, path), "utf8").catch(() => undefined))

const save = (folder: string, path: string, content: string) =>
  Effect.promise(async () => {
    await mkdir(dirname(join(folder, path)), { recursive: true })
    await writeFile(join(folder, path), content)
  })

// oxlint-disable-next-line ren/no-comments -- Each look asks the disk or the storage, and the files get there by themselves.
const becomes = <A, E, R>(look: Effect.Effect<A, E, R>, expected: A) =>
  look.pipe(
    Effect.repeat({ until: (found) => found === expected, schedule: Schedule.spaced("20 millis") }),
    Effect.timeout("20 seconds"),
  )

const homeOf = Effect.map(
  Effect.acquireRelease(
    Effect.promise(() => mkdtemp(join(tmpdir(), "ren-laptop-"))),
    (path) => Effect.promise(() => rm(path, { recursive: true, force: true })),
  ),
  (home) => join(home, ".ren", "drive"),
)

const linksOf = (drive: DeviceDrive.Interface, chat: Chat, sessionId: Session.ID): DriveCopy.Ren => {
  const refused = (error: DeviceDrive.Refused | Drives.Unavailable) =>
    new DriveCopy.NoLink({
      message: "message" in error ? error.message : "The drive did not answer.",
      isFinal: error._tag === "DeviceDrive.Refused",
    })
  return {
    list: (input) => drive.list(chat.caller, sessionId, input).pipe(Effect.mapError(refused)),
    link: (input) =>
      (input.direction === "upload"
        ? drive.upload(chat.caller, sessionId, input)
        : Effect.map(drive.download(chat.caller, sessionId, input), (link) => ({ type: "link" as const, link }))
      ).pipe(Effect.mapError(refused)),
    remove: (input) => drive.remove(chat.caller, sessionId, input).pipe(Effect.mapError(refused)),
  }
}

// oxlint-disable-next-line ren/no-comments -- A laptop that runs the executor, and the brain of the chat. Closing it is a shut lid: the executor and its line end at once.
const awake = Effect.fnUntraced(function* (chat: Chat, root: string) {
  const scope = yield* Scope.make()
  const drive = yield* DeviceDrive.Service
  const folder = join(root, chat.owner.spaceId)
  const copy = yield* Effect.gen(function* () {
    const device = yield* TestDevice.serve({ root })
    const client = yield* device.client(Brain.ID.make(chat.caller.brainId))
    return yield* DriveCopy.make({
      spaceId: chat.owner.spaceId,
      client: Effect.succeed(client),
      ren: linksOf(drive, chat, chat.sessionId),
    })
  }).pipe(Scope.provide(scope), Effect.provide(FetchHttpClient.layer))
  yield* Effect.addFinalizer(() => Scope.close(scope, Exit.void))
  yield* copy.turnStarted
  return {
    folder,
    copy,
    open: copy.open({ kind: "space", folder, access: "write" }),
    shut: Scope.close(scope, Exit.void),
  }
})

describe("the drive of a space on a person's laptop", () => {
  it.live("a file that is saved on the laptop opens on another device, and a teammate's file comes to the laptop", () =>
    Effect.gen(function* () {
      const chat = yield* DeviceChat.make()
      yield* putInDrive(chat, "brand/logo.svg", "<svg/>")
      const laptop = yield* awake(chat, yield* homeOf)
      yield* laptop.open
      yield* becomes(onLaptop(laptop.folder, "brand/logo.svg"), "<svg/>")
      yield* save(laptop.folder, "report.txt", "from the laptop")
      yield* becomes(inDrive(chat, "report.txt"), "from the laptop")
      yield* becomes(
        Effect.sync(() => laptop.copy.files().length),
        0,
      )
      yield* putInDrive(chat, "brand/logo.svg", "<svg>new</svg>")
      yield* laptop.open
      yield* becomes(onLaptop(laptop.folder, "brand/logo.svg"), "<svg>new</svg>")
    }),
  )

  it.live("a file that was saved just before the lid closed is in the drive after the laptop is back", () =>
    Effect.gen(function* () {
      const chat = yield* DeviceChat.make()
      const home = yield* homeOf
      const before = yield* awake(chat, home)
      yield* before.open
      yield* before.shut
      yield* save(before.folder, "report.txt", "written at the last moment")
      expect(yield* inDrive(chat, "report.txt")).toBeUndefined()
      const after = yield* awake(chat, home)
      yield* after.open
      yield* becomes(inDrive(chat, "report.txt"), "written at the last moment")
    }),
  )

  it.live("when only the executor crashes during a turn, no file of the drive is saved a second time", () =>
    Effect.gen(function* () {
      const chat = yield* DeviceChat.make("Laptop")
      const drive = yield* DeviceDrive.Service
      const root = yield* homeOf
      const folder = join(root, chat.owner.spaceId)
      for (const name of ["a.txt", "b.txt"]) yield* putInDrive(chat, name, name)
      const start = Effect.gen(function* () {
        const scope = yield* Scope.make()
        const device = yield* TestDevice.serve({ root }).pipe(Scope.provide(scope))
        yield* Effect.addFinalizer(() => Scope.close(scope, Exit.void))
        const client = yield* device.client(Brain.ID.make(chat.caller.brainId))
        return { client, stop: Scope.close(scope, Exit.void) }
      })
      const laptop = { now: yield* start }
      const copy = yield* DriveCopy.make({
        spaceId: chat.owner.spaceId,
        client: Effect.sync(() => laptop.now.client),
        ren: linksOf(drive, chat, chat.sessionId),
      })
      yield* copy.turnStarted
      yield* copy.open({ kind: "space", folder, access: "write" })
      const notes = join(folder, ".ren/state.json")
      const before = yield* Effect.promise(() => readFile(notes, "utf8"))
      yield* becomes(onLaptop(folder, "a.txt"), "a.txt")
      yield* becomes(onLaptop(folder, "b.txt"), "b.txt")

      yield* laptop.now.stop
      // oxlint-disable-next-line ren/no-comments -- A crash: the notes are the ones from before the downloads.
      yield* Effect.promise(() => writeFile(notes, before))
      yield* save(folder, "mine.txt", "written before the crash")
      laptop.now = yield* start
      yield* becomes(inDrive(chat, "mine.txt"), "written before the crash")
      const listed = yield* drive.list(chat.caller, chat.sessionId, { kind: "space" })
      expect(listed.files.map((file) => file.path)).toEqual(["a.txt", "b.txt", "mine.txt"])
    }).pipe(Effect.provide(FetchHttpClient.layer)),
  )

  it.live("the turn goes on while the drive is copied, and a file that a tool needs comes first", () =>
    Effect.gen(function* () {
      const chat = yield* DeviceChat.make()
      yield* Effect.forEach(
        Array.from({ length: 30 }, (_, index) => `copies/${index}.txt`),
        (path) => putInDrive(chat, path, "x".repeat(60)),
        { concurrency: 8 },
      )
      yield* putInDrive(chat, "zz/needed.txt", "x".repeat(64))
      const laptop = yield* awake(chat, yield* homeOf)
      yield* laptop.open
      const names = yield* onLaptop(laptop.folder, ".ren-files.txt")
      expect(names?.trim().split("\n")).toHaveLength(31)
      expect(names).toContain("zz/needed.txt\tnot copied to this device yet")
      yield* laptop.copy.fetch("space", "zz/needed.txt")
      expect(yield* onLaptop(laptop.folder, "zz/needed.txt")).toBe("x".repeat(64))
      yield* becomes(onLaptop(laptop.folder, "copies/29.txt"), "x".repeat(60))
    }),
  )

  it.live("when a teammate changed the same file, both versions stay and the agent learns the new name", () =>
    Effect.gen(function* () {
      const chat = yield* DeviceChat.make()
      const home = yield* homeOf
      yield* putInDrive(chat, "plan.md", "first")
      const before = yield* awake(chat, home)
      yield* before.open
      yield* becomes(onLaptop(before.folder, "plan.md"), "first")
      yield* before.shut
      yield* save(before.folder, "plan.md", "mine")
      yield* putInDrive(chat, "plan.md", "theirs")
      const laptop = yield* awake(chat, home)
      yield* laptop.open
      yield* becomes(inDrive(chat, "plan (from Laptop).md"), "mine")
      yield* becomes(onLaptop(laptop.folder, "plan.md"), "theirs")
      expect(yield* inDrive(chat, "plan.md")).toBe("theirs")
      expect(yield* onLaptop(laptop.folder, "plan (from Laptop).md")).toBe("mine")
      expect(laptop.copy.takeNotices()).toEqual([
        "Somebody else changed plan.md in the drive. Both versions are in the drive now. Yours is plan (from Laptop).md.",
      ])
    }),
  )

  it.live("a file that an agent shows is saved, and one that the drive cannot take says why, also to the agent", () =>
    Effect.gen(function* () {
      const chat = yield* DeviceChat.make()
      const home = yield* homeOf
      const laptop = yield* awake(chat, home)
      yield* laptop.open
      yield* save(home, "../work/chart.html", "<p>chart</p>")
      yield* laptop.copy.put("space", "chats/one/chart.html", join(home, "../work/chart.html"))
      yield* becomes(inDrive(chat, "chats/one/chart.html"), "<p>chart</p>")
      yield* save(home, "../work/big.bin", "x".repeat(65))
      yield* laptop.copy.put("space", "big.bin", join(home, "../work/big.bin"))
      yield* becomes(
        Effect.sync(() => laptop.copy.files().at(0)?.state),
        "failed",
      )
      const reason = laptop.copy.files().at(0)?.reason ?? "none"
      expect(reason).toContain("at most 64 B")
      expect(laptop.copy.takeNotices()).toEqual([
        `The version of big.bin on this device is not in the drive: ${reason}`,
      ])
      expect(yield* inDrive(chat, "big.bin")).toBeUndefined()
    }),
  )

  it.live(
    "after the owner stops sharing with the space nothing more goes to or from the drive, and no file is lost",
    () =>
      Effect.gen(function* () {
        const chat = yield* DeviceChat.make()
        const database = yield* Database.Service
        yield* putInDrive(chat, "a.txt", "a")
        const laptop = yield* awake(chat, yield* homeOf)
        yield* laptop.open
        yield* becomes(onLaptop(laptop.folder, "a.txt"), "a")
        const shared = Database.Schema.device_space
        yield* database.db.delete(shared).where(eq(shared.device_id, chat.deviceId))
        yield* save(laptop.folder, "late.txt", "late")
        yield* becomes(
          Effect.sync(() => laptop.copy.files().at(0)?.state),
          "failed",
        )
        expect(yield* inDrive(chat, "late.txt")).toBeUndefined()
        expect(yield* onLaptop(laptop.folder, "late.txt")).toBe("late")
        expect((yield* Effect.flip(laptop.open)).message).toContain("no device that this space can use")
      }),
  )
})

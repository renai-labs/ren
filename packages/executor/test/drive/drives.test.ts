import { expect } from "bun:test"
import { Brain } from "@ren/schema/brain"
import { Space } from "@ren/schema/space"
import { Context, Duration, Effect, Layer, Option, Stream } from "effect"
import { TestClock } from "effect/testing"
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { DeviceDrives } from "../../src/drive/drives.js"
import { DriveStorage } from "../lib/drive-storage.js"
import { testEffect } from "../lib/effect.js"

const it = testEffect(Layer.empty)

const brain = Brain.ID.create()

const temporary = Effect.acquireRelease(
  Effect.promise(() => mkdtemp(join(tmpdir(), "ren-drives-"))),
  (path) => Effect.promise(() => rm(path, { recursive: true, force: true })),
)

// oxlint-disable-next-line ren/no-comments -- The executor from its start to its stop.
const running = <A, E, R>(root: string, use: (drives: DeviceDrives.Interface) => Effect.Effect<A, E, R>) =>
  Layer.build(DeviceDrives.layer({ root, settleFor: Duration.zero })).pipe(
    Effect.flatMap((context) => use(Context.get(context, DeviceDrives.Service))),
    Effect.scoped,
  )

const open = (drives: DeviceDrives.Interface, storage: DriveStorage.Interface, folder: string, spaceId: Space.ID) =>
  drives.open({
    spaceId,
    kind: "space",
    folder,
    access: "write",
    listId: crypto.randomUUID(),
    page: 0,
    files: storage.list(),
    isLast: true,
    isCopied: true,
  })

// oxlint-disable-next-line ren/no-comments -- Brings the whole drive to the device.
const copied = Effect.fnUntraced(function* (
  drives: DeviceDrives.Interface,
  storage: DriveStorage.Interface,
  folder: string,
  spaceId: Space.ID,
) {
  yield* open(drives, storage, folder, spaceId)
  const ref = { spaceId, kind: "space" as const }
  yield* drives.work(brain, ref).pipe(
    Stream.filter((event) => event.type === "wantsDownload"),
    Stream.take(storage.paths().length),
    Stream.runForEach((event) =>
      drives.transfer({
        ...ref,
        path: event.path,
        offer: event.offer,
        direction: "download",
        link: storage.link(event.path),
      }),
    ),
  )
})

const read = (path: string) => Effect.promise(() => readFile(path, "utf8").catch(() => undefined))

const write = (path: string, text: string) => Effect.promise(() => writeFile(path, text))

it.live("a file that a person saves in the folder is offered by itself, also after a restart", () =>
  Effect.gen(function* () {
    const root = yield* temporary
    const storage = yield* DriveStorage.make
    const spaceId = Space.ID.create()
    const folder = join(root, spaceId)
    const offered = (drives: DeviceDrives.Interface) =>
      drives.work(brain, { spaceId, kind: "space" }).pipe(
        Stream.filter((event) => event.type === "wantsUpload"),
        Stream.runHead,
        Effect.map(Option.map((event) => event.path)),
      )
    yield* running(root, (drives) =>
      Effect.gen(function* () {
        yield* open(drives, storage, folder, spaceId)
        yield* write(join(folder, "saved.txt"), "saved by a person")
        expect(yield* offered(drives)).toEqual(Option.some("saved.txt"))
      }),
    )
    yield* running(root, (drives) =>
      Effect.gen(function* () {
        expect(yield* drives.waiting).toMatchObject([{ spaceId, kind: "space", files: ["saved.txt"] }])
        yield* open(drives, storage, folder, spaceId)
        expect(yield* offered(drives)).toEqual(Option.some("saved.txt"))
      }),
    )
  }),
)

it.live("a change in a new folder is offered soon, and nobody hears before that that nothing waits", () =>
  Effect.gen(function* () {
    const root = yield* temporary
    const storage = yield* DriveStorage.make
    storage.put("plans/one.md", "one")
    const spaceId = Space.ID.create()
    const folder = join(root, spaceId)
    const ref = { spaceId, kind: "space" as const }
    const context = yield* Layer.build(DeviceDrives.layer({ root, settleFor: Duration.millis(500) }))
    const drives = Context.get(context, DeviceDrives.Service)
    yield* copied(drives, storage, folder, spaceId)
    yield* write(join(folder, "plans/one.md"), "changed here")
    yield* open(drives, storage, folder, spaceId)
    const heard = (until: string) =>
      drives.work(brain, ref).pipe(
        Stream.takeUntil((event) => event.type === until),
        Stream.runCollect,
        Effect.timeout("4 seconds"),
      )
    const events = yield* heard("wantsUpload")
    expect(events.map((event) => event.type)).not.toContain("idle")
    const wanted = events.at(-1)
    if (wanted?.type !== "wantsUpload") return yield* Effect.die(new Error("Nothing to upload"))
    yield* drives.transfer({
      ...ref,
      path: "plans/one.md",
      offer: wanted.offer,
      direction: "upload",
      ...storage.uploadLink("plans/one.md", storage.tag("plans/one.md") ?? null),
    })
    expect(storage.text("plans/one.md")).toBe("changed here")
    expect((yield* heard("idle")).map((event) => event.type)).not.toContain("wantsUpload")
  }),
)

it.live("a drive is only ever a folder directly in the folder of drives", () =>
  Effect.gen(function* () {
    const root = yield* temporary
    const elsewhere = yield* temporary
    const storage = yield* DriveStorage.make
    const spaceId = Space.ID.create()
    yield* running(root, (drives) =>
      Effect.forEach(
        [elsewhere, root, join(root, "one/two"), `${root}/../${elsewhere.split("/").at(-1)}`, join(root, ".ssh")],
        (folder) =>
          Effect.map(Effect.exit(open(drives, storage, folder, spaceId)), (exit) => expect(exit._tag).toBe("Failure")),
      ),
    )
    expect(yield* Effect.promise(() => readdir(elsewhere))).toEqual([])
  }),
)

it.live("a space that cannot use the device any more loses its copy, but no file that is not saved", () =>
  Effect.gen(function* () {
    const root = yield* temporary
    const storage = yield* DriveStorage.make
    storage.put("report.md", "in the drive")
    const kept = Space.ID.create()
    const ended = Space.ID.create()
    const unsaved = Space.ID.create()
    yield* running(root, (drives) =>
      Effect.gen(function* () {
        yield* Effect.forEach([kept, ended, unsaved], (spaceId) =>
          copied(drives, storage, join(root, spaceId), spaceId),
        )
        yield* write(join(root, unsaved, "mine.txt"), "not saved yet")
        yield* drives.keepOnly([kept])
      }),
    )
    expect((yield* Effect.promise(() => readdir(root))).toSorted()).toEqual([kept, unsaved].toSorted())
    expect(yield* read(join(root, kept, "report.md"))).toBe("in the drive")
    expect(yield* read(join(root, unsaved, "report.md"))).toBeUndefined()
    expect(yield* read(join(root, unsaved, "mine.txt"))).toBe("not saved yet")
  }),
)

it.effect("the copy of a space that nobody used for 14 days goes when the executor starts", () =>
  Effect.gen(function* () {
    const root = yield* temporary
    const storage = yield* DriveStorage.make
    storage.put("report.md", "in the drive")
    const spaceId = Space.ID.create()
    const file = join(root, spaceId, "report.md")
    yield* running(root, (drives) => copied(drives, storage, join(root, spaceId), spaceId))
    yield* TestClock.adjust(Duration.days(13))
    yield* running(root, () => Effect.void)
    expect(yield* read(file)).toBe("in the drive")
    yield* TestClock.adjust(Duration.days(2))
    yield* running(root, () => Effect.void)
    expect(yield* read(file)).toBeUndefined()
  }),
)

it.effect("a file that was saved in such a folder while the executor was off still waits for the drive", () =>
  Effect.gen(function* () {
    const root = yield* temporary
    const storage = yield* DriveStorage.make
    storage.put("report.md", "in the drive")
    const spaceId = Space.ID.create()
    yield* running(root, (drives) => copied(drives, storage, join(root, spaceId), spaceId))
    yield* write(join(root, spaceId, "mine.txt"), "not saved yet")
    yield* TestClock.adjust(Duration.days(15))
    yield* running(root, (drives) =>
      Effect.gen(function* () {
        expect(yield* drives.waiting).toMatchObject([{ spaceId, files: ["mine.txt"] }])
      }),
    )
    expect(yield* read(join(root, spaceId, "report.md"))).toBeUndefined()
  }),
)

it.live("a file that a person attached arrives whole, and never replaces a file of the same name", () =>
  Effect.gen(function* () {
    const root = yield* temporary
    const storage = yield* DriveStorage.make
    storage.put("brief.md", "from the drive")
    const path = join(root, "chat/attachments/brief.md")
    yield* running(join(root, "drive"), (drives) =>
      Effect.gen(function* () {
        yield* drives.download({ path, link: storage.link("brief.md") })
        expect(yield* read(path)).toBe("from the drive")
        yield* write(path, "changed here")
        expect((yield* Effect.exit(drives.download({ path, link: storage.link("brief.md") })))._tag).toBe("Failure")
      }),
    )
    expect(yield* read(path)).toBe("changed here")
    expect(yield* Effect.promise(() => readdir(join(root, "chat/attachments")))).toEqual(["brief.md"])
  }),
)

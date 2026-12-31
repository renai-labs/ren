export * as TestDrive from "./drive-folder.js"

import type { DriveApi } from "@ren/hand-api/drive-api"
import { Brain } from "@ren/schema/brain"
import { Space } from "@ren/schema/space"
import { Duration, Effect, Fiber, Queue, Stream } from "effect"
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { DriveDisk } from "../../src/drive/disk.js"
import { DriveFolder } from "../../src/drive/folder.js"
import { DriveStorage } from "./drive-storage.js"

export const brain: Brain.ID = Brain.ID.create()

export const ref = { spaceId: Space.ID.create(), kind: "space" } as const

export const temporary = Effect.acquireRelease(
  Effect.promise(() => mkdtemp(join(tmpdir(), "ren-drive-"))),
  (path) => Effect.promise(() => rm(path, { recursive: true, force: true })),
)

export const setup = Effect.fnUntraced(function* (options: { readonly settleFor?: Duration.Duration } = {}) {
  const root = join(yield* temporary, "drive")
  const storage = yield* DriveStorage.make
  const settings = { settleFor: options.settleFor ?? Duration.zero }
  const folder = yield* DriveFolder.make(root, ref, settings)
  // oxlint-disable-next-line ren/no-comments -- The executor stops at once, as in a crash, so it saves nothing of what it knows.
  return { root, storage, folder, restart: DriveFolder.make(root, ref, settings) }
})

type Setup = Effect.Success<ReturnType<typeof setup>>

export const open = (
  it: Pick<Setup, "folder" | "storage">,
  options: {
    readonly access?: "read" | "write"
    readonly isCopied?: boolean
    readonly files?: ReadonlyArray<DriveApi.File>
  } = {},
) =>
  it.folder.open({
    ...ref,
    folder: "/unused",
    access: options.access ?? "write",
    isCopied: options.isCopied ?? true,
    listId: crypto.randomUUID(),
    page: 0,
    files: options.files ?? it.storage.list(),
    isLast: true,
  })

type Wants<Type> = Extract<DriveApi.Event, { readonly type: Type }>

export const downloadOf = (it: Pick<Setup, "storage">, event: Wants<"wantsDownload">) => ({
  path: event.path,
  offer: event.offer,
  direction: "download" as const,
  link: it.storage.link(event.path),
})

export const uploadOf = (it: Pick<Setup, "storage">, event: Wants<"wantsUpload">) => ({
  path: event.path,
  offer: event.offer,
  direction: "upload" as const,
  ...it.storage.uploadLink(event.path, event.basedOn),
})

export const listen = Effect.fnUntraced(function* (folder: DriveFolder.Interface, reader: Brain.ID = brain) {
  const events = yield* Queue.unbounded<DriveApi.Event>()
  const fiber = yield* folder.work(reader).pipe(
    Stream.runForEach((event) => Queue.offer(events, event)),
    Effect.forkScoped({ startImmediately: true }),
  )
  yield* folder.check
  // oxlint-disable-next-line ren/no-comments -- An event goes from the folder through a stream to this queue. Nothing on that way waits for the system, so some turns are enough.
  const arrived = Effect.yieldNow.pipe(Effect.repeat({ times: 50 }))
  return {
    events,
    stop: Fiber.interrupt(fiber),
    seen: Effect.andThen(
      arrived,
      Effect.map(Queue.clear(events), (all) => [...all]),
    ),
  }
})

// oxlint-disable-next-line ren/no-comments -- Does what a brain does with each event, until the folder wants nothing more.
export const work = Effect.fnUntraced(function* (it: Pick<Setup, "folder" | "storage">) {
  const listener = yield* listen(it.folder)
  const done: Array<DriveApi.Event> = []
  const step = Effect.gen(function* () {
    const events = yield* listener.seen
    done.push(...events)
    yield* Effect.forEach(
      events,
      (event) => {
        if (event.type === "wantsList") return open(it)
        if (event.type === "wantsDownload") return Effect.exit(it.folder.transfer(downloadOf(it, event)))
        if (event.type !== "wantsUpload") return Effect.void
        return Effect.exit(it.folder.transfer(uploadOf(it, event)))
      },
      { concurrency: "unbounded", discard: true },
    )
    return events.some((event) => event.type.startsWith("wants"))
  })
  yield* step.pipe(Effect.repeat({ while: (hasMore) => hasMore }))
  yield* listener.stop
  return done
})

export const write = (root: string, path: string, text: string) =>
  Effect.promise(async () => {
    await mkdir(dirname(join(root, path)), { recursive: true })
    await writeFile(join(root, path), text)
  })

export const read = (root: string, path: string) =>
  Effect.promise(() => readFile(join(root, path), "utf8").catch(() => undefined))

export const names = (root: string) =>
  Effect.promise(async () => (await DriveDisk.walk(root)).files.map((file) => file.onDisk).toSorted())

export const wantsOf = (events: ReadonlyArray<DriveApi.Event>) =>
  events.flatMap((event) =>
    event.type === "wantsDownload" || event.type === "wantsUpload" ? [`${event.type} ${event.path}`] : [],
  )

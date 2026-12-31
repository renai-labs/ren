import { describe, expect } from "bun:test"
import { Database } from "@ren/db/database"
import { Space } from "@ren/schema/space"
import { eq } from "drizzle-orm"
import { Effect, Schema } from "effect"
import { Drive } from "@ren/schema/drive"
import { DeviceDrive } from "../src/device/drive.js"
import { Drives } from "../src/drives.js"
import { DeviceChat } from "./lib/device-chat.js"
import { TestDrives } from "./lib/drives.js"

const it = DeviceChat.it

const schema = Database.Schema

const chatOnDevice = () => DeviceChat.make("Ada’s MacBook")

const sha256 = (text: string) => new Bun.CryptoHasher("sha256").update(text).digest("hex")

const put = (link: DeviceDrive.FileLink, body: string) =>
  Effect.promise(async () => {
    const response = await fetch(link.url, { method: "PUT", headers: { ...link.headers }, body })
    return { status: response.status, tag: (response.headers.get("etag") ?? "").replaceAll('"', "") }
  })

const upload = (path: string, text: string, basedOn: string | null = null) =>
  ({ kind: "space", path, sizeBytes: Buffer.byteLength(text), sha256: sha256(text), basedOn }) as const

const reasonOf = <A, R>(effect: Effect.Effect<A, DeviceDrive.Refused | Drives.Unavailable, R>) =>
  Effect.map(Effect.flip(effect), (error) => ("reason" in error ? error.reason : error._tag))

describe("DeviceDrive", () => {
  it.live("a file of a device goes to the drive with one link and comes back with another", () =>
    Effect.gen(function* () {
      const drive = yield* DeviceDrive.Service
      const drives = yield* Drives.Service
      const chat = yield* chatOnDevice()
      const given = yield* drive.upload(chat.caller, chat.sessionId, upload("reports/q3.txt", "third"))
      if (given.type !== "link") return yield* Effect.die(new Error("No link"))
      const saved = yield* put(given.link, "third")
      expect(saved.status).toBe(200)
      expect(new TextDecoder().decode(yield* drives.read(chat.owner, "reports/q3.txt"))).toBe("third")
      expect(yield* drive.list(chat.caller, chat.sessionId, { kind: "space" })).toEqual({
        files: [{ path: "reports/q3.txt", sizeBytes: 5, tag: saved.tag }],
        next: null,
      })
      const back = yield* drive.download(chat.caller, chat.sessionId, {
        kind: "space",
        path: "reports/q3.txt",
      })
      expect(yield* Effect.promise(() => fetch(back.url).then((response) => response.text()))).toBe("third")
      yield* drive.remove(chat.caller, chat.sessionId, { kind: "space", path: "reports/q3.txt", basedOn: saved.tag })
      expect(
        yield* reasonOf(drive.download(chat.caller, chat.sessionId, { kind: "space", path: "reports/q3.txt" })),
      ).toBe("notFound")
    }),
  )

  it.live("a version that somebody else saved is never replaced: before the link, after it, and for a new name", () =>
    Effect.gen(function* () {
      const drive = yield* DeviceDrive.Service
      const drives = yield* Drives.Service
      const chat = yield* chatOnDevice()
      yield* drives.put(chat.owner, "plan.md", new TextEncoder().encode("first"), "text/markdown")
      const first = (yield* drive.list(chat.caller, chat.sessionId, { kind: "space" })).files.at(0)?.tag ?? ""

      const based = yield* drive.upload(chat.caller, chat.sessionId, upload("plan.md", "mine", first))
      if (based.type !== "link") return yield* Effect.die(new Error("No link"))
      expect(based.link.saveAs).toBeUndefined()
      yield* drives.put(chat.owner, "plan.md", new TextEncoder().encode("theirs"), "text/markdown")
      expect((yield* put(based.link, "mine")).status).toBe(412)

      const beside = yield* drive.upload(chat.caller, chat.sessionId, upload("plan.md", "mine", first))
      if (beside.type !== "link") return yield* Effect.die(new Error("No link"))
      expect(beside.link.saveAs).toBe("plan (from Ada’s MacBook).md")
      yield* drives.put(chat.owner, "plan (from Ada’s MacBook).md", new TextEncoder().encode("taken"), "text/markdown")
      expect((yield* put(beside.link, "mine")).status).toBe(412)

      const next = yield* drive.upload(chat.caller, chat.sessionId, upload("plan.md", "mine", first))
      if (next.type !== "link") return yield* Effect.die(new Error("No link"))
      expect(next.link.saveAs).toBe("plan (from Ada’s MacBook 2).md")
      expect((yield* put(next.link, "mine")).status).toBe(200)
      expect(new TextDecoder().decode(yield* drives.read(chat.owner, "plan.md"))).toBe("theirs")
      expect(yield* drive.upload(chat.caller, chat.sessionId, upload("plan.md", "mine", first))).toMatchObject({
        type: "saved",
        saveAs: "plan (from Ada’s MacBook 2).md",
      })
    }),
  )

  it.live("an upload that arrived without its answer is saved already", () =>
    Effect.gen(function* () {
      const drive = yield* DeviceDrive.Service
      const chat = yield* chatOnDevice()
      const given = yield* drive.upload(chat.caller, chat.sessionId, upload("a.txt", "a"))
      if (given.type !== "link") return yield* Effect.die(new Error("No link"))
      const saved = yield* put(given.link, "a")
      expect(yield* drive.upload(chat.caller, chat.sessionId, upload("a.txt", "a"))).toEqual({
        type: "saved",
        tag: saved.tag,
      })
    }),
  )

  it.live("a link takes only the file that it was made for", () =>
    Effect.gen(function* () {
      const drive = yield* DeviceDrive.Service
      const chat = yield* chatOnDevice()
      const given = yield* drive.upload(chat.caller, chat.sessionId, upload("a.txt", "four"))
      if (given.type !== "link") return yield* Effect.die(new Error("No link"))
      expect((yield* put(given.link, "longer than that")).status).toBe(403)
      expect((yield* put({ ...given.link, headers: { "x-amz-meta-sha256": sha256("four") } }, "four")).status).toBe(403)
      const other = { ...given.link, url: given.link.url.replace("a.txt", "b.txt") }
      expect((yield* put(other, "four")).status).toBe(403)
      expect((yield* drive.list(chat.caller, chat.sessionId, { kind: "space" })).files).toEqual([])
      const large = upload("big.bin", "x".repeat(TestDrives.maxFileBytes + 1))
      expect(yield* reasonOf(drive.upload(chat.caller, chat.sessionId, large))).toBe("tooLarge")
    }),
  )

  it.live("no link and no list after the right to them ended", () =>
    Effect.gen(function* () {
      const drive = yield* DeviceDrive.Service
      const database = yield* Database.Service
      const endings: ReadonlyArray<
        (chat: Effect.Success<ReturnType<typeof chatOnDevice>>) => Effect.Effect<unknown, unknown>
      > = [
        (chat) => database.db.delete(schema.device_space).where(eq(schema.device_space.device_id, chat.deviceId)),
        (chat) =>
          database.db
            .update(schema.device)
            .set({ removed_at: new Date(0) })
            .where(eq(schema.device.id, chat.deviceId)),
        (chat) =>
          database.db
            .update(schema.space_member)
            .set({ archived_at: new Date(0) })
            .where(eq(schema.space_member.space_id, chat.owner.spaceId)),
        (chat) =>
          database.db
            .update(schema.space)
            .set({ archived_at: new Date(0) })
            .where(eq(schema.space.id, chat.owner.spaceId)),
      ]
      yield* Effect.forEach(endings, (end) =>
        Effect.gen(function* () {
          const chat = yield* chatOnDevice()
          const file = { kind: "space", path: "a.txt" } as const
          yield* drive.list(chat.caller, chat.sessionId, file)
          yield* end(chat)
          expect(yield* reasonOf(drive.list(chat.caller, chat.sessionId, file))).toBe("notAllowed")
          expect(yield* reasonOf(drive.download(chat.caller, chat.sessionId, file))).toBe("notAllowed")
          expect(yield* reasonOf(drive.upload(chat.caller, chat.sessionId, upload("a.txt", "a")))).toBe("notAllowed")
          expect(yield* reasonOf(drive.remove(chat.caller, chat.sessionId, { ...file, basedOn: null }))).toBe(
            "notAllowed",
          )
        }),
      )
    }),
  )

  it.live("a brain gets links only for its own chats and its own space, and only reads the organization's drive", () =>
    Effect.gen(function* () {
      const drive = yield* DeviceDrive.Service
      const drives = yield* Drives.Service
      const chat = yield* chatOnDevice()
      const other = yield* chatOnDevice()
      yield* drives.put(other.owner, "secret.txt", new TextEncoder().encode("secret"), "text/plain")
      const file = { kind: "space", path: "secret.txt" } as const
      expect(yield* reasonOf(drive.download(chat.caller, other.sessionId, file))).toBe("notAllowed")
      expect(
        yield* reasonOf(drive.download({ ...chat.caller, spaceId: Space.ID.create() }, chat.sessionId, file)),
      ).toBe("notAllowed")
      expect(yield* reasonOf(drive.download(chat.caller, chat.sessionId, file))).toBe("notFound")
      const shared = { ...upload("policy.md", "changed"), kind: "org" } as const
      expect(yield* reasonOf(drive.upload(chat.caller, chat.sessionId, shared))).toBe("notAllowed")
      expect(
        yield* reasonOf(drive.remove(chat.caller, chat.sessionId, { kind: "org", path: "policy.md", basedOn: null })),
      ).toBe("notAllowed")
      expect((yield* drive.list(chat.caller, chat.sessionId, { kind: "org" })).files).toEqual([])
    }),
  )

  it.live("a brain learns which of its chats run on a device, until the space cannot use it any more", () =>
    Effect.gen(function* () {
      const drive = yield* DeviceDrive.Service
      const database = yield* Database.Service
      const chat = yield* chatOnDevice()
      const other = yield* chatOnDevice()
      const ids = [chat.sessionId, other.sessionId]
      yield* database.db.delete(schema.device_space).where(eq(schema.device_space.device_id, other.deviceId))
      const found = yield* drive.drivesOf(ids)
      expect([...found.keys()]).toEqual([chat.sessionId])
      expect(found.get(chat.sessionId)).toMatchObject({
        spaceId: chat.owner.spaceId,
        drives: [
          { kind: "space", access: "write" },
          { kind: "org", access: "read" },
        ],
      })
    }),
  )

  it.live("a delete takes only the version that the device knows, not a newer one of somebody else", () =>
    Effect.gen(function* () {
      const drive = yield* DeviceDrive.Service
      const chat = yield* chatOnDevice()
      const save = Effect.fnUntraced(function* (text: string, basedOn: string | null) {
        const given = yield* drive.upload(chat.caller, chat.sessionId, upload("a.txt", text, basedOn))
        if (given.type !== "link") return yield* Effect.die(new Error("No link"))
        return (yield* put(given.link, text)).tag
      })
      const first = yield* save("one", null)
      const second = yield* save("two", first)
      const remove = (basedOn: string | null) =>
        drive.remove(chat.caller, chat.sessionId, { kind: "space", path: "a.txt", basedOn })
      expect(yield* reasonOf(remove(first))).toBe("changed")
      expect((yield* drive.list(chat.caller, chat.sessionId, { kind: "space" })).files).toHaveLength(1)
      expect(yield* reasonOf(remove(null))).toBe("changed")
      expect((yield* drive.list(chat.caller, chat.sessionId, { kind: "space" })).files).toHaveLength(1)
      yield* remove(second)
      expect((yield* drive.list(chat.caller, chat.sessionId, { kind: "space" })).files).toEqual([])
    }),
  )

  it.live("the name of a second version is always a name that the drive takes", () =>
    Effect.sync(() => {
      const isPath = Schema.is(Drive.Path)
      for (const device of ["a/../../b", "x".repeat(300), "😀".repeat(100), "‮", "${filename}"])
        for (const path of ["a.txt", "folder/.env", "folder/no-end", `folder/${"n".repeat(251)}.txt`]) {
          const name = DeviceDrive.conflictName(path, device, 12)
          expect(isPath(name)).toBe(true)
          expect(name.split("/")).toHaveLength(path.split("/").length)
          expect(name).not.toBe(path)
        }
    }),
  )
})

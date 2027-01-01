import { describe, expect } from "bun:test"
import { Testing } from "@ren/db/testing"
import { testEffect } from "@ren/executor/testing"
import { SessionMessage } from "@ren/schema/session/message"
import { Effect, Ref } from "effect"
import { SqlClient } from "effect/sql"
import { appendFile, mkdir, readdir, readFile, rename, writeFile } from "node:fs/promises"
import { dirname, join } from "node:path"
import { MovingChat } from "./lib/moving-chat.js"

const it = testEffect(Testing.layer)

const limit = 40_000

const read = (path: string) => Effect.promise(() => readFile(path, "utf8").catch(() => "missing"))

const write = (path: string, text: string) =>
  Effect.promise(async () => {
    await mkdir(dirname(path), { recursive: true })
    await appendFile(path, text)
  })

const started = Effect.fnUntraced(function* (options: Parameters<typeof MovingChat.makeWith>[0]) {
  const chat = yield* MovingChat.makeWith(options)
  yield* write(join(chat.folder, "work.txt"), "unpushed\n")
  return { chat, turn: yield* chat.turn }
})

// oxlint-disable-next-line ren/no-comments -- A chat that stopped for a move that failed goes on once, on the machine that it had, with its files.
const worksOn = Effect.fnUntraced(function* (
  found: Effect.Success<ReturnType<typeof started>>,
  options: { readonly wasStopped: boolean },
) {
  if (options.wasStopped) yield* found.turn.next
  expect(yield* found.turn.count).toBe(options.wasStopped ? 2 : 1)
  expect(yield* read(join(found.chat.folder, "work.txt"))).toBe("unpushed\n")
})

describe("a chat that moves from or to a person's own computer", () => {
  it.live(
    "leaves the laptop with its unpushed work, goes on there, and its old folder stays on the laptop",
    () =>
      Effect.gen(function* () {
        const { chat, turn } = yield* started({ isOnLaptop: true })
        expect(chat.folder).toBe(chat.folderOn("laptop"))
        yield* chat.move("second")
        yield* turn.goOn
        expect(yield* chat.settled).toBeUndefined()
        expect(yield* chat.current).toMatchObject({ template: chat.templates.second, folder: chat.folderOn("second") })
        expect(yield* read(join(chat.folderOn("second"), "work.txt"))).toBe("unpushed\n")
        expect(yield* read(join(chat.folderOn("laptop"), "work.txt"))).toBe("unpushed\n")
        expect(yield* turn.next).toContain("This chat now runs on")
      }),
    limit,
  )

  it.live(
    "goes to the laptop with its work, and no key of Ren goes along",
    () =>
      Effect.gen(function* () {
        const { chat, turn } = yield* started({})
        yield* chat.move("laptop")
        yield* turn.goOn
        expect(yield* chat.settled).toBeUndefined()
        expect(yield* chat.current).toMatchObject({ placement: "device", template: null })
        expect(yield* chat.access).toMatchObject({ directory: chat.folderOn("laptop"), canGetKeys: false })
        expect(yield* read(join(chat.folderOn("laptop"), "work.txt"))).toBe("unpushed\n")
        const prepared = chat.sent.filter((each) => each.call === "prepare").map((each) => each.body)
        expect(prepared.length).toBeGreaterThan(0)
        expect(prepared.join()).not.toMatch(/a-plain-value|a-delivered-value|ren:STRIPE_KEY/u)
        const next = yield* turn.next
        expect(next).toContain("These keys do not work there")
        expect(next).toContain("STRIPE_KEY")
        expect(next).toContain("DELIVERED")
        expect(next).not.toContain("a-delivered-value")
      }),
    limit,
  )

  it.live(
    "cases 12 and 13: a chat that comes back to the laptop is told where its old folder is, also a second time",
    () =>
      Effect.gen(function* () {
        const { chat, turn } = yield* started({ isOnLaptop: true })
        const folder = chat.folderOn("laptop")
        const there = Effect.fnUntraced(function* (to: "second" | "laptop") {
          yield* chat.move(to)
          expect(yield* chat.settled).toBeUndefined()
        })
        yield* turn.goOn
        yield* there("second")
        yield* turn.next
        yield* chat.ended
        yield* chat.laptop.sleeps
        yield* chat.laptop.wakes
        expect(yield* chat.current).toMatchObject({ template: chat.templates.second })
        yield* write(join(folder, "only-here.txt"), "kept\n")
        yield* there("laptop")
        const before = yield* Effect.promise(async () =>
          (await readdir(dirname(folder))).filter((name) => name.includes(".before-")),
        )
        expect(before).toHaveLength(1)
        const renamed = join(dirname(folder), before[0] ?? "")
        expect(yield* read(join(renamed, "only-here.txt"))).toBe("kept\n")
        expect(yield* read(join(folder, "only-here.txt"))).toBe("missing")
        expect(yield* chat.left).toContainEqual(expect.objectContaining({ device: chat.laptop.id, folder: renamed }))
        const messages = yield* Effect.flatMap(chat.brain, (brain) =>
          brain.chat.session["session.inbox.list"]({ params: { sessionID: brain.id } }),
        )
        expect(JSON.stringify(messages)).toContain(renamed)
        yield* there("second")
        yield* there("laptop")
        const folders = (yield* chat.left).filter((each) => each.device).map((each) => each.folder)
        expect(new Set(folders).size).toBe(2)
        expect(folders).not.toContain(folder)
        expect(yield* read(join(folder, "work.txt"))).toBe("unpushed\n")
      }),
    limit,
  )

  for (const each of [
    { call: "prepare", nth: 1, step: "prepare", wasStopped: false },
    { call: "unpack", nth: 1, step: "unpack", wasStopped: true },
  ] as const)
    it.live(
      `case 14: the laptop falls asleep at ${each.step} of a move to it: the move ends, and the chat works on where it was`,
      () =>
        Effect.gen(function* () {
          const found = yield* started({})
          const { chat, turn } = found
          chat.laptop.sleepsAt(each.call, each.nth)
          yield* chat.move("laptop")
          yield* turn.goOn
          expect(yield* chat.settled).toMatchObject({ step: each.step, failure: "Ada’s MacBook went offline." })
          expect(yield* chat.current).toMatchObject({ template: chat.templates.first })
          yield* worksOn(found, each)
        }),
      limit,
    )

  for (const each of [
    { call: "inspect", nth: 1, step: "check", wasStopped: false },
    { call: "pack", nth: 1, step: "pack", wasStopped: true },
  ] as const)
    it.live(
      `case 15 without a copy: the laptop falls asleep at ${each.step} of a move away from it: the move ends, and nothing is lost`,
      () =>
        Effect.gen(function* () {
          const found = yield* started({ isOnLaptop: true })
          const { chat, turn } = found
          chat.laptop.sleepsAt(each.call, each.nth)
          yield* chat.move("second")
          yield* turn.goOn
          expect(yield* chat.settled).toMatchObject({ step: each.step, failure: "Ada’s MacBook went offline." })
          expect(yield* chat.current).toMatchObject({ placement: "device" })
          yield* worksOn(found, each)
        }),
      limit,
    )

  for (const each of [
    { to: "second", call: "inspect" },
    { to: "second", call: "pack" },
    { to: "laptop", call: "prepare" },
    { to: "laptop", call: "unpack" },
  ] as const)
    it.live(
      `the laptop loses its network for a moment at ${each.call}: the move goes on when it is back`,
      () =>
        Effect.gen(function* () {
          const { chat, turn } = yield* started({ isOnLaptop: each.to === "second" })
          chat.laptop.sleepsAt(each.call, 1, "1200 millis")
          yield* chat.move(each.to)
          yield* turn.goOn
          expect(yield* chat.settled).toBeUndefined()
          expect(yield* read(join(chat.folderOn(each.to), "work.txt"))).toBe("unpushed\n")
          expect(yield* turn.next).toContain("This chat now runs on")
          yield* chat.ended
          expect(yield* turn.count).toBe(2)
        }),
      limit,
    )

  it.live(
    "a person's folder that a failed move renamed is still named by the next one, and not Ren's own copy",
    () =>
      Effect.gen(function* () {
        const { chat, turn } = yield* started({ isOnLaptop: true })
        const folder = chat.folderOn("laptop")
        yield* turn.goOn
        yield* chat.move("second")
        expect(yield* chat.settled).toBeUndefined()
        yield* turn.next
        yield* chat.ended
        yield* write(join(folder, "only-here.txt"), "kept\n")
        // oxlint-disable-next-line ren/no-comments -- The first move unpacked twice: in its own step and right before its switch.
        const unpacking = chat.stopAt("unpack", 3)
        yield* chat.move("laptop")
        yield* unpacking.entered
        yield* unpacking.loseAnswer
        expect(yield* chat.settled).toMatchObject({ step: "unpack" })
        yield* chat.move("laptop")
        expect(yield* chat.settled).toBeUndefined()
        const left = (yield* chat.left).filter((each) => each.device).map((each) => each.folder ?? "")
        expect(left).toHaveLength(1)
        expect(yield* read(join(left[0] ?? "", "only-here.txt"))).toBe("kept\n")
        const messages = yield* Effect.flatMap(chat.brain, (brain) =>
          brain.chat.session["session.inbox.list"]({ params: { sessionID: brain.id } }),
        )
        expect(JSON.stringify(messages)).toContain(left[0] ?? "no folder")
      }),
    limit,
  )

  for (const isLost of ["one answer", "every answer"] as const)
    it.live(
      `a laptop that renames an older folder of the chat and loses ${isLost}: the person or the chat is told its name`,
      () =>
        Effect.gen(function* () {
          const { chat, turn } = yield* started({})
          const folder = chat.folderOn("laptop")
          yield* write(join(folder, "only-here.txt"), "kept\n")
          yield* turn.goOn
          const placing = chat.stopAt("unpack", 2)
          yield* chat.move("laptop")
          yield* placing.entered
          if (isLost === "every answer") yield* chat.laptop.sleeps
          yield* placing.loseAnswer
          const failed = yield* chat.settled
          const before = yield* Effect.promise(async () =>
            (await readdir(dirname(folder))).filter((name) => name.includes(".before-")),
          )
          expect(before).toHaveLength(1)
          const renamed = join(dirname(folder), before[0] ?? "")
          expect(yield* read(join(renamed, "only-here.txt"))).toBe("kept\n")
          if (isLost === "one answer") {
            expect(failed).toBeUndefined()
            expect(yield* turn.next).toContain(renamed)
            return
          }
          expect(failed).toMatchObject({
            step: "switch",
            failure: `Ada’s MacBook went offline. If this chat had a folder there before, its name can now start with ${folder}.before-.`,
          })
          expect(yield* chat.current).toMatchObject({ template: chat.templates.first })
        }),
      limit,
    )

  it.live(
    "a laptop that gets another folder for its chats right before the switch has the chat in that one",
    () =>
      Effect.gen(function* () {
        const { chat, turn } = yield* started({})
        yield* turn.goOn
        const placing = chat.stopAt("unpack", 2)
        yield* chat.move("laptop")
        yield* placing.entered
        yield* placing.passThen(chat.laptop.hasOtherRoot.pipe(Effect.orDie))
        expect(yield* chat.settled).toBeUndefined()
        const folder = join(chat.folderOn("laptop"), "../other", chat.session.sessionId)
        expect((yield* chat.access).directory).toBe(folder)
        expect(yield* read(join(folder, "work.txt"))).toBe("unpushed\n")
      }),
    limit,
  )

  it.live(
    "a chat whose folder on the laptop is gone does not move as if it had no work",
    () =>
      Effect.gen(function* () {
        const chat = yield* MovingChat.makeWith({ isOnLaptop: true })
        yield* write(join(chat.folder, "work.txt"), "unpushed\n")
        yield* Effect.promise(() => rename(chat.folder, `${chat.folder}-mine`))
        const seen = yield* chat.preview.pipe(Effect.flip)
        expect(seen).toMatchObject({ message: expect.stringContaining(chat.folder) })
        yield* chat.move("second")
        expect(yield* chat.settled).toMatchObject({ step: "check", failure: expect.stringContaining(chat.folder) })
        expect(yield* chat.current).toMatchObject({ placement: "device" })
        yield* chat.move("second", "leave")
        expect(yield* chat.settled).toBeUndefined()
      }),
    limit,
  )

  it.live(
    "a chat that never used the laptop leaves it, though it has no folder there",
    () =>
      Effect.gen(function* () {
        const chat = yield* MovingChat.makeWith({ isOnLaptop: true, isUnused: true })
        yield* chat.move("second")
        expect(yield* chat.settled).toBeUndefined()
        expect(yield* chat.current).toMatchObject({ template: chat.templates.second })
      }),
    limit,
  )

  it.live(
    "a worktree of a repository with an SSH address goes to a cloud device by https, and the laptop is asked for its own address again",
    () =>
      Effect.gen(function* () {
        const { chat, turn } = yield* started({ isOnLaptop: true })
        const address = "git@git.test:app.git"
        yield* Effect.promise(() => chat.makeWorktree(address))
        yield* turn.goOn
        yield* chat.move("second")
        expect(yield* chat.settled).toBeUndefined()
        const there = join(chat.folderOn("second"), "app")
        expect(yield* read(join(there, "new.txt"))).toBe("unpushed\n")
        expect(yield* Effect.promise(() => chat.git(there, "config", "remote.origin.url"))).toBe(
          "https://git.test/app.git\n",
        )
        chat.sent.length = 0
        yield* chat.move("laptop")
        // oxlint-disable-next-line ren/no-comments -- Nobody here has the owner's key, so this download fails. What Ren asks for is what counts.
        expect(yield* chat.settled).toMatchObject({ step: "prepare" })
        const asked = chat.sent.filter((each) => each.call === "prepare").map((each) => each.body)
        expect(asked.join()).toContain(`"url":"${address}"`)
      }),
    limit,
  )

  it.live(
    "case 15 with a copy: a chat leaves a sleeping laptop with its last copy, and the agent is told how old it is",
    () =>
      Effect.gen(function* () {
        const { chat, turn } = yield* started({ isOnLaptop: true })
        yield* Effect.flatten(chat.copyArrives)
        yield* write(join(chat.folder, "later.txt"), "after the copy\n")
        yield* chat.laptop.sleeps
        const seen = yield* chat.preview
        expect(seen).toMatchObject({ allowed: ["checkpoint", "leave"] })
        expect(seen.checkpointAt).not.toBeNull()
        yield* chat.move("second", "best")
        yield* turn.goOn
        expect(yield* chat.settled).toBeUndefined()
        expect(yield* chat.current).toMatchObject({ template: chat.templates.second })
        expect(yield* read(join(chat.folderOn("second"), "work.txt"))).toBe("unpushed\n")
        expect(yield* read(join(chat.folderOn("second"), "later.txt"))).toBe("missing")
        expect([chat.seen.has("inspect"), chat.seen.has("pack")]).toEqual([false, false])
        expect(yield* turn.next).toContain("what changed on Ada’s MacBook after")
      }),
    limit,
  )

  it.live(
    "case 15 with a copy: a laptop that falls asleep in the middle and stays away gives its last copy",
    () =>
      Effect.gen(function* () {
        const { chat, turn } = yield* started({ isOnLaptop: true })
        yield* Effect.flatten(chat.copyArrives)
        chat.laptop.sleepsAt("pack", 1)
        yield* chat.move("second")
        yield* turn.goOn
        expect(yield* chat.settled).toBeUndefined()
        expect(yield* read(join(chat.folderOn("second"), "work.txt"))).toBe("unpushed\n")
        yield* turn.next
        yield* chat.ended
        expect(yield* turn.count).toBe(2)
      }),
    limit,
  )

  const newerWork = "written after the copy\n"

  for (const isLastTry of [false, true])
    it.live(
      `a copy that arrives right before the switch ${isLastTry ? "ends a move that started again too often" : "moves, and not the older one"}`,
      () =>
        Effect.gen(function* () {
          const { chat, turn } = yield* started({ isOnLaptop: true })
          yield* Effect.flatten(chat.copyArrives)
          yield* write(join(chat.folder, "later.txt"), newerWork)
          const arrives = yield* chat.copyArrives
          yield* chat.laptop.sleeps
          const placing = chat.stopAt("unpack", 2)
          yield* chat.move("second", "best")
          yield* turn.goOn
          yield* placing.entered
          if (isLastTry) yield* (yield* SqlClient.SqlClient)`update session_move set restarts = 2`
          yield* placing.passThen(arrives.pipe(Effect.orDie))
          const failed = yield* chat.settled
          if (!isLastTry) {
            expect(failed).toBeUndefined()
            expect(yield* read(join(chat.folderOn("second"), "later.txt"))).toBe(newerWork)
            return
          }
          expect(failed).toMatchObject({ failure: expect.stringContaining("changed again and again") })
          expect(yield* chat.current).toMatchObject({ placement: "device" })
        }),
      limit,
    )

  // oxlint-disable-next-line ren/no-comments -- The laptop is back before the chat was stopped, so its newer file moves too, and the note names nothing that stayed.
  const movesNewerWork = Effect.fnUntraced(function* (found: Effect.Success<ReturnType<typeof started>>) {
    yield* found.turn.goOn
    expect(yield* found.chat.settled).toBeUndefined()
    expect(yield* read(join(found.chat.folderOn("second"), "work.txt"))).toBe("unpushed\n")
    expect(yield* read(join(found.chat.folderOn("second"), "later.txt"))).toBe(newerWork)
    expect(yield* found.turn.next).not.toContain("what changed on")
  })

  it.live(
    "a laptop that wakes while the new machine is prepared gives its files, and not the older copy",
    () =>
      Effect.gen(function* () {
        const found = yield* started({ isOnLaptop: true })
        const chat = found.chat
        yield* Effect.flatten(chat.copyArrives)
        yield* chat.laptop.sleeps
        const stopped = chat.stopAt("prepare")
        yield* chat.move("second", "best")
        yield* stopped.entered
        yield* chat.laptop.wakes
        yield* write(join(chat.folder, "later.txt"), newerWork)
        yield* stopped.pass
        yield* movesNewerWork(found)
      }),
    limit,
  )

  it.live(
    "a laptop that is back after the move turned to the copy gives its files",
    () =>
      Effect.gen(function* () {
        const found = yield* started({ isOnLaptop: true })
        const chat = found.chat
        yield* Effect.flatten(chat.copyArrives)
        yield* write(join(chat.folder, "later.txt"), newerWork)
        chat.laptop.sleepsAt("pack", 1)
        const stopped = chat.stopAt("prepare", 2)
        yield* chat.move("second")
        yield* stopped.entered
        yield* chat.laptop.wakes
        yield* stopped.pass
        yield* movesNewerWork(found)
      }),
    limit,
  )

  it.live(
    "a laptop that is back right after its agent asked for the move gives its files",
    () =>
      Effect.gen(function* () {
        const found = yield* started({ isOnLaptop: true })
        const chat = found.chat
        yield* Effect.flatten(chat.copyArrives)
        yield* write(join(chat.folder, "later.txt"), newerWork)
        yield* chat.move("second", "checkpoint", {
          type: "agent",
          userId: chat.owner.createdBy,
          messageId: SessionMessage.ID.create(),
          reason: "offline",
        })
        yield* movesNewerWork(found)
      }),
    limit,
  )

  it.live(
    "a laptop that comes and goes ends the move, and the chat works on there",
    () =>
      Effect.gen(function* () {
        const { chat, turn } = yield* started({ isOnLaptop: true })
        yield* Effect.flatten(chat.copyArrives)
        for (const nth of [1, 2, 3]) chat.laptop.sleepsAt("pack", nth)
        for (const nth of [2, 3, 4])
          yield* chat.stopAt("prepare", nth).passThen(chat.laptop.wakes.pipe(Effect.orDie, Effect.asVoid))
        yield* chat.move("second")
        yield* turn.goOn
        expect(yield* chat.settled).toMatchObject({ failure: expect.stringContaining("goes offline again and again") })
        expect(yield* chat.current).toMatchObject({ placement: "device" })
        yield* turn.next
        yield* chat.ended
        expect(yield* turn.count).toBe(2)
      }),
    limit,
  )

  it.live(
    "a turn that the move stopped goes on, also when its brain sleeps before the move turns to the copy",
    () =>
      Effect.gen(function* () {
        const { chat, turn } = yield* started({ isOnLaptop: true })
        yield* Effect.flatten(chat.copyArrives)
        chat.laptop.sleepsAt("pack", 1)
        const stopped = chat.stopAt("prepare", 2)
        yield* chat.move("second")
        yield* turn.goOn
        yield* stopped.entered
        yield* Ref.set(chat.isAsleep, true)
        yield* stopped.pass
        expect(yield* chat.settled).toBeUndefined()
        expect(yield* turn.next).toContain("what changed on Ada’s MacBook after")
      }),
    limit,
  )

  it.live(
    "a sleeping laptop without a copy lets the chat go only without its files",
    () =>
      Effect.gen(function* () {
        const { chat } = yield* started({ isOnLaptop: true })
        yield* chat.laptop.sleeps
        expect(yield* chat.preview).toMatchObject({ allowed: ["leave"], checkpointAt: null })
        yield* chat.move("second", "checkpoint")
        expect(yield* chat.settled).toMatchObject({
          step: "check",
          failure: expect.stringContaining("no copy of the files"),
        })
      }),
    limit,
  )

  it.live(
    "case 16: the laptop falls asleep right after the switch to it: the move is done",
    () =>
      Effect.gen(function* () {
        const { chat, turn } = yield* started({})
        const released = chat.stopAt("release")
        yield* chat.move("laptop")
        yield* released.entered
        yield* chat.laptop.sleeps
        yield* released.pass
        yield* turn.goOn
        expect(yield* chat.settled).toBeUndefined()
        expect(yield* chat.current).toMatchObject({ placement: "device" })
        expect((yield* chat.access.pipe(Effect.flip))._tag).toBe("Hands.Offline")
      }),
    limit,
  )

  for (const lost of ["Ren", "the space"] as const)
    it.live(
      `a chat leaves a laptop that ${lost} no longer has: it can only go without its files, and the person sees that before`,
      () =>
        Effect.gen(function* () {
          const { chat, turn } = yield* started({ isOnLaptop: true })
          yield* turn.goOn
          yield* Effect.flatten(chat.copyArrives)
          const sql = yield* SqlClient.SqlClient
          if (lost === "Ren") yield* sql`update device set removed_at = now() where id = ${chat.laptop.id}`
          else yield* chat.laptop.isRefused
          expect(yield* chat.preview).toMatchObject({ allowed: ["leave"], checkpointAt: null })
          yield* chat.move("second", "leave")
          expect(yield* chat.settled).toBeUndefined()
          expect(yield* chat.current).toMatchObject({ template: chat.templates.second })
          expect(chat.seen.has("inspect")).toBe(false)
        }),
      limit,
    )

  it.live(
    "a chat leaves a sleeping laptop without its files, and Ren does not call the laptop for it",
    () =>
      Effect.gen(function* () {
        const { chat, turn } = yield* started({ isOnLaptop: true })
        yield* chat.laptop.sleeps
        yield* chat.move("second", "leave")
        yield* turn.goOn
        expect(yield* chat.settled).toBeUndefined()
        expect(yield* chat.current).toMatchObject({ template: chat.templates.second })
        expect(chat.seen.has("inspect")).toBe(false)
        expect(yield* turn.next).toContain("Files that are not on GitHub are still on")
      }),
    limit,
  )

  it.live(
    "a laptop whose owner takes it from the space during the move does not get the chat",
    () =>
      Effect.gen(function* () {
        const found = yield* started({})
        const { chat, turn } = found
        const switching = chat.stopAt("hold", 2)
        yield* chat.move("laptop")
        yield* switching.entered
        yield* chat.laptop.isRefused
        yield* switching.pass
        yield* turn.goOn
        expect(yield* chat.settled).toMatchObject({ step: "switch", failure: expect.stringContaining("no longer use") })
        expect(yield* chat.current).toMatchObject({ template: chat.templates.first })
        yield* worksOn(found, { wasStopped: true })
      }),
    limit,
  )

  it.live(
    "a new machine that goes away is not a reason to take the older copy of a laptop",
    () =>
      Effect.gen(function* () {
        const found = yield* started({ isOnLaptop: true })
        const { chat } = found
        yield* Effect.flatten(chat.copyArrives)
        yield* write(join(chat.folder, "later.txt"), "after the copy\n")
        chat.dropsAt("prepare", 1, chat.laptop.sleeps.pipe(Effect.orDie))
        for (const nth of [2, 3, 4, 5]) chat.dropsAt("prepare", nth)
        yield* chat.move("second")
        const failed = yield* chat.settled
        expect(failed?.step).toBe("prepare")
        expect(failed?.failure).toContain("went offline")
        expect(failed?.failure).not.toContain("MacBook")
        expect((yield* chat.progress).failedMove).toMatchObject({ canLeaveFiles: false })
        expect(yield* chat.current).toMatchObject({ placement: "device" })
        yield* worksOn(found, { wasStopped: false })
      }),
    limit,
  )

  it.live(
    "a copy that was on its way when the chat stopped is the one that moves",
    () =>
      Effect.gen(function* () {
        const { chat, turn } = yield* started({ isOnLaptop: true })
        yield* Effect.flatten(chat.copyArrives)
        yield* write(join(chat.folder, "later.txt"), "in the second copy\n")
        const arrives = yield* chat.copyArrives
        yield* chat.laptop.sleeps
        const stopped = chat.stopAt("unpack")
        yield* chat.move("second", "best")
        expect(yield* chat.row).toMatchObject({ files: "move", pack_key: expect.stringMatching(/^checkpoints\//u) })
        yield* turn.goOn
        yield* stopped.entered
        yield* arrives
        yield* stopped.pass
        expect(yield* chat.settled).toBeUndefined()
        expect(yield* read(join(chat.folderOn("second"), "later.txt"))).toBe("in the second copy\n")
      }),
    limit,
  )

  it.live(
    "a chat that goes on from the last copy hears which work the copy does not have",
    () =>
      Effect.gen(function* () {
        const { chat, turn } = yield* started({ isOnLaptop: true })
        yield* Effect.promise(async () => {
          await writeFile(join(chat.folder, ".gitattributes"), "*.nb filter=strip\n")
          await writeFile(join(chat.folder, "a.nb"), "one\n")
          await chat.git(chat.folder, "init", "--quiet")
          await chat.git(chat.folder, "config", "filter.strip.clean", "cat")
          await chat.git(chat.folder, "add", "--all")
          await chat.git(chat.folder, "commit", "--quiet", "--message", "first")
          await writeFile(join(chat.folder, "a.nb"), "edited\n")
        })
        yield* Effect.flatten(chat.copyArrives)
        yield* chat.laptop.sleeps
        yield* chat.move("second", "best")
        yield* turn.goOn
        expect(yield* chat.settled).toBeUndefined()
        expect(yield* turn.next).toContain("a.nb")
      }),
    limit,
  )

  it.live(
    "a laptop that is back with another folder for its chats has the files where the chat looks for them",
    () =>
      Effect.gen(function* () {
        const { chat, turn } = yield* started({})
        const preparing = chat.stopAt("prepare")
        yield* chat.move("laptop")
        yield* turn.goOn
        yield* preparing.entered
        yield* chat.laptop.hasOtherRoot
        yield* preparing.pass
        expect(yield* chat.settled).toBeUndefined()
        const folder = (yield* chat.access).directory
        expect((yield* chat.current)?.folder).toBe(folder)
        expect(yield* read(join(folder, "work.txt"))).toBe("unpushed\n")
      }),
    limit,
  )

  it.live(
    "a chat without its files does not arrive on a laptop that fell asleep",
    () =>
      Effect.gen(function* () {
        const { chat, turn } = yield* started({})
        const switching = chat.stopAt("hold", 2)
        yield* chat.move("laptop", "leave")
        yield* turn.goOn
        yield* switching.entered
        yield* chat.laptop.sleeps
        yield* switching.pass
        expect(yield* chat.settled).toMatchObject({ step: "switch", failure: "Ada’s MacBook went offline." })
        expect(yield* chat.current).toMatchObject({ template: chat.templates.first })
      }),
    limit,
  )

  it.live(
    "a chat that never had files goes to a laptop and away again",
    () =>
      Effect.gen(function* () {
        const chat = yield* MovingChat.makeWith({ isUnused: true })
        yield* chat.move("laptop")
        expect(yield* chat.settled).toBeUndefined()
        expect(yield* chat.current).toMatchObject({ placement: "device", folder: null })
        yield* chat.move("second")
        expect(yield* chat.settled).toBeUndefined()
        expect(yield* chat.current).toMatchObject({ template: chat.templates.second })
      }),
    limit,
  )
})

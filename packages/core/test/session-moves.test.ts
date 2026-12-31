import { ListObjectsV2Command, PutObjectCommand, type S3Client } from "@aws-sdk/client-s3"
import { describe, expect } from "bun:test"
import { Database } from "@ren/db/database"
import { Testing } from "@ren/db/testing"
import { SessionMessage } from "@ren/schema/session/message"
import { eq } from "drizzle-orm"
import { Duration, Effect, Fiber, Layer, Ref, Schedule, Struct } from "effect"
import { SqlClient } from "effect/sql"
import { TestClock } from "effect/testing"
import { appendFile, mkdir, readFile, rm, writeFile } from "node:fs/promises"
import { dirname, join } from "node:path"
import { Hands } from "../src/hands.js"
import { ObjectStorage } from "../src/object-storage.js"
import { SessionMoves } from "../src/session-moves.js"
import { Executor } from "@ren/executor/executor"
import { testEffect } from "@ren/executor/testing"
import { SessionFiles } from "@ren/schema/session-files"
import { MovingChat } from "./lib/moving-chat.js"
import { Seed } from "./lib/seed.js"

const it = testEffect(Testing.layer)

const limit = 30_000

const read = (path: string) => Effect.promise(() => readFile(path, "utf8").catch(() => "missing"))

const write = (path: string, text: string) =>
  Effect.promise(async () => {
    await mkdir(dirname(path), { recursive: true })
    await appendFile(path, text)
  })

const working = Effect.gen(function* () {
  const chat = yield* MovingChat.make
  yield* Effect.promise(async () => {
    await mkdir(chat.folder, { recursive: true })
    await appendFile(join(chat.folder, "work.txt"), "unpushed\n")
  })
  return { chat, turn: yield* chat.turn }
})

const agentOf = (chat: MovingChat.MovingChat) =>
  ({
    type: "agent",
    userId: chat.owner.createdBy,
    messageId: SessionMessage.ID.create(),
    reason: "asked",
  }) as const

const packsOf = (chat: MovingChat.MovingChat, moveId: string) =>
  chat
    .ren(
      ObjectStorage.Service.use((storage) =>
        Effect.promise(() =>
          storage.s3.send(new ListObjectsV2Command({ Bucket: storage.bucket, Prefix: `moves/${moveId}` })),
        ),
      ),
    )
    .pipe(Effect.map((listed) => listed.KeyCount))

const isOnSecond = Effect.fnUntraced(function* (chat: MovingChat.MovingChat) {
  expect(yield* chat.current).toEqual({
    placement: "remote",
    template: chat.templates.second,
    folder: chat.folderOn("second"),
  })
  expect(yield* read(join(chat.folderOn("second"), "work.txt"))).toBe("unpushed\n")
  expect((yield* chat.access).directory).toBe(chat.folderOn("second"))
})

// oxlint-disable-next-line ren/no-comments -- Each step by the call that it is in: the second hold is the step `switch`, and the release is `continue`.
const steps = [
  { step: "check", call: "inspect", nth: 1 },
  { step: "prepare", call: "prepare", nth: 1 },
  { step: "stop", call: "hold", nth: 1 },
  { step: "pack", call: "pack", nth: 1 },
  { step: "unpack", call: "unpack", nth: 1 },
  { step: "switch", call: "hold", nth: 2 },
  { step: "continue", call: "release", nth: 1 },
] as const

describe("a chat that moves", () => {
  for (const each of steps)
    it.live(
      `Ren dies at ${each.step}: the next Ren ends the move, and the turn goes on once on the new machine`,
      () =>
        Effect.gen(function* () {
          const { chat, turn } = yield* working
          const stopped = chat.stopAt(each.call, each.nth)
          const moveId = yield* chat.move("second")
          yield* stopped.entered
          yield* turn.goOn
          expect((yield* chat.row)?.step).toBe(each.step)
          yield* chat.crashRen
          yield* stopped.pass
          expect(yield* chat.settled).toBeUndefined()
          yield* isOnSecond(chat)
          expect(yield* turn.next).toContain("This chat now runs on")
          yield* chat.ended
          expect(yield* turn.count).toBe(2)
          expect(yield* packsOf(chat, moveId)).toBe(0)
        }),
      limit,
    )

  for (const each of steps.slice(0, 6))
    it.live(
      `${each.step} fails: the chat stays on its old machine with its files, and works on`,
      () =>
        Effect.gen(function* () {
          const { chat, turn } = yield* working
          const isStopped = each.step === "pack" || each.step === "unpack" || each.step === "switch"
          const stopped = chat.stopAt(each.call, each.nth)
          const moveId = yield* chat.move("second")
          yield* stopped.entered
          yield* turn.goOn
          yield* stopped.fail()
          const failed = yield* chat.settled
          expect(failed).toMatchObject({ step: each.step })
          expect(failed?.failure).toBeString()
          expect(yield* chat.current).toMatchObject({ template: chat.templates.first })
          expect((yield* chat.access).directory).toBe(chat.folder)
          expect(yield* read(join(chat.folder, "work.txt"))).toBe("unpushed\n")
          if (isStopped) yield* turn.next
          else expect(yield* chat.isActive).toBe(true)
          expect(yield* turn.count).toBe(isStopped ? 2 : 1)
          expect(yield* packsOf(chat, moveId)).toBe(0)
        }),
      limit,
    )

  it.live(
    "a move that is asked for while the brain of the space changes is refused, also when both come at once",
    () =>
      Effect.gen(function* () {
        const { chat, turn } = yield* working
        const database = yield* Database.Service
        const spaces = Database.Schema.space
        const locked = Promise.withResolvers<void>()
        const passed = Promise.withResolvers<void>()
        const changing = yield* database
          .transaction((transaction) =>
            transaction
              .update(spaces)
              .set({ brain_change_state: "running" })
              .where(eq(spaces.id, chat.owner.spaceId))
              .pipe(
                Effect.andThen(Effect.sync(() => locked.resolve())),
                Effect.andThen(Effect.promise(() => passed.promise)),
              ),
          )
          .pipe(Effect.forkScoped)
        yield* Effect.promise(() => locked.promise)
        const moving = yield* Effect.flip(chat.move("second")).pipe(Effect.forkScoped)
        const sql = yield* SqlClient.SqlClient
        yield* sql<{ waiting: number }>`
          select count(*)::int as waiting from pg_stat_activity
          where datname = current_database() and wait_event_type = 'Lock'`.pipe(
          Effect.repeat({ until: (rows) => (rows.at(0)?.waiting ?? 0) > 0, schedule: Schedule.spaced("20 millis") }),
        )
        passed.resolve()
        yield* Fiber.join(changing)
        expect(yield* Fiber.join(moving)).toMatchObject({ _tag: "SessionMoves.Refused", reason: "running" })
        expect(yield* chat.row).toBeUndefined()
        expect(yield* chat.current).toMatchObject({ template: chat.templates.first })
        yield* turn.goOn
      }),
    limit,
  )

  it.live(
    "a chat that stopped while the answer to Ren was lost works on where it was",
    () =>
      Effect.gen(function* () {
        const { chat, turn } = yield* working
        const stopped = chat.stopAt("hold")
        yield* chat.move("second")
        yield* stopped.entered
        yield* turn.goOn
        yield* stopped.loseAnswer
        expect(yield* chat.settled).toMatchObject({ step: "stop" })
        yield* turn.next
        yield* chat.ended
        expect(yield* chat.current).toMatchObject({ template: chat.templates.first })
      }),
    limit,
  )

  it.live(
    "a brain that gives the chat back only at the second try gets the note once",
    () =>
      Effect.gen(function* () {
        const { chat, turn } = yield* working
        const stopped = chat.stopAt("release")
        yield* chat.move("second")
        yield* stopped.entered
        yield* turn.goOn
        yield* stopped.fail(503)
        expect(yield* chat.settled).toBeUndefined()
        yield* isOnSecond(chat)
        yield* chat.ended
        expect(yield* turn.count).toBe(2)
      }),
    limit,
  )

  it.live(
    "a brain that dies while the files are copied does not work on the old machine, and goes on at the new one",
    () =>
      Effect.gen(function* () {
        const { chat, turn } = yield* working
        const stopped = chat.stopAt("unpack")
        yield* chat.move("second")
        yield* stopped.entered
        yield* turn.goOn
        yield* chat.crashBrain({ loses: false })
        expect((yield* Effect.flip(chat.access))._tag).toBe("Hands.Moving")
        yield* stopped.pass
        expect(yield* chat.settled).toBeUndefined()
        yield* isOnSecond(chat)
        yield* turn.next
        yield* chat.ended
        expect(yield* turn.count).toBe(2)
      }),
    limit,
  )

  it.live(
    "a chat that worked again while its files were copied is copied again, with the new work",
    () =>
      Effect.gen(function* () {
        const { chat, turn } = yield* working
        const stopped = chat.stopAt("unpack")
        const moveId = yield* chat.move("second")
        yield* stopped.entered
        yield* turn.goOn
        yield* chat.crashBrain({ loses: true })
        yield* Effect.promise(() => appendFile(join(chat.folder, "work.txt"), "newer\n"))
        yield* stopped.pass
        expect(yield* chat.settled).toBeUndefined()
        expect(yield* read(join(chat.folderOn("second"), "work.txt"))).toBe("unpushed\nnewer\n")
        expect(chat.seen.get("pack")).toBe(2)
        expect(yield* packsOf(chat, moveId)).toBe(0)
      }),
    limit,
  )

  it.live(
    "a second choice before the switch wins, and the first machine gets its place back",
    () =>
      Effect.gen(function* () {
        const { chat, turn } = yield* working
        const stopped = chat.stopAt("pack")
        yield* chat.move("second")
        yield* stopped.entered
        yield* turn.goOn
        yield* chat.move("third")
        yield* stopped.pass
        expect(yield* chat.settled).toBeUndefined()
        expect(yield* chat.current).toMatchObject({ template: chat.templates.third, folder: chat.folderOn("third") })
        expect(yield* read(join(chat.folderOn("third"), "work.txt"))).toBe("unpushed\n")
        yield* turn.next
        yield* chat.ended
      }),
    limit,
  )

  it.live(
    "a chat that its agent moves goes on at the new machine, also when the agent ended its turn before the chat was held",
    () =>
      Effect.gen(function* () {
        const { chat, turn } = yield* working
        yield* turn.ends
        yield* chat.move("second", "move", agentOf(chat))
        expect(yield* chat.settled).toBeUndefined()
        expect(yield* turn.next).toContain("This chat now runs on")
        yield* chat.ended
        expect(yield* turn.count).toBe(2)
        yield* isOnSecond(chat)
      }),
    limit,
  )

  it.live(
    "a chat that its agent moved does not go on when the person wrote again in between",
    () =>
      Effect.gen(function* () {
        const { chat, turn } = yield* working
        yield* turn.ends
        const agent = agentOf(chat)
        yield* chat.saves([agent.messageId, SessionMessage.ID.create()])
        yield* chat.move("second", "move", agent)
        expect(yield* chat.settled).toBeUndefined()
        yield* isOnSecond(chat)
        yield* chat.ended
        expect(yield* turn.count).toBe(1)
      }),
    limit,
  )

  it.live(
    "a chat that a person stopped moves for its agent, but does not go on",
    () =>
      Effect.gen(function* () {
        const { chat, turn } = yield* working
        yield* chat.stops
        yield* chat.move("second", "move", agentOf(chat))
        expect(yield* chat.settled).toBeUndefined()
        yield* isOnSecond(chat)
        yield* chat.ended
        expect(yield* turn.count).toBe(1)
      }),
    limit,
  )

  it.live(
    "an agent that asks for a second move while one goes on is refused, and the first one ends as it began",
    () =>
      Effect.gen(function* () {
        const { chat, turn } = yield* working
        const stopped = chat.stopAt("prepare")
        const moveId = yield* chat.move("second")
        yield* stopped.entered
        const agent = agentOf(chat)
        expect(yield* Effect.flip(chat.move("third", "move", agent))).toMatchObject({ reason: "running" })
        expect((yield* chat.row)?.id).toBe(moveId)
        yield* turn.goOn
        yield* stopped.pass
        expect(yield* chat.settled).toBeUndefined()
        yield* isOnSecond(chat)
      }),
    limit,
  )

  it.live(
    "an agent that asks again after a lost answer gets the same move, and another message does not",
    () =>
      Effect.gen(function* () {
        const { chat, turn } = yield* working
        const agent = agentOf(chat)
        const stopped = chat.stopAt("prepare")
        const moveId = yield* chat.move("second", "move", agent)
        yield* stopped.entered
        expect(yield* chat.move("second", "move", agent)).toBe(moveId)
        expect(yield* Effect.flip(chat.move("second", "move", agentOf(chat)))).toMatchObject({ reason: "running" })
        yield* turn.goOn
        yield* stopped.pass
        expect(yield* chat.settled).toBeUndefined()
      }),
    limit,
  )

  const cancel = (chat: MovingChat.MovingChat, moveId: SessionFiles.MoveID) =>
    chat.ren(SessionMoves.Service.use((moves) => moves.cancel(chat.session.sessionId, moveId)))

  it.live(
    "from the switch on nobody can end the move, and before it the progress says that they can",
    () =>
      Effect.gen(function* () {
        const { chat, turn } = yield* working
        const unpacking = chat.stopAt("unpack")
        const switching = chat.stopAt("hold", 2)
        const moveId = yield* chat.move("second")
        yield* turn.goOn
        yield* unpacking.entered
        expect((yield* chat.progress).move).toMatchObject({ id: moveId, canCancel: true })
        yield* unpacking.pass
        yield* switching.entered
        expect((yield* chat.progress).move).toMatchObject({ id: moveId, canCancel: false })
        expect(yield* Effect.flip(cancel(chat, moveId))).toMatchObject({ reason: "ended" })
        expect(yield* Effect.flip(chat.move("third"))).toMatchObject({ reason: "running" })
        expect(yield* chat.move("second")).toBe(moveId)
        yield* switching.pass
        expect(yield* chat.settled).toBeUndefined()
        yield* isOnSecond(chat)
      }),
    limit,
  )

  it.live(
    "a move that a person ends after its files arrived changes nothing on either machine, and the chat works on",
    () =>
      Effect.gen(function* () {
        const { chat, turn } = yield* working
        yield* write(join(chat.folderOn("second"), "own.txt"), "of the person\n")
        const stopped = chat.stopAt("unpack")
        const moveId = yield* chat.move("second")
        yield* stopped.entered
        yield* turn.goOn
        yield* cancel(chat, moveId)
        yield* stopped.pass
        yield* turn.next
        expect(yield* read(join(chat.folderOn("second"), "own.txt"))).toBe("of the person\n")
        expect(yield* read(join(chat.folderOn("second"), "work.txt"))).toBe("missing")
        yield* chat.ended
        expect(yield* chat.current).toMatchObject({ template: chat.templates.first })
        expect((yield* chat.access).directory).toBe(chat.folder)
        yield* packsOf(chat, moveId).pipe(
          Effect.repeat({ until: (count) => count === 0, schedule: Schedule.spaced("50 millis") }),
          Effect.timeout("10 seconds"),
        )
      }),
    limit,
  )

  const withS3 = (chat: MovingChat.MovingChat, use: (s3: S3Client) => void) =>
    chat.ren(ObjectStorage.Service.use((storage) => Effect.sync(() => use(storage.s3))))

  it.live(
    "a storage that deletes nothing holds up no move, and the clean-up deletes what stayed, on each page of the list",
    () =>
      Effect.gen(function* () {
        const { chat, turn } = yield* working
        yield* withS3(chat, (s3) =>
          s3.middlewareStack.add(
            (next, context) => (call) =>
              context.commandName === "DeleteObjectCommand"
                ? Promise.reject(new Error("The storage refuses to delete"))
                : next(call),
            { step: "initialize", name: "refuses" },
          ),
        )
        const first = yield* chat.move("second")
        yield* turn.goOn
        expect(yield* chat.settled).toBeUndefined()
        yield* turn.next
        yield* chat.ended
        const second = yield* chat.move("third")
        expect(yield* chat.settled).toBeUndefined()
        expect(yield* chat.current).toMatchObject({ template: chat.templates.third })
        const left = Effect.all([packsOf(chat, first), packsOf(chat, second)])
        expect(yield* left).toEqual([1, 1])
        yield* withS3(chat, (s3) => {
          s3.middlewareStack.remove("refuses")
          s3.middlewareStack.add(
            (next, context) => (call) =>
              next(
                context.commandName === "ListObjectsV2Command"
                  ? { ...call, input: { ...call.input, MaxKeys: 1 } }
                  : call,
              ),
            { step: "initialize", name: "smallPages" },
          )
        })
        yield* chat.ren(SessionMoves.Service.use((moves) => moves.removePacks(Duration.zero)))
        expect(yield* left).toEqual([0, 0])
      }),
    limit,
  )

  it.live(
    "an agent that ended its turn for a move that fails goes on once, and reads why",
    () =>
      Effect.gen(function* () {
        const { chat, turn } = yield* working
        const stopped = chat.stopAt("prepare")
        yield* chat.move("second", "move", agentOf(chat))
        yield* stopped.entered
        yield* turn.ends
        yield* stopped.fail()
        expect(yield* chat.settled).toMatchObject({ step: "prepare" })
        expect(yield* turn.next).toContain("This chat could not move to")
        yield* chat.ended
        expect(yield* turn.count).toBe(2)
        expect(yield* chat.noted).toHaveLength(1)
        expect(yield* chat.current).toMatchObject({ template: chat.templates.first })
      }),
    limit,
  )

  it.live(
    "a chat that a person stopped does not go on when the move of its agent fails",
    () =>
      Effect.gen(function* () {
        const { chat, turn } = yield* working
        yield* chat.stops
        const stopped = chat.stopAt("prepare")
        yield* chat.move("second", "move", agentOf(chat))
        yield* stopped.entered
        yield* stopped.fail()
        expect(yield* chat.settled).toMatchObject({ step: "prepare" })
        expect(yield* chat.noted).toMatchObject([{ type: "moveEnded", reason: expect.any(String) }])
        yield* chat.ended
        expect(yield* turn.count).toBe(1)
      }),
    limit,
  )

  for (const how of ["cancels it", "picks the machine that the chat has", "sends the chat somewhere else"] as const)
    it.live(
      `an agent hears that a person ended its move, when the person ${how}`,
      () =>
        Effect.gen(function* () {
          const { chat, turn } = yield* working
          const stopped = chat.stopAt("prepare")
          const moveId = yield* chat.move("second", "move", agentOf(chat))
          yield* stopped.entered
          yield* turn.ends
          if (how === "cancels it") yield* cancel(chat, moveId)
          else if (how === "picks the machine that the chat has") yield* chat.stays
          else yield* chat.move("third")
          expect(yield* chat.noted).toMatchObject([{ type: "moveEnded", reason: null }])
          yield* stopped.pass
          yield* chat.settled
          expect(yield* turn.count).toBe(1)
        }),
      limit,
    )

  it.live(
    "work that Ren cannot copy is named, and its machine stays for 7 days",
    () =>
      Effect.gen(function* () {
        const { chat, turn } = yield* working
        const notebook = join(chat.folder, "a.nb")
        yield* Effect.promise(async () => {
          await writeFile(join(chat.folder, ".gitattributes"), "*.nb filter=strip\n")
          await writeFile(notebook, "one\n")
          await chat.git(chat.folder, "init", "--quiet")
          await chat.git(chat.folder, "config", "filter.strip.clean", "cat")
          await chat.git(chat.folder, "add", "--all")
          await chat.git(chat.folder, "commit", "--quiet", "--message", "first")
          await writeFile(notebook, "edited\n")
        })
        yield* chat.move("second")
        yield* turn.goOn
        expect(yield* chat.settled).toBeUndefined()
        expect(yield* turn.next).toContain("work that Ren cannot copy: a.nb")
        const [left] = yield* chat.left
        expect(left?.reservedUntil?.getTime()).toBeGreaterThan(Date.now() + Duration.toMillis("6 days"))
      }),
    limit,
  )

  it.live(
    "a chat that does not work moves and stays idle, and a chat whose files stay says so",
    () =>
      Effect.gen(function* () {
        const chat = yield* MovingChat.make
        yield* Effect.promise(async () => {
          await mkdir(chat.folder, { recursive: true })
          await appendFile(join(chat.folder, "work.txt"), "unpushed\n")
        })
        yield* chat.move("second", "leave")
        expect(yield* chat.settled).toBeUndefined()
        expect(yield* chat.isActive).toBe(false)
        expect(chat.seen.has("pack")).toBe(false)
        expect(yield* read(join(chat.folderOn("second"), "work.txt"))).toBe("missing")
        const messages = yield* Effect.flatMap(chat.brain, (brain) =>
          brain.chat.session["session.inbox.list"]({ params: { sessionID: brain.id } }),
        )
        expect(JSON.stringify(messages)).toContain("Files that are not on GitHub are still on")
      }),
    limit,
  )

  it.live(
    "work of the chat in an older folder beside its own is named, and its machine stays for 7 days",
    () =>
      Effect.gen(function* () {
        const { chat, turn } = yield* working
        const older = `${chat.folder}.before-2026-12-30T07-08-59-239Z`
        yield* write(join(older, "newer.txt"), "only here\n")
        // oxlint-disable-next-line ren/no-comments -- More names than the note lists.
        yield* Effect.forEach(Array.from({ length: 40 }), (_, index) =>
          write(join(chat.folder, `.env.${index}`), "KEY=1\n"),
        )
        expect((yield* chat.preview).leftBehind.join()).toContain(older)
        yield* chat.move("second")
        yield* turn.goOn
        expect(yield* chat.settled).toBeUndefined()
        expect(yield* turn.next).toContain(older)
        const [left] = yield* chat.left
        expect(left?.reservedUntil?.getTime()).toBeGreaterThan(Date.now() + Duration.toMillis("6 days"))
        expect(yield* read(join(older, "newer.txt"))).toBe("only here\n")
      }),
    limit,
  )

  for (const when of ["before Ren looks again", "right after Ren looked again"] as const)
    it.live(
      `the new machine is replaced between the copy and the switch, ${when}: the files are copied to the next one`,
      () =>
        Effect.gen(function* () {
          const { chat, turn } = yield* working
          const switching = when === "before Ren looks again" ? chat.stopAt("hold", 2) : chat.stopAt("unpack", 2)
          yield* chat.move("second")
          yield* switching.entered
          yield* turn.goOn
          if (when === "before Ren looks again") yield* chat.replaceSecond.pipe(Effect.andThen(switching.pass))
          else yield* switching.passThen(chat.replaceSecond.pipe(Effect.orDie))
          expect(yield* chat.settled).toBeUndefined()
          yield* isOnSecond(chat)
          expect(yield* turn.next).toContain("This chat now runs on")
        }),
      limit,
    )

  it.live(
    "a machine that a chat is on its way to counts it, so another chat gets its own machine",
    () =>
      Effect.gen(function* () {
        const { chat, turn } = yield* working
        const stopped = chat.stopAt("pack")
        yield* chat.move("second")
        yield* stopped.entered
        const other = yield* Seed.subject(chat.owner.organizationId, chat.owner.spaceId)
        yield* Seed.bind(other, chat.templates.second)
        const hand = yield* chat.ren(Hands.Service.use((hands) => hands.access(other, Seed.noOwnHand)))
        expect(hand.machineId).not.toBe((yield* chat.row)?.to_machine_id)
        yield* turn.goOn
        yield* stopped.pass
        expect(yield* chat.settled).toBeUndefined()
        yield* isOnSecond(chat)
      }),
    limit,
  )

  it.live(
    "a chat goes from the brain's own machine to another one and back, though the brain's address of it is no address for Ren",
    () =>
      Effect.gen(function* () {
        const chat = yield* MovingChat.makeWith({ isColocated: true })
        expect(chat.folder).toBe(chat.folderOn("own"))
        yield* write(join(chat.folder, "work.txt"), "unpushed\n")
        yield* chat.move("second")
        expect(yield* chat.settled).toBeUndefined()
        yield* isOnSecond(chat)
        yield* write(join(chat.folderOn("second"), "more.txt"), "also\n")
        yield* chat.move("own")
        expect(yield* chat.settled).toBeUndefined()
        expect(yield* chat.current).toMatchObject({ placement: "colocated", folder: chat.folderOn("own") })
        expect(yield* read(join(chat.folderOn("own"), "work.txt"))).toBe("unpushed\n")
        expect(yield* read(join(chat.folderOn("own"), "more.txt"))).toBe("also\n")
        expect((yield* chat.access).directory).toBe(chat.folderOn("own"))
      }),
    limit,
  )

  it.live(
    "a chat goes to Ren's standard machine with its files, and from there to a machine of a template",
    () =>
      Effect.gen(function* () {
        const { chat, turn } = yield* working
        yield* chat.move("standard")
        yield* turn.goOn
        expect(yield* chat.settled).toBeUndefined()
        expect(yield* chat.current).toMatchObject({
          placement: "standard",
          template: null,
          folder: chat.folderOn("third"),
        })
        expect(yield* read(join(chat.folderOn("third"), "work.txt"))).toBe("unpushed\n")
        expect((yield* chat.access).directory).toBe(chat.folderOn("third"))
        yield* turn.next
        yield* chat.ended
        yield* chat.move("second")
        expect(yield* chat.settled).toBeUndefined()
        yield* isOnSecond(chat)
      }),
    limit,
  )

  it.live(
    "a preview counts the work, and says that it does not know when the machine gives no answer",
    () =>
      Effect.gen(function* () {
        const { chat } = yield* working
        expect(yield* chat.preview).toMatchObject({ changedFiles: 1, allowed: ["move", "leave"] })
        const stopped = chat.stopAt("inspect", 2)
        yield* stopped.fail()
        expect(yield* Effect.flip(chat.preview)).toMatchObject({ _tag: "SessionMoves.Unavailable" })
      }),
    limit,
  )

  it.live(
    "work of a brain that slept at the stop and woke during the copy moves too",
    () =>
      Effect.gen(function* () {
        const chat = yield* MovingChat.make
        yield* write(join(chat.folder, "work.txt"), "unpushed\n")
        yield* Ref.set(chat.isAsleep, true)
        const stopped = chat.stopAt("unpack")
        yield* chat.move("second")
        yield* stopped.entered
        expect(chat.seen.has("hold")).toBe(false)
        yield* Ref.set(chat.isAsleep, false)
        yield* write(join(chat.folder, "work.txt"), "newer\n")
        yield* stopped.pass
        expect(yield* chat.settled).toBeUndefined()
        expect(yield* read(join(chat.folderOn("second"), "work.txt"))).toBe("unpushed\nnewer\n")
      }),
    limit,
  )

  it.live(
    "a brain that Ren takes for asleep, but that pulled since the move began, is stopped",
    () =>
      Effect.gen(function* () {
        const { chat, turn } = yield* working
        yield* Ref.set(chat.isAsleep, true)
        const stopped = chat.stopAt("prepare")
        yield* chat.move("second")
        yield* stopped.entered
        yield* turn.goOn
        yield* chat.pulled
        yield* stopped.pass
        expect(yield* chat.settled).toBeUndefined()
        expect(yield* turn.next).toContain("This chat now runs on")
      }),
    limit,
  )

  for (const [name, change] of [
    ["has older code", (hello: Executor.Interface["hello"]) => Struct.assign(hello, { abilities: ["shell"] })],
    ["could not do this step", (hello: Executor.Interface["hello"]) => hello],
  ] as const)
    it.live(
      `an old machine that does not know the calls of a move ends it with a reason: ${name}`,
      () =>
        Effect.gen(function* () {
          const chat = yield* MovingChat.makeWith({
            firstExecutor: Layer.effect(
              Executor.Service,
              Effect.map(Executor.Service, (executor) =>
                Executor.Service.of({
                  ...executor,
                  hello: change(executor.hello),
                  sessionFiles: {
                    ...executor.sessionFiles,
                    inspect: () => Effect.die(new Error("Unknown request tag: sessionFiles.inspect")),
                  },
                }),
              ),
            ).pipe(Layer.provide(Executor.layer)),
          })
          yield* chat.move("second")
          expect(yield* chat.settled).toMatchObject({ step: "check", failure: expect.stringContaining(name) })
        }),
      limit,
    )

  it.live(
    "a move that goes on for more than an hour ends, and the chat stays",
    () =>
      Effect.gen(function* () {
        const { chat } = yield* working
        const stopped = chat.stopAt("prepare")
        yield* chat.move("second")
        yield* stopped.entered
        yield* chat.beganHoursAgo
        yield* chat.crashRen
        expect(yield* chat.settled).toMatchObject({ failure: expect.stringContaining("longer than an hour") })
        expect(yield* chat.current).toMatchObject({ template: chat.templates.first })
        yield* stopped.pass
      }),
    limit,
  )

  it.live(
    "a chat that left its files behind keeps its old machine from the clean-up",
    () =>
      Effect.gen(function* () {
        const { chat, turn } = yield* working
        yield* turn.goOn
        yield* chat.move("second", "leave")
        expect(yield* chat.settled).toBeUndefined()
        yield* chat.allAsleep
        yield* chat.ren(
          Effect.andThen(
            SessionMoves.Service.use((moves) => moves.sweep),
            Hands.Service.use((hands) => hands.cleanup),
          ),
        )
        expect(yield* chat.destroyed).toEqual([])
        yield* chat.move("third")
        expect(yield* chat.settled).toBeUndefined()
        yield* chat.allAsleep
        yield* chat.ren(Hands.Service.use((hands) => hands.cleanup))
        expect(yield* chat.destroyed).toHaveLength(1)
      }),
    limit,
  )

  it.live(
    "a chat whose folder is gone when Ren comes to copy it reads that in its note",
    () =>
      Effect.gen(function* () {
        const { chat, turn } = yield* working
        const stopped = chat.stopAt("pack")
        yield* chat.move("second")
        yield* stopped.entered
        yield* turn.goOn
        yield* Effect.promise(() => rm(chat.folder, { recursive: true }))
        yield* stopped.pass
        expect(yield* chat.settled).toBeUndefined()
        expect(yield* turn.next).toContain("they were gone from")
      }),
    limit,
  )

  it.live(
    "a pack that no move needs is deleted, and the one of a running move stays",
    () =>
      Effect.gen(function* () {
        const { chat, turn } = yield* working
        const stopped = chat.stopAt("unpack")
        const moveId = yield* chat.move("second")
        yield* stopped.entered
        const lost = SessionFiles.MoveID.create()
        yield* chat.ren(
          Effect.gen(function* () {
            const storage = yield* ObjectStorage.Service
            yield* Effect.promise(() =>
              storage.s3.send(new PutObjectCommand({ Bucket: storage.bucket, Key: `moves/${lost}.tar.gz`, Body: "x" })),
            )
            yield* SessionMoves.Service.use((moves) => moves.removePacks(Duration.zero))
          }),
        )
        expect([yield* packsOf(chat, lost), yield* packsOf(chat, moveId)]).toEqual([0, 1])
        yield* turn.goOn
        yield* stopped.pass
        expect(yield* chat.settled).toBeUndefined()
        yield* isOnSecond(chat)
      }),
    limit,
  )

  for (const from of ["the start", "the stop"] as const)
    it.live(
      `a move waits while the chat's work is still on its way to its machine since ${from}, and takes it along`,
      () =>
        Effect.gen(function* () {
          const { chat, turn } = yield* working
          const late = join(chat.folder, "late.txt")
          if (from === "the start") {
            yield* chat.workIsPending(true)
            expect((yield* chat.preview.pipe(Effect.flip))._tag).toBe("SessionMoves.Unavailable")
          }
          const held = chat.stopAt("hold")
          yield* chat.move("second")
          if (from === "the stop") {
            yield* held.entered
            yield* chat.workIsPending(true)
          }
          yield* held.pass
          yield* turn.goOn
          yield* Effect.sleep("2 seconds")
          expect(chat.seen.has(from === "the start" ? "inspect" : "pack")).toBe(false)
          expect(yield* chat.row).toMatchObject({ step: from === "the start" ? "check" : "pack", failed_at: null })
          yield* write(late, "arrived\n")
          yield* chat.workIsPending(false)
          expect(yield* chat.settled).toBeUndefined()
          yield* isOnSecond(chat)
          expect(yield* read(join(chat.folderOn("second"), "late.txt"))).toBe("arrived\n")
        }),
      limit,
    )

  it.live(
    "files that were packed while the machine of the chat was replaced are packed again",
    () =>
      Effect.gen(function* () {
        const { chat, turn } = yield* working
        const packing = chat.stopAt("pack")
        yield* chat.move("second")
        yield* packing.entered
        yield* chat.workIsPending(true)
        yield* packing.pass
        yield* turn.goOn
        yield* Effect.sleep("1 second")
        expect(yield* chat.row).toMatchObject({ step: "pack" })
        yield* chat.workIsPending(false)
        expect(yield* chat.settled).toBeUndefined()
        yield* isOnSecond(chat)
        expect(chat.seen.get("pack")).toBe(2)
      }),
    limit,
  )

  it.effect("a round of the sweep that breaks does not stop the next one", () =>
    Effect.gen(function* () {
      const ran = yield* Ref.make(0)
      const round = Ref.updateAndGet(ran, (count) => count + 1).pipe(
        Effect.flatMap((count) => {
          if (count === 1) return Effect.fail("the storage is away")
          return count === 2 ? Effect.die(new Error("the database is away")) : Effect.void
        }),
      )
      yield* SessionMoves.rounds("The sweep", round, "1 minute").pipe(Effect.forkChild({ startImmediately: true }))
      yield* TestClock.adjust("2 minutes")
      expect(yield* Ref.get(ran)).toBe(3)
    }),
  )

  it.live(
    "a move that cannot start does not keep the sweep from another one",
    () =>
      Effect.gen(function* () {
        const { chat, turn } = yield* working
        yield* turn.goOn
        yield* chat.moveWithoutRun("not-an-id", yield* Seed.subject(chat.owner.organizationId, chat.owner.spaceId))
        yield* chat.moveWithoutRun(SessionFiles.MoveID.create(), chat.session)
        yield* chat.ren(SessionMoves.Service.use((moves) => moves.sweep))
        expect(yield* chat.settled).toBeUndefined()
        yield* isOnSecond(chat)
      }),
    limit,
  )

  it.live(
    "a run whose last write fails once counts as ended all the same, so the move can start again",
    () =>
      Effect.gen(function* () {
        const { chat } = yield* working
        const sql = yield* SqlClient.SqlClient
        yield* sql`create sequence refusals`
        yield* sql`create function refuse_once() returns trigger language plpgsql as $$
          begin
            if nextval('refusals') = 1 then raise exception 'the database is away'; end if;
            return new;
          end $$`
        yield* sql`create trigger refuse_once before update of run_epoch on session_move
          for each row execute function refuse_once()`
        const stopped = chat.stopAt("prepare")
        yield* chat.move("second")
        yield* stopped.entered
        yield* stopped.fail()
        yield* chat.row.pipe(
          Effect.repeat({ until: (row) => row?.run_epoch === 1, schedule: Schedule.spaced("50 millis") }),
          Effect.timeout("15 seconds"),
        )
      }),
    limit,
  )
})

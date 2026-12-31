import { expect, setDefaultTimeout } from "bun:test"
import { Database } from "@ren/db/database"
import { Testing } from "@ren/db/testing"
import { HandClient } from "@ren/hand-api/hand-client"
import { Machine } from "@ren/schema/machine"
import { SessionFiles } from "@ren/schema/session-files"
import { SessionHand } from "@ren/schema/session-hand"
import { eq } from "drizzle-orm"
import { Duration, Effect, Option, Redacted, Schedule } from "effect"
import { FetchHttpClient } from "effect/http"
import { SqlClient } from "effect/sql"
import { mkdir, readdir, truncate, writeFile } from "node:fs/promises"
import { basename, dirname, join } from "node:path"
import { Hands } from "../src/hands.js"
import { MachineTemplates } from "../src/machine-templates.js"
import { SessionHands } from "../src/session-hands.js"
import { WorkMoves } from "../src/work-moves.js"
import { testEffect } from "./lib/effect.js"
import { ReplacedHand } from "./lib/replaced-hand.js"
import { Seed } from "./lib/seed.js"

setDefaultTimeout(60_000)

const it = testEffect(Testing.layer)

type Replaced = Effect.Success<ReturnType<typeof ReplacedHand.make>>

const write = (hand: Replaced, index: number, generation = 1, text = `work of ${index}`) =>
  Effect.promise(async () => {
    const chat = hand.chats[index]
    if (!chat) throw new Error(`No chat ${index}`)
    const path = hand.fileOf(generation, chat.sessionId).name ?? ""
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, text)
    return path
  })

const works = (hand: Replaced, generation: number) =>
  Effect.forEach(hand.chats, (chat) =>
    Effect.promise(async () => {
      const file = hand.fileOf(generation, chat.sessionId)
      return (await file.exists()) ? file.text() : null
    }),
  )

// oxlint-disable-next-line ren/no-comments -- What the chat has there, in its folder and in the ones that got another name.
const texts = (hand: Replaced, generation: number, sessionId: string) =>
  Effect.promise(async () => {
    const files = await Array.fromAsync(new Bun.Glob(`**/${sessionId}*/work.txt`).scan(hand.folders(generation)))
    return (await Promise.all(files.map((file) => Bun.file(join(hand.folders(generation), file)).text()))).toSorted()
  })

const chatOf = (hand: Replaced, index: number) => Effect.fromNullishOr(hand.chats[index]).pipe(Effect.orDie)

const until = (hand: Replaced, isDone: (machine: typeof Database.Schema.machine.$inferSelect) => boolean) =>
  hand.machine.pipe(
    Effect.repeat({ until: (row) => Boolean(row && isDone(row)), schedule: Schedule.spaced("50 millis") }),
    Effect.timeout("20 seconds"),
  )

const kept = Effect.fnUntraced(function* (hand: Replaced) {
  return (yield* hand.machine)?.kept.map((each) => each.generation)
})

const retry = (hand: Replaced, index: number) =>
  Effect.flatMap(chatOf(hand, index), (chat) => hand.ren(Hands.Service.use((hands) => hands.retryWork(chat.sessionId))))

const sweep = (hand: Replaced) => hand.ren(WorkMoves.Service.use((moves) => moves.sweep))

it.live(
  "a replaced machine goes only when the work of all its ten chats is on the new one, also of the one that needs a second try",
  () =>
    Effect.gen(function* () {
      const hand = yield* ReplacedHand.make({ chats: 10 })
      yield* Effect.forEach(hand.chats, (_, index) => write(hand, index))
      const large = yield* write(hand, 9)
      yield* Effect.promise(() => truncate(large, 500_000_001))
      yield* hand.outdated
      yield* Effect.forEach(hand.chats, (chat) => hand.ready(chat), { concurrency: 10 })
      yield* hand.settled
      const texts = hand.chats.map((_, index) => `work of ${index}`)
      expect(yield* works(hand, 2)).toEqual([...texts.slice(0, 9), null])
      expect(yield* hand.worksOf).toEqual([...Array.from({ length: 9 }, () => ["moved" as const]), ["kept" as const]])
      expect([hand.destroyed, yield* kept(hand), yield* hand.waiting, yield* hand.packs]).toEqual([[], [1], 0, 0])
      yield* write(hand, 9)
      yield* write(hand, 9, 2, "written meanwhile")
      expect(yield* retry(hand, 9)).toBe(true)
      yield* hand.ready(yield* chatOf(hand, 9))
      yield* until(hand, (machine) => machine.kept.length === 0)
      expect(yield* works(hand, 2)).toEqual(texts)
      expect(hand.destroyed).toEqual([{ generation: 1, unpacked: 10 }])
      expect((yield* hand.worksOf).at(9)).toEqual(["moved", "kept"])
    }),
)

it.live("a chat gets no access before its files are there, and the one that somebody asks for is next", () =>
  Effect.gen(function* () {
    const hand = yield* ReplacedHand.make({ chats: 7 })
    yield* Effect.forEach(hand.chats, (_, index) => write(hand, index))
    const doors = [1, 2, 3, 4].map((nth) => hand.stopAt("pack", nth))
    yield* hand.outdated
    yield* Effect.exit(hand.access(yield* chatOf(hand, 0)))
    yield* Effect.forEach(doors, (door) => door.entered)
    const packed = new Set(hand.seen.flatMap((each) => (each.call === "pack" ? [each.sessionId] : [])))
    const last = hand.chats.findLast((chat) => !packed.has(chat.sessionId))
    if (!last) return yield* Effect.die(new Error("Every chat is packed"))
    expect((yield* Effect.flip(hand.access(last)))._tag).toBe("Hands.Starting")
    yield* Effect.forEach(doors, (door) => door.pass)
    yield* hand.ready(last)
    const order = hand.seen.flatMap((each) => (each.call === "pack" ? [each.sessionId] : []))
    expect(order[4]).toBe(last.sessionId)
    yield* hand.settled
    expect(yield* hand.worksOf).toEqual(hand.chats.map(() => ["moved" as const]))
  }),
)

for (const call of ["inspect", "pack", "prepare", "unpack"] as const)
  it.live(`a Ren that dies at ${call}, and one whose answer is lost there, move the work one time`, () =>
    Effect.gen(function* () {
      const hand = yield* ReplacedHand.make({ chats: 1 })
      const chat = yield* chatOf(hand, 0)
      yield* write(hand, 0)
      const first = hand.stopAt(call, 1)
      const second = hand.stopAt(call, 2)
      yield* hand.outdated
      yield* Effect.exit(hand.access(chat))
      yield* first.entered
      yield* hand.crash
      yield* first.pass
      yield* second.entered
      yield* second.loseAnswer
      yield* hand.ready(chat)
      yield* hand.settled
      expect([yield* works(hand, 2), yield* hand.worksOf]).toEqual([["work of 0"], [["moved"]]])
      expect(hand.destroyed.map((each) => each.generation)).toEqual([1])
      expect(yield* hand.packs).toBe(0)
    }),
  )

it.live("a chat with no files waits for nothing and gets no note", () =>
  Effect.gen(function* () {
    const hand = yield* ReplacedHand.make({ chats: 1 })
    yield* hand.outdated
    yield* hand.ready(yield* chatOf(hand, 0))
    yield* hand.settled
    expect(yield* hand.worksOf).toEqual([[]])
    expect(hand.seen.map((each) => each.call)).toEqual(["inspect"])
  }),
)

const short = { all: Duration.minutes(5), least: Duration.minutes(1), silent: Duration.seconds(3) }

it.live("when the old machine is gone, the chats go on without their files and are told", () =>
  Effect.gen(function* () {
    const hand = yield* ReplacedHand.make({ chats: 2 })
    yield* write(hand, 0)
    yield* write(hand, 1)
    hand.gone.add(1)
    yield* hand.outdated
    yield* Effect.forEach(hand.chats, hand.ready, { concurrency: 2 })
    yield* hand.settled
    expect([yield* works(hand, 2), yield* hand.worksOf]).toEqual([
      [null, null],
      [["lost"], ["lost"]],
    ])
    expect(yield* kept(hand)).toEqual([])
  }),
)

it.live("an old machine that runs but does not answer keeps the work, and a retry gets it later", () =>
  Effect.gen(function* () {
    const hand = yield* ReplacedHand.make({ chats: 2, limits: short })
    yield* write(hand, 0)
    yield* write(hand, 1)
    hand.silent.add(1)
    yield* hand.outdated
    yield* Effect.forEach(hand.chats, hand.ready, { concurrency: 2 })
    yield* hand.settled
    expect([yield* hand.worksOf, hand.destroyed, yield* kept(hand)]).toEqual([[["kept"], ["kept"]], [], [1]])
    yield* hand.ren(Hands.Service.use((hands) => hands.cleanup))
    expect(hand.destroyed).toEqual([])
    hand.silent.delete(1)
    expect(yield* retry(hand, 0)).toBe(true)
    yield* hand.ready(yield* chatOf(hand, 0))
    expect(yield* works(hand, 2)).toEqual(["work of 0", null])
    expect(yield* kept(hand)).toEqual([1])
  }),
)

it.live("a provider that is away for longer than a silent machine may be costs nothing", () =>
  Effect.gen(function* () {
    const hand = yield* ReplacedHand.make({ chats: 1, limits: { ...short, silent: Duration.seconds(1) } })
    yield* write(hand, 0)
    yield* hand.outdated
    hand.away.add(1)
    yield* Effect.exit(hand.access(yield* chatOf(hand, 0)))
    yield* until(hand, (machine) => machine.generation === 2 && machine.phase === "ready")
    yield* Effect.sync(() => hand.refusals.length).pipe(
      Effect.repeat({ until: (count) => count >= 4, schedule: Schedule.spaced("50 millis") }),
      Effect.timeout("20 seconds"),
    )
    hand.away.delete(1)
    yield* hand.ready(yield* chatOf(hand, 0))
    expect([yield* works(hand, 2), yield* hand.worksOf]).toEqual([["work of 0"], [["moved"]]])
  }),
)

it.live("a git server that is away for a moment costs nothing", () =>
  Effect.gen(function* () {
    const hand = yield* ReplacedHand.make({ chats: 1, gitFails: 4, limits: { ...short, silent: Duration.seconds(1) } })
    yield* write(hand, 0)
    yield* hand.outdated
    yield* hand.ready(yield* chatOf(hand, 0)).pipe(Effect.retry({ times: 2 }))
    expect([yield* works(hand, 2), yield* hand.worksOf]).toEqual([["work of 0"], [["moved"]]])
  }),
)

it.live("a storage that is away for longer than a silent machine may be costs nothing", () =>
  Effect.gen(function* () {
    const hand = yield* ReplacedHand.make({
      chats: 1,
      storageFails: 3,
      limits: { ...short, silent: Duration.seconds(1) },
    })
    yield* write(hand, 0)
    yield* hand.outdated
    yield* hand.ready(yield* chatOf(hand, 0))
    expect([yield* works(hand, 2), yield* hand.worksOf]).toEqual([["work of 0"], [["moved"]]])
  }),
)

it.live("a storage that stays away keeps the old machine, and the chat is told why", () =>
  Effect.gen(function* () {
    const hand = yield* ReplacedHand.make({
      chats: 1,
      storageFails: 100,
      limits: { all: Duration.seconds(2), least: Duration.seconds(1), silent: Duration.seconds(20) },
    })
    const chat = yield* chatOf(hand, 0)
    yield* write(hand, 0)
    yield* hand.outdated
    yield* hand.ready(chat)
    expect(yield* hand.notesOf(chat)).toMatchObject([{ work: "kept", because: "failed" }])
    expect(yield* kept(hand)).toEqual([1])
  }),
)

it.live("a chat with only empty folders has them on the new machine", () =>
  Effect.gen(function* () {
    const hand = yield* ReplacedHand.make({ chats: 1 })
    const chat = yield* chatOf(hand, 0)
    const folderOf = (generation: number) => dirname(hand.fileOf(generation, chat.sessionId).name ?? "")
    yield* Effect.promise(() => mkdir(join(folderOf(1), "inbox/pending"), { recursive: true }))
    yield* hand.outdated
    yield* hand.ready(chat)
    yield* hand.settled
    expect(yield* Effect.promise(() => readdir(join(folderOf(2), "inbox")))).toEqual(["pending"])
    expect(hand.destroyed.map((each) => each.generation)).toEqual([1])
  }),
)

it.live("an error of the database in the middle starts the move again", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const hand = yield* ReplacedHand.make({ chats: 1 })
    yield* write(hand, 0)
    const first = hand.stopAt("unpack", 1)
    const second = hand.stopAt("pack", 2)
    yield* hand.outdated
    yield* Effect.exit(hand.access(yield* chatOf(hand, 0)))
    yield* first.entered
    yield* sql`alter table session_note add constraint away check (note ->> 'type' <> 'handReplaced')`
    yield* first.pass
    yield* second.entered
    yield* sql`alter table session_note drop constraint away`
    yield* second.pass
    yield* hand.ready(yield* chatOf(hand, 0))
    expect([yield* works(hand, 2), yield* hand.worksOf]).toEqual([["work of 0"], [["moved"]]])
  }),
)

it.live("the hours in which Ren was down do not count, and a lost run gets another one", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const hand = yield* ReplacedHand.make({ chats: 1 })
    yield* write(hand, 0)
    const door = hand.stopAt("pack")
    yield* hand.outdated
    yield* Effect.exit(hand.access(yield* chatOf(hand, 0)))
    yield* door.entered
    const before = new Date(Date.now() - 2 * 3_600_000).toISOString()
    yield* hand.down(
      sql`update machine set previous = previous || jsonb_build_object('movingSince', ${before}::text, 'beatAt', ${before}::text)
        where kind = 'hand'`,
    )
    yield* door.pass
    yield* hand.ready(yield* chatOf(hand, 0))
    expect([yield* works(hand, 2), yield* hand.worksOf]).toEqual([["work of 0"], [["moved"]]])
    expect((yield* hand.settled)?.kept).toEqual([])
  }),
)

it.live("after the time of the whole move the chat goes on, and the old machine is kept until its date", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const hand = yield* ReplacedHand.make({
      chats: 1,
      limits: { all: Duration.seconds(3), least: Duration.seconds(1), silent: Duration.seconds(20) },
    })
    yield* write(hand, 0)
    const door = hand.stopAt("pack")
    yield* hand.outdated
    yield* Effect.exit(hand.access(yield* chatOf(hand, 0)))
    yield* door.entered
    yield* hand.settled
    yield* door.pass
    expect([yield* hand.worksOf, hand.destroyed, yield* kept(hand)]).toEqual([[["kept"]], [], [1]])
    yield* write(hand, 0, 2, "newer work")
    yield* hand.outdated
    yield* hand.ready(yield* chatOf(hand, 0))
    expect((yield* hand.settled)?.generation).toBe(3)
    expect([yield* works(hand, 3), yield* kept(hand)]).toEqual([["newer work"], [1]])
    yield* sql`update machine set kept = jsonb_set(kept, '{0,until}', '"2020-01-01T00:00:00Z"') where kind = 'hand'`
    yield* sweep(hand)
    expect(yield* kept(hand)).toEqual([])
    expect(hand.destroyed.map((each) => each.generation)).toEqual([2, 1])
  }),
)

it.live("a chat keeps its machine while its work is on the way there, also when others have all places on it", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const hand = yield* ReplacedHand.make({ chats: 2 })
    const chat = yield* chatOf(hand, 0)
    yield* write(hand, 0)
    const door = hand.stopAt("pack")
    yield* hand.outdated
    yield* Effect.exit(hand.access(yield* chatOf(hand, 1)))
    yield* door.entered
    yield* sql`update machine_template set sessions_per_machine = 1`
    yield* sql`update session_hand set reserved_until = now() - interval '1 day' where session_id = ${chat.sessionId}`
    yield* Effect.exit(hand.access(chat))
    yield* door.pass
    yield* hand.settled
    expect([yield* works(hand, 2), yield* hand.worksOf]).toEqual([
      ["work of 0", null],
      [["moved"], []],
    ])
    expect(yield* sql`select id from machine where kind = 'hand'`).toHaveLength(1)
  }),
)

it.live("a kept machine stays for a chat that moves away, and the chat gets its work when it comes back", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const hand = yield* ReplacedHand.make({ chats: 1, limits: short })
    const chat = yield* chatOf(hand, 0)
    yield* write(hand, 0)
    hand.silent.add(1)
    yield* hand.outdated
    yield* hand.ready(chat)
    yield* hand.settled
    const table = Database.Schema.session_hand
    const row = (yield* sql<{ machine_id: string }>`select machine_id from session_hand`)[0]
    yield* sql`delete from session_hand`
    yield* sql`update machine set keep_alive_until = null where kind = 'hand'`
    yield* sweep(hand)
    yield* hand.ren(Hands.Service.use((hands) => hands.cleanup))
    expect([hand.destroyed, yield* kept(hand)]).toEqual([[], [1]])
    hand.silent.delete(1)
    yield* Seed.bind(chat, hand.template)
    const database = yield* Database.Service
    yield* database.db.update(table).set({ machine_id: Machine.ID.make(row?.machine_id ?? "") })
    yield* hand.ready(chat)
    expect(yield* retry(hand, 0)).toBe(true)
    yield* hand.ready(chat)
    yield* until(hand, (machine) => machine.kept.length === 0)
    expect(yield* works(hand, 2)).toEqual(["work of 0"])
  }),
)

it.live("a person's move waits until the files of the chat are on its new machine", () =>
  Effect.gen(function* () {
    const hand = yield* ReplacedHand.make({ chats: 1 })
    const chat = yield* chatOf(hand, 0)
    yield* write(hand, 0)
    const door = hand.stopAt("unpack")
    yield* hand.outdated
    yield* Effect.exit(hand.access(chat))
    yield* door.entered
    const move = yield* hand.moveToLaptop(chat)
    expect(yield* move.step).toBe("check")
    yield* door.pass
    expect(yield* move.arrived).toBe("work of 0")
  }),
)

it.live("a person's move that replaces the machine itself takes the files, and no empty folder", () =>
  Effect.gen(function* () {
    const hand = yield* ReplacedHand.make({ chats: 1 })
    const chat = yield* chatOf(hand, 0)
    yield* write(hand, 0)
    const checks = hand.stopAt("inspect", 1)
    const move = yield* hand.moveToLaptop(chat)
    yield* checks.entered
    const packs = hand.stopAt("pack", 1, { isDone: true })
    yield* hand.outdated
    yield* checks.pass
    yield* packs.entered
    if (hand.seen.find((each) => each.call === "pack")?.generation === 2) yield* hand.settled
    yield* packs.pass
    expect(yield* move.arrived).toBe("work of 0")
  }),
)

it.live("a retry waits until newer work has moved, and then gives both", () =>
  Effect.gen(function* () {
    const hand = yield* ReplacedHand.make({ chats: 1, limits: short })
    const chat = yield* chatOf(hand, 0)
    yield* write(hand, 0, 1, "older work")
    hand.silent.add(1)
    yield* hand.outdated
    yield* hand.ready(chat)
    yield* hand.settled
    hand.silent.delete(1)
    yield* write(hand, 0, 2, "newer work")
    const door = hand.stopAt("pack")
    yield* hand.outdated
    yield* Effect.exit(hand.access(chat))
    yield* door.entered
    expect(yield* retry(hand, 0)).toBe(false)
    yield* door.pass
    yield* hand.ready(chat)
    yield* hand.settled
    expect([yield* works(hand, 3), yield* kept(hand)]).toEqual([["newer work"], [1]])
    expect(yield* retry(hand, 0)).toBe(true)
    yield* hand.ready(chat)
    expect(yield* texts(hand, 3, chat.sessionId)).toEqual(["newer work", "older work"])
  }),
)

it.live("a replace waits for a retry, and takes also the folder that got another name", () =>
  Effect.gen(function* () {
    const hand = yield* ReplacedHand.make({ chats: 1, limits: short })
    const chat = yield* chatOf(hand, 0)
    yield* write(hand, 0, 1, "older work")
    hand.silent.add(1)
    yield* hand.outdated
    yield* hand.ready(chat)
    yield* hand.settled
    hand.silent.delete(1)
    yield* write(hand, 0, 2, "newer work")
    const door = hand.stopAt("unpack", 1, { isDone: true })
    expect(yield* retry(hand, 0)).toBe(true)
    yield* door.entered
    yield* hand.outdated
    yield* Effect.exit(hand.access(chat))
    yield* until(hand, (machine) => machine.phase === "ready" && Boolean(machine.keep_alive_until?.getTime()))
    expect((yield* hand.machine)?.generation).toBe(2)
    yield* door.pass
    yield* hand.ready(chat)
    yield* until(hand, (machine) => machine.kept.length === 0)
    yield* hand.outdated
    yield* Effect.exit(hand.access(chat))
    yield* hand.ready(chat)
    expect((yield* hand.settled)?.generation).toBe(3)
    expect(yield* texts(hand, 3, chat.sessionId)).toEqual(["newer work", "older work"])
  }),
)

const keptFirst = Effect.fnUntraced(function* () {
  const hand = yield* ReplacedHand.make({ chats: 1, limits: short })
  const chat = yield* chatOf(hand, 0)
  yield* write(hand, 0)
  hand.silent.add(1)
  yield* hand.outdated
  yield* hand.ready(chat)
  yield* hand.settled
  hand.silent.delete(1)
  return { hand, chat }
})

it.live("a sweep during a retry leaves it alone, also while the provider is away", () =>
  Effect.gen(function* () {
    const { hand, chat } = yield* keptFirst()
    hand.away.add(1)
    expect(yield* retry(hand, 0)).toBe(true)
    yield* Effect.sync(() => hand.refusals.length).pipe(
      Effect.repeat({ until: (count) => count > 0, schedule: Schedule.spaced("50 millis") }),
      Effect.timeout("20 seconds"),
    )
    yield* sweep(hand)
    expect([yield* hand.waiting, yield* kept(hand), hand.destroyed]).toEqual([1, [1], []])
    hand.away.delete(1)
    yield* hand.ready(chat)
    expect([yield* works(hand, 2), yield* hand.worksOf]).toEqual([["work of 0"], [["moved", "kept"]]])
    yield* until(hand, (machine) => machine.kept.length === 0)
  }),
)

it.live("a retry whose chat stopped to wait keeps the machine", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const { hand } = yield* keptFirst()
    hand.away.add(1)
    expect(yield* retry(hand, 0)).toBe(true)
    yield* sql`delete from session_hand`
    hand.away.delete(1)
    yield* until(hand, (machine) => machine.kept.every((each) => each.moving.length === 0))
    expect([yield* kept(hand), hand.destroyed]).toEqual([[1], []])
  }),
)

it.live("a shutdown during a retry leaves no machine", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const { hand } = yield* keptFirst()
    const door = hand.stopAt("pack")
    expect(yield* retry(hand, 0)).toBe(true)
    yield* door.entered
    yield* sql`update machine set phase = 'stopped', generation = generation + 1 where kind = 'hand'`
    yield* sweep(hand)
    expect([yield* kept(hand), hand.destroyed.map((each) => each.generation), yield* hand.waiting]).toEqual([
      [],
      [1],
      0,
    ])
    yield* door.pass
  }),
)

it.live("an older folder that arrived before the chat's own keeps its name when a person tries again", () =>
  Effect.gen(function* () {
    const hand = yield* ReplacedHand.make({ chats: 1 })
    const chat = yield* chatOf(hand, 0)
    const large = yield* write(hand, 0)
    const older = `${dirname(large)}.before-2026-12-30T07-08-59-239Z`
    yield* Effect.promise(async () => {
      await truncate(large, 500_000_001)
      await mkdir(older)
      await writeFile(join(older, "work.txt"), "older work")
    })
    yield* hand.outdated
    yield* hand.ready(chat)
    yield* hand.settled
    expect(yield* hand.worksOf).toEqual([["kept"]])
    yield* write(hand, 0)
    expect(yield* retry(hand, 0)).toBe(true)
    yield* hand.ready(chat)
    const names = yield* Effect.promise(() => readdir(dirname(dirname(hand.fileOf(2, chat.sessionId).name ?? ""))))
    expect(names.toSorted()).toEqual([chat.sessionId, basename(older)])
    expect(yield* texts(hand, 2, chat.sessionId)).toEqual(["older work", "work of 0"])
  }),
)

it.live("an old machine that falls asleep is not gone, also when its provider says so to a keep-alive", () =>
  Effect.gen(function* () {
    const hand = yield* ReplacedHand.make({ chats: 1 })
    yield* write(hand, 0)
    hand.drowsy.add(1)
    yield* hand.outdated
    yield* hand.ready(yield* chatOf(hand, 0))
    expect([yield* works(hand, 2), yield* hand.worksOf]).toEqual([["work of 0"], [["moved"]]])
  }),
)

const archive = Effect.fnUntraced(function* (hand: Replaced) {
  const admin = yield* Seed.actor(hand.owner.organizationId, "admin")
  yield* hand
    .ren(MachineTemplates.Service.use((templates) => templates.archive(admin, hand.template)))
    .pipe(Effect.exit)
})

const cleanup = (hand: Replaced) =>
  hand.quiet.pipe(Effect.andThen(hand.ren(Hands.Service.use((hands) => hands.cleanup))))

const replace = Effect.fnUntraced(function* (hand: Replaced) {
  yield* hand.outdated
  yield* Effect.exit(hand.access(yield* chatOf(hand, 0)))
})

const leaves = Effect.fnUntraced(function* (hand: Replaced) {
  const chat = yield* chatOf(hand, 0)
  const sql = yield* SqlClient.SqlClient
  const other = yield* Seed.machineTemplate(hand.owner.organizationId)
  yield* sql`update machine_template set build_status = 'ready' where id = ${other}`
  const to = { placement: "remote", machineTemplateId: other } as const
  yield* hand.ren(SessionHands.Service.use((hands) => hands.set(chat.sessionId, to)))
})

it.live("nothing destroys a machine that a chat waits for", () =>
  Effect.gen(function* () {
    const hand = yield* ReplacedHand.make({ chats: 1, hasOldLabel: true })
    yield* write(hand, 0)
    const door = hand.stopAt("pack")
    yield* replace(hand)
    yield* door.entered
    const callers = { cleanup, sweep, replace, retry: (each: Replaced) => retry(each, 0), archive }
    for (const [name, call] of Object.entries(callers)) {
      yield* call(hand)
      expect([name, hand.destroyed, yield* hand.waiting]).toEqual([name, [], 1])
    }
    yield* door.pass
    yield* hand.settled
    expect(yield* works(hand, 2)).toEqual(["work of 0"])
    expect(hand.destroyed.map((each) => each.generation)).toEqual([1])
  }),
)

it.live("nothing destroys a kept machine before its date, and after it the sweep and the cleanup leave none", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const hand = yield* ReplacedHand.make({ chats: 1, hasOldLabel: true, limits: short })
    const chat = yield* chatOf(hand, 0)
    yield* write(hand, 0)
    hand.silent.add(1)
    yield* hand.outdated
    yield* hand.ready(chat)
    yield* hand.settled
    const settled = Effect.andThen(
      Effect.ignore(hand.ready(chat)),
      until(hand, (machine) => !machine.previous && machine.kept.every((each) => each.moving.length === 0)),
    )
    const callers = {
      cleanup,
      sweep,
      replace: (each: Replaced) => Effect.andThen(replace(each), settled),
      retry: (each: Replaced) => Effect.andThen(retry(each, 0), settled),
      leaves,
      "cleanup of a chat that left": cleanup,
      archive,
      "sweep of an archived type": sweep,
      "cleanup of an archived type": cleanup,
    }
    for (const [name, call] of Object.entries(callers)) {
      yield* call(hand)
      expect([name, hand.destroyed.some((each) => each.generation === 1), yield* kept(hand)]).toEqual([
        name,
        false,
        [1],
      ])
    }
    yield* sql`update machine set kept = jsonb_set(kept, '{0,until}', '"2020-01-01T00:00:00Z"') where kind = 'hand'`
    yield* sweep(hand)
    yield* cleanup(hand)
    expect(new Set(hand.destroyed.map((each) => each.generation))).toEqual(new Set([1, 2, 3]))
    expect(yield* hand.machine).toBeUndefined()
  }),
)

it.live("an archived chat keeps no old machine", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const hand = yield* ReplacedHand.make({ chats: 2 })
    yield* write(hand, 0)
    yield* write(hand, 1)
    yield* sql`update agent_session set archived_at = now() where id = ${(yield* chatOf(hand, 0)).sessionId}`
    yield* hand.outdated
    yield* hand.ready(yield* chatOf(hand, 1))
    yield* hand.settled
    expect([yield* works(hand, 2), yield* hand.worksOf]).toEqual([
      [null, "work of 1"],
      [[], ["moved"]],
    ])
    expect(hand.destroyed.map((each) => each.generation)).toEqual([1])
  }),
)

it.live("from the first look at the old machine, no brain can write there any more", () =>
  Effect.gen(function* () {
    const hand = yield* ReplacedHand.make({ chats: 1 })
    const chat = yield* chatOf(hand, 0)
    yield* write(hand, 0)
    const old = yield* Effect.fromNullishOr(hand.first[0]).pipe(Effect.orDie)
    const door = hand.stopAt("pack")
    yield* hand.outdated
    yield* Effect.exit(hand.access(chat))
    yield* door.entered
    const client = yield* HandClient.make({ url: old.url, token: Effect.succeed(Redacted.value(old.token)) })
    const refused = yield* Effect.flip(client["executor.hello"]())
    expect(refused._tag).toBe("UnauthorizedError")
    yield* door.pass
    yield* hand.settled
  }).pipe(Effect.provide(FetchHttpClient.layer)),
)

it.live("a change of the template during the move waits for its end, and the next replace moves the work again", () =>
  Effect.gen(function* () {
    const hand = yield* ReplacedHand.make({ chats: 1 })
    const chat = yield* chatOf(hand, 0)
    yield* write(hand, 0)
    const door = hand.stopAt("pack")
    yield* hand.outdated
    yield* Effect.exit(hand.access(chat))
    yield* door.entered
    yield* hand.outdated
    yield* Effect.exit(hand.access(chat))
    yield* door.pass
    yield* hand.ready(chat)
    const between = yield* hand.settled
    expect([between?.generation, yield* works(hand, 2)]).toEqual([2, ["work of 0"]])
    yield* write(hand, 0, 2, "newer work")
    yield* hand.outdated
    yield* hand.ready(chat)
    expect((yield* hand.settled)?.generation).toBe(3)
    expect(yield* works(hand, 3)).toEqual(["newer work"])
    expect(hand.destroyed.map((each) => each.generation)).toEqual([1, 2])
  }),
)

it.live(
  "a new machine that is lost during the move gives its place to another one, and the work still comes from the old one",
  () =>
    Effect.gen(function* () {
      const hand = yield* ReplacedHand.make({ chats: 1 })
      const chat = yield* chatOf(hand, 0)
      yield* write(hand, 0)
      const door = hand.stopAt("prepare")
      yield* hand.outdated
      yield* Effect.exit(hand.access(chat))
      yield* door.entered
      hand.gone.add(2)
      hand.silent.add(2)
      yield* door.loseAnswer
      yield* Effect.exit(
        hand.ren(Hands.Service.use((hands) => hands.access(chat, Seed.noOwnHand, { unreachable: true }))),
      )
      yield* hand.ready(chat)
      expect((yield* hand.settled)?.generation).toBe(3)
      expect([yield* works(hand, 3), yield* hand.worksOf]).toEqual([["work of 0"], [["moved"]]])
      expect(new Set(hand.destroyed.map((each) => each.generation))).toEqual(new Set([1, 2]))
    }),
)

it.live("the daily cleanup keeps an old machine that chats still need, and a shutdown destroys both", () =>
  Effect.gen(function* () {
    const hand = yield* ReplacedHand.make({ chats: 1 })
    const chat = yield* chatOf(hand, 0)
    yield* write(hand, 0)
    const door = hand.stopAt("pack")
    yield* hand.outdated
    yield* Effect.exit(hand.access(chat))
    yield* door.entered
    yield* hand.ren(Hands.Service.use((hands) => hands.cleanup))
    expect(hand.destroyed).toEqual([])
    yield* hand.ren(Hands.Service.use((hands) => hands.shutdown(chat.spaceId)))
    expect(new Set(hand.destroyed.map((each) => each.generation))).toEqual(new Set([1, 2]))
    yield* door.pass
    yield* sweep(hand)
    expect([yield* hand.waiting, yield* hand.worksOf]).toEqual([0, [["lost"]]])
  }),
)

it.live("a chat does not wait for ever when an older Ren forgot the old machine", () =>
  Effect.gen(function* () {
    const database = yield* Database.Service
    const hand = yield* ReplacedHand.make({ chats: 1 })
    const chat = yield* chatOf(hand, 0)
    yield* hand.ready(chat)
    yield* database.db
      .update(Database.Schema.session_hand)
      .set({ is_work_pending: true })
      .where(eq(Database.Schema.session_hand.session_id, chat.sessionId))
    expect((yield* Effect.flip(hand.access(chat)))._tag).toBe("Hands.Starting")
    yield* sweep(hand)
    yield* hand.ready(chat)
    expect(yield* hand.worksOf).toEqual([["lost"]])
  }),
)

it.live("a new machine that no egress serves gets no placeholder as if it were a key", () =>
  Effect.gen(function* () {
    const hand = yield* ReplacedHand.make({ chats: 1 })
    yield* write(hand, 0)
    yield* hand.outdated
    yield* hand.ready(yield* chatOf(hand, 0))
    yield* hand.settled
    expect(hand.prepared.map((body) => [body.includes("GIT_TERMINAL_PROMPT"), body.includes("ren:")])).toEqual([
      [true, false],
    ])
  }),
)

const broken = [
  { name: "an old executor that knows no move", generation: 1, calls: ["inspect", "pack"], isOld: true },
  { name: "an old executor that breaks", generation: 1, calls: ["pack"], isOld: false },
  { name: "a new executor that breaks", generation: 2, calls: ["unpack"], isOld: false },
] as const

for (const breaks of broken)
  it.live(`${breaks.name} keeps the work, and the chat goes on at once`, () =>
    Effect.gen(function* () {
      const hand = yield* ReplacedHand.make({ chats: 1, breaks })
      yield* write(hand, 0)
      yield* hand.outdated
      yield* hand.ready(yield* chatOf(hand, 0))
      yield* hand.settled
      expect([yield* hand.worksOf, hand.destroyed, yield* kept(hand)]).toEqual([[["kept"]], [], [1]])
    }),
  )

const leave = Effect.fnUntraced(function* (hand: Replaced, index: number) {
  const database = yield* Database.Service
  const chat = yield* chatOf(hand, index)
  const table = Database.Schema.session_hand
  yield* database.db
    .update(table)
    .set({ state: "leaving", reserved_until: new Date(Date.now() + 7 * 86_400_000) })
    .where(eq(table.session_id, chat.sessionId))
  yield* database.db
    .insert(table)
    .values({ id: SessionHand.ID.create(), session_id: chat.sessionId, placement: "none" })
})

it.live("the files that a chat left on a machine move with it, after the chats that work there", () =>
  Effect.gen(function* () {
    const hand = yield* ReplacedHand.make({ chats: 5 })
    yield* Effect.forEach(hand.chats, (_, index) => write(hand, index))
    yield* leave(hand, 0)
    const doors = [1, 2, 3, 4].map((nth) => hand.stopAt("pack", nth))
    yield* hand.outdated
    yield* Effect.exit(hand.access(yield* chatOf(hand, 1)))
    yield* Effect.forEach(doors, (door) => door.entered)
    expect(hand.seen.map((each) => each.sessionId)).not.toContain((yield* chatOf(hand, 0)).sessionId)
    yield* Effect.forEach(doors, (door) => door.pass)
    yield* hand.settled
    expect(yield* works(hand, 2)).toEqual(hand.chats.map((_, index) => `work of ${index}`))
    expect(yield* hand.worksOf).toEqual([[], ["moved"], ["moved"], ["moved"], ["moved"]])
  }),
)

it.live("a chat is told when the files that it left on a machine are lost with it", () =>
  Effect.gen(function* () {
    const database = yield* Database.Service
    const hand = yield* ReplacedHand.make({ chats: 2 })
    yield* write(hand, 0)
    yield* leave(hand, 0)
    hand.gone.add(1)
    yield* hand.outdated
    yield* hand.ready(yield* chatOf(hand, 1))
    yield* hand.settled
    const left = yield* chatOf(hand, 0)
    const notes = yield* database.db
      .select({ note: Database.Schema.session_note.note })
      .from(Database.Schema.session_note)
      .where(eq(Database.Schema.session_note.session_id, left.sessionId))
    expect(notes).toEqual([{ note: { type: "handReplaced", work: "lost", from: "Sandbox" } }])
  }),
)

it.live(
  "work that waits for a machine that Ren cannot make keeps the old one until its date, and the chat hears before it goes",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const { hand, chat } = yield* keptFirst()
      const waits = (date: string) => sql`update machine set phase = 'failed',
      kept = jsonb_set(jsonb_set(jsonb_set(kept, '{0,held}', '[]'), '{0,moving}', ${JSON.stringify([chat.sessionId])}::jsonb),
        '{0,until}', to_jsonb(${date}::text)) where kind = 'hand'`
      yield* sql`update session_hand set is_work_pending = true`
      yield* waits(new Date(Date.now() + 60_000).toISOString())
      yield* sweep(hand)
      yield* cleanup(hand)
      expect([yield* kept(hand), hand.destroyed, yield* hand.waiting]).toEqual([[1], [], 1])
      yield* waits("2020-01-01T00:00:00Z")
      yield* cleanup(hand)
      expect([yield* kept(hand), hand.destroyed]).toEqual([[1], []])
      yield* sweep(hand)
      expect([yield* kept(hand), yield* hand.waiting]).toEqual([[], 0])
      expect(hand.destroyed.map((each) => each.generation)).toEqual([1])
      expect((yield* hand.notesOf(chat)).filter((each) => each.type === "handReplaced")).toContainEqual(
        expect.objectContaining({ work: "lost", hasEnded: true }),
      )
    }),
)

it.live("work that waits for a new machine keeps the old one for no archived chat", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const { hand, chat } = yield* keptFirst()
    yield* sql`update machine set phase = 'failed',
      kept = jsonb_set(jsonb_set(kept, '{0,held}', '[]'), '{0,moving}', ${JSON.stringify([chat.sessionId])}::jsonb)
      where kind = 'hand'`
    yield* sql`update session_hand set is_work_pending = true`
    yield* sql`update agent_session set archived_at = now()`
    yield* sweep(hand)
    expect([yield* kept(hand), hand.destroyed.map((each) => each.generation)]).toEqual([[], [1]])
  }),
)

it.live("a chat that comes back gets the machine that still keeps its work, and not another one with room", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const { hand, chat } = yield* keptFirst()
    const [first] = yield* sql<{ id: string }>`select id from machine where kind = 'hand'`
    yield* sql`insert into machine (id, kind, provider, organization_id, space_id, template_id, target, created_at)
      select 'mch_other', kind, provider, organization_id, space_id, template_id, target, created_at - interval '1 day'
      from machine where kind = 'hand'`
    yield* sql`update session_hand set placement = 'none', template_id = null, machine_id = null, reserved_until = null`
    yield* sql`insert into session_move (id, session_id, from_hand_id, to_hand, files, asker)
      select 'smv_back', session_id, id, '{}', 'leave', '{}' from session_hand where session_id = ${chat.sessionId}`
    const reserve = Hands.Service.use((hands) => hands.reserve(SessionFiles.MoveID.make("smv_back"), hand.template))
    expect(Option.getOrNull(yield* hand.ren(reserve))).toBe(Machine.ID.make(first?.id ?? ""))
  }),
)

it.live("a retry that failed keeps the old machine for as long as the chat is told", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const { hand, chat } = yield* keptFirst()
    hand.silent.add(1)
    const soon = new Date(Date.now() + 60_000).toISOString()
    yield* sql`update machine set kept = jsonb_set(kept, '{0,until}', to_jsonb(${soon}::text)) where kind = 'hand'`
    expect(yield* retry(hand, 0)).toBe(true)
    yield* hand.ready(chat)
    yield* until(hand, (machine) => machine.kept.every((each) => each.moving.length === 0 && !each.beatAt))
    const keptUntil = Date.parse((yield* hand.machine)?.kept.at(0)?.until ?? "")
    expect((keptUntil - Date.now()) / 86_400_000).toBeCloseTo(7, 1)
    expect(yield* hand.worksOf).toEqual([["kept", "kept"]])
  }),
)

const keepsWork = (hand: Replaced, generation: number, chat: Replaced["chats"][number]) =>
  Effect.gen(function* () {
    hand.silent.add(generation)
    yield* hand.outdated
    yield* hand.ready(chat)
    yield* hand.settled
    expect(yield* kept(hand)).toContain(generation)
  })

it.live("two old machines that each kept a version of the work give both, also at the first try of each", () =>
  Effect.gen(function* () {
    const hand = yield* ReplacedHand.make({ chats: 1, limits: short })
    const chat = yield* chatOf(hand, 0)
    yield* write(hand, 0, 1, "version A")
    yield* keepsWork(hand, 1, chat)
    yield* write(hand, 0, 2, "version B")
    yield* keepsWork(hand, 2, chat)
    hand.silent.clear()
    for (const left of [1, 0]) {
      expect(yield* retry(hand, 0)).toBe(true)
      yield* hand.ready(chat)
      yield* until(hand, (machine) => machine.kept.length === left)
    }
    expect(yield* texts(hand, 3, chat.sessionId)).toEqual(["version A", "version B"])
    expect(new Set(hand.destroyed.map((each) => each.generation))).toEqual(new Set([1, 2]))
  }),
)

const loses = (hand: Replaced, generation: number, chat: Replaced["chats"][number]) =>
  Effect.gen(function* () {
    hand.gone.add(generation)
    hand.silent.add(generation)
    yield* Effect.exit(
      hand.ren(Hands.Service.use((hands) => hands.access(chat, Seed.noOwnHand, { unreachable: true }))),
    )
  })

const arrivedOn = (hand: Replaced, generation: number) =>
  works(hand, generation).pipe(
    Effect.repeat({ until: (found) => found.some(Boolean), schedule: Schedule.spaced("50 millis") }),
    Effect.timeout("20 seconds"),
  )

it.live("a chat whose work had arrived gets it again when the new machine is lost before the others were done", () =>
  Effect.gen(function* () {
    const hand = yield* ReplacedHand.make({ chats: 2 })
    yield* write(hand, 0)
    yield* write(hand, 1)
    const door = hand.stopAt("prepare", 2)
    yield* hand.outdated
    yield* Effect.exit(hand.access(yield* chatOf(hand, 0)))
    yield* door.entered
    yield* arrivedOn(hand, 2)
    yield* hand.worksOf.pipe(
      Effect.repeat({ until: (all) => all.flat().length === 1, schedule: Schedule.spaced("50 millis") }),
      Effect.timeout("20 seconds"),
    )
    yield* loses(hand, 2, yield* chatOf(hand, 0))
    yield* door.loseAnswer
    yield* Effect.forEach(hand.chats, hand.ready, { concurrency: 2 })
    expect((yield* hand.settled)?.generation).toBe(3)
    expect(yield* works(hand, 3)).toEqual(["work of 0", "work of 1"])
    expect(new Set(hand.destroyed.map((each) => each.generation))).toEqual(new Set([1, 2]))
  }),
)

it.live("an old machine stays when the new one is lost after a retry, while other work is still on it", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const hand = yield* ReplacedHand.make({ chats: 2, limits: short })
    yield* write(hand, 0)
    yield* write(hand, 1)
    yield* keepsWork(hand, 1, yield* chatOf(hand, 0))
    hand.silent.delete(1)
    const chat = yield* chatOf(hand, 0)
    expect(yield* retry(hand, 0)).toBe(true)
    yield* hand.ready(chat)
    expect(yield* works(hand, 2)).toEqual(["work of 0", null])
    const soon = new Date(Date.now() + 60_000).toISOString()
    yield* sql`update machine set kept = jsonb_set(kept, '{0,until}', to_jsonb(${soon}::text)) where kind = 'hand'`
    yield* loses(hand, 2, chat)
    const again = Date.parse((yield* hand.machine)?.kept.at(0)?.until ?? "")
    expect((again - Date.now()) / 86_400_000).toBeCloseTo(7, 1)
    yield* until(hand, (machine) => machine.generation === 3 && machine.phase === "ready")
    yield* sweep(hand)
    yield* hand.ready(chat)
    expect(yield* works(hand, 3)).toEqual(["work of 0", null])
    expect(yield* kept(hand)).toEqual([1])
  }),
)

const git = (directory: string, ...args: ReadonlyArray<string>) =>
  Effect.promise(async () => {
    const child = Bun.spawn(["git", "-c", "user.name=Ada", "-c", "user.email=ada@example.com", ...args], {
      cwd: directory,
      stdout: "ignore",
    })
    expect(await child.exited).toBe(0)
  })

it.live("an old machine stays while it has work that no pack can carry, and the chat is told which", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const hand = yield* ReplacedHand.make({ chats: 1 })
    const chat = yield* chatOf(hand, 0)
    const folder = dirname(yield* write(hand, 0))
    const notebook = join(folder, "a.nb")
    yield* Effect.promise(async () => {
      await writeFile(join(folder, ".gitattributes"), "*.nb filter=strip\n")
      await writeFile(notebook, "one\n")
    })
    yield* git(folder, "init", "--quiet")
    yield* git(folder, "config", "filter.strip.clean", "cat")
    yield* git(folder, "add", "--all")
    yield* git(folder, "commit", "--quiet", "--message", "first")
    yield* Effect.promise(() => writeFile(notebook, "edited\n"))
    yield* hand.outdated
    yield* hand.ready(chat)
    yield* hand.settled
    expect([yield* works(hand, 2), hand.destroyed, yield* kept(hand)]).toEqual([["work of 0"], [], [1]])
    const note = (yield* hand.notesOf(chat)).at(0)
    expect(note).toMatchObject({ type: "handReplaced", work: "moved", leftBehind: ["a.nb"] })
    yield* sweep(hand)
    yield* cleanup(hand)
    expect(yield* Effect.promise(() => Bun.file(notebook).text())).toBe("edited\n")
    expect(yield* retry(hand, 0)).toBe(true)
    yield* hand.ready(chat)
    yield* until(hand, (machine) => machine.kept.every((each) => each.moving.length === 0 && !each.beatAt))
    expect([hand.destroyed, yield* kept(hand), yield* texts(hand, 2, chat.sessionId)]).toEqual([[], [1], ["work of 0"]])
    yield* sql`update machine set kept = jsonb_set(kept, '{0,until}', '"2020-01-01T00:00:00Z"') where kind = 'hand'`
    yield* sweep(hand)
    expect(yield* kept(hand)).toEqual([])
    expect(
      (yield* hand.notesOf(chat)).filter((each) => each.type === "handReplaced" && each.work === "lost"),
    ).toHaveLength(1)
  }),
)

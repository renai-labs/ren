import { expect, test } from "bun:test"
import { Effect, Fiber, Latch, Predicate, Result } from "effect"
import { SqlClient, type SqlConnection, type SqlError } from "effect/sql"
import { CompareMachines } from "./lib/compare-machines.js"
import { Migration } from "./lib/migration.js"
import { ServerRequests } from "./lib/server-requests.js"

type Server = Readonly<Record<string, ServerRequests.Request>>

type Counters = Readonly<Record<ServerRequests.Counter, number>>

const statementsOf = (text: string) => text.split(";").filter((statement) => statement.trim().length > 0)

const all = (connection: SqlConnection.Connection, statements: ReadonlyArray<string>) =>
  Effect.forEach(statements, (statement) => connection.executeUnprepared(statement, [], undefined), { discard: true })

const problemOf = (result: Result.Result<void, SqlError.SqlError>) =>
  Result.isFailure(result) ? [`${result.failure.reason._tag}: ${String(result.failure.reason.cause)}`] : []

// oxlint-disable-next-line ren/no-comments -- The first server stops in its transaction after `paused` statements. Then the second one sends its whole request, until it is done or waits for a lock of the first. Then the first one goes on.
const race = Effect.fnUntraced(function* (
  sql: SqlClient.SqlClient,
  first: ServerRequests.Request,
  second: ServerRequests.Request,
  paused: number,
) {
  yield* all(yield* sql.reserve, statementsOf(ServerRequests.reset))
  const one = yield* sql.reserve
  const two = yield* sql.reserve
  yield* all(two, ["set application_name = 'second'"])
  yield* all(one, ["begin", ...first.statements.slice(0, paused)])
  const other = yield* all(two, ["begin", ...second.statements, "commit"]).pipe(
    Effect.onError(() => Effect.ignore(all(two, ["rollback"]))),
    Effect.result,
    Effect.forkChild({ startImmediately: true }),
  )
  yield* sql<{ readonly waits: boolean }>`
    select exists (select 1 from pg_stat_activity
      where datname = current_database() and application_name = 'second' and wait_event_type = 'Lock') as waits
  `.pipe(Effect.repeat({ until: (rows) => rows.at(0)?.waits === true || Predicate.isNotUndefined(other.pollUnsafe()) }))
  const ended = yield* all(one, [...first.statements.slice(paused), "commit"]).pipe(
    Effect.onError(() => Effect.ignore(all(one, ["rollback"]))),
    Effect.result,
  )
  const results = [ended, yield* Fiber.join(other)]
  const problems = yield* Effect.forEach(results, (result, index) => {
    const request = index === 0 ? first : second
    if (
      Result.isFailure(result) &&
      result.failure.reason._tag === "LockTimeoutError" &&
      (request === ServerRequests.newer.bindChat ||
        request === ServerRequests.newer.renewHands ||
        request === ServerRequests.newer.applyHand ||
        request === ServerRequests.newer.applyNoHand)
    ) {
      // oxlint-disable-next-line ren/no-comments -- Both transactions have ended, so the retry can take the entire batch now.
      return all(index === 0 ? one : two, ["begin", ...request.statements, "commit"]).pipe(Effect.as([]))
    }
    return Effect.succeed(problemOf(result))
  })
  yield* all(two, ["set application_name = ''"])
  return problems.flat()
}, Effect.scoped)

const expected = (first: ServerRequests.Request, second: ServerRequests.Request): Counters => {
  const total = (counter: ServerRequests.Counter) => (first.counts?.[counter] ?? 0) + (second.counts?.[counter] ?? 0)
  return {
    brain_failures: total("brain_failures"),
    brain_retries: total("brain_retries"),
    hand_failures: total("hand_failures"),
    hand_retries: total("hand_retries"),
  }
}

const lanes = 4

// oxlint-disable-next-line ren/no-comments -- Every request of one server with every request of the other, the first one stopped after each of its statements. Each lane has a database of its own.
const races = async (first: Server, second: Server) => {
  const pairs = Object.entries(first).flatMap((one) =>
    Object.entries(second).flatMap((two) => one[1].statements.map((_, index) => ({ one, two, paused: index + 1 }))),
  )
  const found = await Promise.all(
    Array.from({ length: lanes }, (_, lane) =>
      Migration.before("machine_reads", (run) =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient
          yield* all(yield* sql.reserve, statementsOf(ServerRequests.seed))
          yield* run
          yield* sql`select set_config('deadlock_timeout', '20ms', false)`
          return yield* Effect.forEach(
            pairs.filter((_, index) => index % lanes === lane),
            Effect.fnUntraced(function* (pair) {
              const problems = yield* race(sql, pair.one[1], pair.two[1], pair.paused)
              const counters = (yield* sql.unsafe<Counters>(ServerRequests.counters)).at(0)
              return {
                names: [pair.one[0], pair.two[0]],
                paused: pair.paused,
                isDeadlock: problems.some((problem) => problem.startsWith("DeadlockError")),
                problems,
                differences: yield* CompareMachines.run(sql),
                isWriteLost: !Bun.deepEquals({ ...counters }, expected(pair.one[1], pair.two[1])),
              }
            }),
          )
        }).pipe(Effect.scoped),
      ),
    ),
  )
  return found.flat()
}

// oxlint-disable-next-line ren/no-comments -- Two requests that take the lock of the same chat and of the same template or space in another order. They deadlock on every version; Postgres ends one of them, and its caller asks again.
const knownDeadlocks = [
  ["applyHand", "assignHand"],
  ["applyHand", "assignNewHand"],
  ["assignHand", "removeHeldHand"],
  ["assignNewHand", "removeHeldHand"],
  ["assignNewHand", "changeSpaceHand"],
].map((pair) => pair.join(" + "))

const pairOf = (race: Races[number]) => race.names.toSorted().join(" + ")

type Races = Awaited<ReturnType<typeof races>>

const check = (found: Races) => {
  expect(found.filter((race) => race.isDeadlock && !knownDeadlocks.includes(pairOf(race)))).toEqual([])
  expect(found.filter((race) => race.differences.length > 0)).toEqual([])
  expect(found.filter((race) => !race.isDeadlock && race.isWriteLost)).toEqual([])
  // oxlint-disable-next-line ren/no-comments -- A chat that is deleted cannot get a hand any more.
  expect(
    found.filter((race) => !race.isDeadlock && race.problems.length > 0 && !race.names.includes("deleteChat")),
  ).toEqual([])
}

test("the known deadlocks are the ones of two servers from before the reads", async () => {
  const named = (names: ReadonlyArray<string>) => (entry: readonly [string, unknown]) => names.includes(entry[0])
  const found = await races(
    Object.fromEntries(
      Object.entries(ServerRequests.older).filter(named(["applyHand", "removeHeldHand", "changeSpaceHand"])),
    ),
    Object.fromEntries(Object.entries(ServerRequests.older).filter(named(["assignHand", "assignNewHand"]))),
  )
  expect([...new Set(found.filter((race) => race.isDeadlock).map(pairOf))].toSorted()).toEqual(
    knownDeadlocks.toSorted(),
  )
}, 60_000)

test("a server from before the reads, stopped anywhere, and a new one: rows stay equal and no write is lost", async () => {
  check(await races(ServerRequests.older, ServerRequests.newer))
}, 300_000)

test("a new server, stopped anywhere, and one from before the reads: rows stay equal and no write is lost", async () => {
  check(await races(ServerRequests.newer, ServerRequests.older))
}, 300_000)

test("two new servers: rows stay equal and no write is lost", async () => {
  check(await races(ServerRequests.newer, ServerRequests.newer))
}, 300_000)

test("requests of both servers that meet inside one statement do not deadlock", async () => {
  const rounds = 400
  await Migration.before("machine_reads", (run) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      yield* all(yield* sql.reserve, [...statementsOf(ServerRequests.seed), ...statementsOf(ServerRequests.reset)])
      yield* run
      const problems = yield* Effect.forEach(
        Array.from({ length: rounds }).flatMap(() => ServerRequests.storm),
        (request) =>
          Effect.flatMap(sql.reserve, (connection) =>
            all(connection, ["begin", ...request.statements, "commit"]).pipe(
              Effect.onError(() => Effect.ignore(all(connection, ["rollback"]))),
            ),
          ).pipe(Effect.scoped, Effect.result, Effect.map(problemOf)),
        { concurrency: 8 },
      )
      expect(Object.entries(Object.groupBy(problems.flat(), (problem) => problem.slice(0, 60)))).toEqual([])
      expect(yield* CompareMachines.run(sql)).toEqual([])
      expect((yield* sql.unsafe<Counters>(ServerRequests.counters)).at(0)).toMatchObject({
        hand_failures: rounds,
        hand_retries: rounds,
      })
    }).pipe(Effect.scoped),
  )
}, 120_000)

// oxlint-disable-next-line ren/no-comments -- The request holds one table until the tenth try of the migration waits for it, then asks for a table that comes earlier in the migration. A migration that held that one while it waits would be in a deadlock with the request.
test("a request that crosses the tenth try of the migration ends neither of them", async () => {
  await Migration.before("machine_reads", (run) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const isHeld = yield* Latch.make()
      const waits = new Set<string>()
      const tenthTry = sql<{ readonly start: string }>`select waitstart::text as start from pg_locks
        where not granted and relation = 'session_hand'::regclass and waitstart is not null`.pipe(
        Effect.tap(Effect.forEach((row) => Effect.sync(() => waits.add(row.start)), { discard: true })),
        Effect.repeat({ until: () => waits.size === 10 }),
      )
      const request = sql.withTransaction(
        sql`lock table session_hand in row exclusive mode`.pipe(
          Effect.andThen(isHeld.open),
          Effect.andThen(tenthTry),
          Effect.andThen(sql`lock table machine in row exclusive mode`),
        ),
      )
      yield* Effect.all([request, isHeld.await.pipe(Effect.andThen(run))], { concurrency: 2 })
      expect(yield* sql`select to_regclass('space_hand_template_id_idx') is not null as migrated`).toEqual([
        { migrated: true },
      ])
    }),
  )
}, 40_000)

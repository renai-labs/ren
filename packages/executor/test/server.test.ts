import { expect } from "bun:test"
import { HandToken } from "@ren/hand-api/hand-token"
import { HandApi } from "@ren/hand-api/hand-api"
import { HandClient } from "@ren/hand-api/hand-client"
import { Signature } from "@ren/schema/signature"
import { Brain } from "@ren/schema/brain"
import { Machine } from "@ren/schema/machine"
import { SessionFiles } from "@ren/schema/session-files"
import { Deferred, Duration, Effect, Fiber, Option, Redacted, Stream } from "effect"
import { HttpClient, HttpClientRequest } from "effect/http"
import { TestClock } from "effect/testing"
import { join } from "node:path"
import { TestHand } from "./lib/test-hand.js"
import { Processes } from "./lib/process.js"
import { testEffect } from "./lib/effect.js"
import { TestServer } from "./lib/server.js"

const it = testEffect(TestServer.layer)

it.live("hello identifies the installed executor, dependencies and starter", () =>
  Effect.gen(function* () {
    const client = yield* TestServer.client()
    expect((yield* client["executor.hello"]()).version).toBe("installed-executor")
  }),
)

const encoder = new TextEncoder()
const decoder = new TextDecoder()

const refused = Effect.fnUntraced(function* () {
  const valid = yield* TestServer.token()
  const other = yield* Signature.generate("other")
  const impostor = yield* Signature.generate(TestHand.keys.publicKey.id)
  const claims = {
    machine: TestServer.machineId,
    brain: TestServer.brain,
    exp: Math.floor(Date.now() / 1000) + 600,
  }
  return [
    {
      name: "a key the executor does not know",
      authorization: `Bearer ${yield* HandToken.sign(other.privateKey, claims)}`,
    },
    {
      name: "a known key id signed by another key",
      authorization: `Bearer ${yield* HandToken.sign(impostor.privateKey, claims)}`,
    },
    {
      name: "another token type",
      authorization: `Bearer ${yield* Signature.sign(TestHand.keys.privateKey, { ...HandToken.oldPayload(claims), typ: "host" })}`,
    },
    {
      name: "a token for another machine",
      authorization: `Bearer ${yield* TestServer.token({ machineId: Machine.ID.create() })}`,
    },
    {
      name: "a token for another generation of the machine",
      authorization: `Bearer ${yield* TestServer.token({ generation: 2 })}`,
    },
    {
      name: "an expired token",
      authorization: `Bearer ${Redacted.value((yield* TestHand.access({ url: yield* TestHand.url, machineId: TestServer.machineId, brain: TestServer.brain, directory: TestServer.workspace, issuedAt: Date.now() - 3_600_000 })).token)}`,
    },
    { name: "another scheme", authorization: `Basic ${valid}` },
  ]
})

it.live("answers a bad token before it decodes the payload, and gives a client the typed UnauthorizedError", () =>
  Effect.gen(function* () {
    const http = yield* HttpClient.HttpClient
    const invalidSpawn = HttpClientRequest.post(`${yield* TestHand.url}${HandClient.path}`).pipe(
      HttpClientRequest.bodyText(
        `${JSON.stringify({ _tag: "Request", id: "1", tag: "process.spawn", payload: { command: 42 }, headers: [] })}\n`,
        "application/ndjson",
      ),
    )
    const answer = Effect.fnUntraced(function* (request: HttpClientRequest.HttpClientRequest) {
      const response = yield* http.execute(request)
      return { status: response.status, body: yield* response.text }
    })
    const unauthorized = {
      status: 401,
      body: JSON.stringify({ _tag: "UnauthorizedError", message: "Authentication required" }),
    }
    expect(yield* answer(invalidSpawn)).toEqual(unauthorized)
    expect(
      yield* answer(
        invalidSpawn.pipe(HttpClientRequest.bearerToken(yield* TestServer.token({ machineId: Machine.ID.create() }))),
      ),
    ).toEqual(unauthorized)
    expect(yield* answer(invalidSpawn.pipe(HttpClientRequest.bearerToken("not.a-token")))).toEqual(unauthorized)
    const decoded = yield* answer(invalidSpawn.pipe(HttpClientRequest.bearerToken(yield* TestServer.token())))
    expect(decoded.status).toBe(200)
    expect(decoded.body).toContain("Die")
    const foreign = yield* TestServer.connect(yield* TestServer.token({ machineId: Machine.ID.create() }))
    const empty = yield* TestServer.connect("")
    const errors = yield* Effect.forEach([foreign, empty], (api) =>
      Effect.all([
        api["files.stat"]({ path: "." }).pipe(Effect.flip),
        api["process.output"]({ id: HandApi.ProcessID.create() }).pipe(Stream.runDrain, Effect.flip),
      ]),
    )
    expect(errors.flat()).toEqual(
      Array(4).fill(expect.objectContaining({ _tag: "UnauthorizedError", message: "Authentication required" })),
    )
  }),
)

it.effect("only an expired hand token for this machine gets the executor clock in the 401", () =>
  Effect.gen(function* () {
    const claims = {
      machine: TestServer.machineId,
      generation: 1,
      brain: TestServer.brain,
      brainGeneration: 1,
      iat: 0,
      exp: 60,
    }
    const token = yield* HandToken.sign(TestHand.keys.privateKey, claims)
    const hello = TestServer.rpc("executor.hello", null)
    expect((yield* TestServer.post(hello, `Bearer ${token}`)).status).toBe(200)
    yield* TestClock.adjust(Duration.minutes(1))
    const expired = yield* TestServer.post(hello, `Bearer ${token}`)
    expect(expired.status).toBe(401)
    expect(expired.body).toBe(
      JSON.stringify({ _tag: "TokenExpiredError", message: "Access token expired", now: 60_000 }),
    )
    const foreign = yield* HandToken.sign(TestHand.keys.privateKey, { ...claims, generation: 2 })
    const invalid = yield* Signature.sign(TestHand.keys.privateKey, { ...HandToken.payload(claims), typ: "host" })
    const other = yield* Signature.generate(TestHand.keys.publicKey.id)
    const unsigned = yield* HandToken.sign(other.privateKey, claims)
    const refused = yield* TestServer.post(hello)
    expect(
      yield* Effect.forEach([foreign, invalid, unsigned], (value) => TestServer.post(hello, `Bearer ${value}`)),
    ).toEqual([refused, refused, refused])
  }),
)

it.live("streams a process's bytes until it exits", () =>
  Effect.gen(function* () {
    const api = yield* TestServer.client()
    const spawned = yield* api["process.spawn"]({
      command: "sh",
      arguments: ["-c", "printf '\\000\\377'; sleep 0.2; echo done"],
    })
    const events = yield* api["process.output"]({ id: spawned.id }).pipe(Stream.runCollect)
    expect(events.at(0)).toEqual({ type: "stdout", offset: 0, bytes: new Uint8Array([0, 255]) })
    expect(events.at(-1)).toEqual({ type: "exit", exitCode: 0, signal: null })
  }),
)

it.live("returns the declared errors", () =>
  Effect.gen(function* () {
    const api = yield* TestServer.client()
    const missing = yield* api["files.read"]({ path: "missing" }).pipe(Effect.flip)
    expect(missing._tag === "FileNotFoundError" && missing.path).toBe("missing")
    const failed = yield* api["process.spawn"]({ command: "ren-no-such-command", arguments: [] }).pipe(Effect.flip)
    expect(failed._tag).toBe("SpawnFailedError")
    const spawned = yield* api["process.spawn"]({ command: "sleep", arguments: ["5"] })
    const other = yield* TestServer.client({ brain: Brain.ID.create() })
    expect((yield* other["process.output"]({ id: spawned.id }).pipe(Stream.runDrain, Effect.flip))._tag).toBe(
      "ProcessNotFoundError",
    )
    expect(
      (yield* api["process.kill"]({ id: HandApi.ProcessID.create(), signal: "SIGTERM" }).pipe(Effect.flip))._tag,
    ).toBe("ProcessNotFoundError")
    yield* api["process.kill"]({ id: spawned.id, signal: "SIGKILL" })
    const large = yield* api["files.write"]({ path: "too-large.bin", bytes: new Uint8Array(9 * 1024 * 1024) }).pipe(
      Effect.flip,
    )
    expect(large._tag).toBe("FileTooLargeError")
    expect((yield* api["files.stat"]({ path: "." })).type).toBe("directory")
    expect(yield* Effect.promise(() => Bun.file(join(TestServer.workspace, "too-large.bin")).exists())).toBe(false)
  }),
)

it.live("refuses a token of another type, from an unknown key or scheme, and takes a lowercase bearer", () =>
  Effect.gen(function* () {
    const hello = TestServer.rpc("executor.hello", null)
    const statuses = yield* Effect.forEach(yield* refused(), (entry) =>
      Effect.map(TestServer.post(hello, entry.authorization), (answer) => ({
        name: entry.name,
        status: answer.status,
      })),
    )
    expect(statuses.filter((entry) => entry.status !== 401)).toEqual([])
    const valid = yield* TestServer.token()
    const lowercase = yield* TestServer.post(hello, `bearer ${valid}`)
    expect(lowercase.status).toBe(200)
    expect(lowercase.body).toContain(TestServer.machineId)
  }),
)

it.live("answers a token for another machine with 401 and starts no process", () =>
  Effect.gen(function* () {
    const marker = `ren-d4-${crypto.randomUUID()}`
    const spawn = TestServer.rpc("process.spawn", { command: "sh", arguments: ["-c", "sleep 30; true", marker] })
    const foreign = yield* TestServer.post(
      spawn,
      `Bearer ${yield* TestServer.token({ machineId: Machine.ID.create() })}`,
    )
    expect(foreign.status).toBe(401)
    expect(foreign.body).not.toContain("prc_")
    expect(Processes.matching(marker)).toEqual([])
    const control = yield* TestServer.post(spawn, `Bearer ${yield* TestServer.token()}`)
    expect(control.status).toBe(200)
    expect(Processes.matching(marker)).not.toEqual([])
    for (const pid of Processes.matching(marker)) process.kill(pid, "SIGKILL")
  }),
)

it.live("keeps a refused token out of its error", () =>
  Effect.gen(function* () {
    const hello = TestServer.rpc("executor.hello", null)
    const answers = yield* Effect.forEach(yield* refused(), (entry) =>
      Effect.map(TestServer.post(hello, entry.authorization), (answer) => ({
        authorization: entry.authorization,
        text: answer.body,
      })),
    )
    const leaked = answers.filter((answer) =>
      answer.authorization
        .split(/[ .]/)
        .filter((part) => part.length > 8)
        .some((part) => answer.text.includes(part)),
    )
    expect(leaked).toEqual([])
    const typed = yield* TestServer.connect("not.a-token").pipe(
      Effect.flatMap((api) => api["files.stat"]({ path: "." }).pipe(Effect.flip)),
    )
    expect(JSON.stringify(typed)).not.toContain("not.a-token")
  }),
)

it.live("refuses an Authorization header with no token, two tokens or 64 KiB of text, and keeps serving", () =>
  Effect.gen(function* () {
    const hello = TestServer.rpc("executor.hello", null)
    const valid = yield* TestServer.token()
    const statuses = yield* Effect.forEach(
      ["Bearer", "Bearer ", `Bearer ${valid} ${valid}`, `Bearer ${"a".repeat(64 * 1024)}`],
      (authorization) => Effect.map(TestServer.post(hello, authorization), (answer) => answer.status),
    )
    expect(statuses).toEqual([401, 401, 401, 431])
    expect((yield* TestServer.post(hello, `Bearer ${valid}`)).status).toBe(200)
  }),
)

it.effect("keeps streaming output to a reader whose token expires, and refuses that token afterwards", () =>
  Effect.gen(function* () {
    const expiring = yield* TestHand.access({
      url: yield* TestHand.url,
      machineId: TestServer.machineId,
      brain: TestServer.brain,
      directory: TestServer.workspace,
      issuedAt: 0,
      lifetimeMs: 60_000,
    })
    const reader = yield* TestServer.connect(Redacted.value(expiring.token))
    const writer = yield* TestServer.client()
    const spawned = yield* writer["process.spawn"]({ command: "cat", arguments: [], hasStdin: true })
    const first = yield* Deferred.make<void>()
    const events = yield* reader["process.output"]({ id: spawned.id }).pipe(
      Stream.tap((event) => (event.type === "stdout" ? Deferred.succeed(first, undefined) : Effect.void)),
      Stream.runCollect,
      Effect.forkScoped,
    )
    yield* writer["process.write"]({ id: spawned.id, data: encoder.encode("a"), end: false })
    yield* Deferred.await(first)
    yield* writer["process.heartbeat"]({ id: spawned.id }).pipe(
      Effect.andThen(TestClock.adjust(Duration.seconds(20))),
      Effect.repeat({ times: 5 }),
    )
    expect((yield* reader["files.stat"]({ path: "." }).pipe(Effect.flip))._tag).toBe("UnauthorizedError")
    yield* writer["process.write"]({ id: spawned.id, data: encoder.encode("b"), end: true })
    const all = [...(yield* Fiber.join(events))]
    expect(
      decoder.decode(
        new Uint8Array(Buffer.concat(all.flatMap((event) => (event.type === "stdout" ? [event.bytes] : [])))),
      ),
    ).toBe("ab")
    expect(all.at(-1)).toEqual({ type: "exit", exitCode: 0, signal: null })
  }),
)

it.live("answers a body that is not NDJSON with a defect, drops a cut-off body, and keeps serving", () =>
  Effect.gen(function* () {
    const bearer = `Bearer ${yield* TestServer.token()}`
    const garbage = yield* TestServer.post("this is not json\n", bearer)
    const cut = yield* TestServer.post(TestServer.rpc("executor.hello", null).slice(0, 30), bearer)
    expect(garbage.body).toContain("NdjsonDecodeError")
    expect(cut.body).toBe("")
    expect((yield* TestServer.post(TestServer.rpc("executor.hello", null), bearer)).status).toBe(200)
  }),
)

it.live(
  "answers 10 MiB of stdin to a process that never reads with StdinFullError at once, and a stop ends the process",
  () =>
    Effect.gen(function* () {
      const api = yield* TestServer.client()
      const spawned = yield* api["process.spawn"]({ command: "sleep", arguments: ["60"], hasStdin: true })
      const chunk = new Uint8Array(64 * 1024)
      const startedAt = Date.now()
      const writes = yield* Effect.forEach(
        Array.from({ length: 160 }),
        () => api["process.write"]({ id: spawned.id, data: chunk, end: false }).pipe(Effect.flip, Effect.option),
        { concurrency: 1 },
      )
      const accepted = writes.findIndex(Option.isSome)
      const failures = writes.slice(accepted).flatMap((failure) => (Option.isSome(failure) ? [failure.value] : []))
      expect(Date.now() - startedAt).toBeLessThan(5000)
      expect(accepted).toBeGreaterThanOrEqual(16)
      expect(accepted).toBeLessThanOrEqual(32)
      expect(failures).toHaveLength(160 - accepted)
      expect(failures.map((failure) => failure._tag)).toEqual(Array(160 - accepted).fill("StdinFullError"))
      expect(failures.some(HandClient.isNoAnswer)).toBe(false)
      yield* api["process.kill"]({ id: spawned.id, signal: "SIGKILL" })
      const events = yield* api["process.output"]({ id: spawned.id }).pipe(Stream.runCollect)
      expect(events.at(-1)).toEqual({ type: "exit", exitCode: null, signal: "SIGKILL" })
      expect((yield* api["files.stat"]({ path: "." })).type).toBe("directory")
    }),
)

// oxlint-disable-next-line ren/no-comments -- Each of these tests has a brain of its own, so a refusal does not reach the other tests.
const newToken = (
  brain: Brain.ID,
  claims: { readonly machine?: Machine.ID; readonly brainGeneration?: number; readonly iat?: number } = {},
) => {
  const now = Math.floor(Date.now() / 1000)
  return Signature.sign(TestHand.keys.privateKey, {
    typ: "hand",
    machine: TestServer.machineId,
    generation: 1,
    brain,
    brainGeneration: 1,
    iat: now,
    exp: now + 600,
    ...claims,
  })
}

const refuseToken = (claims: { readonly machine?: Machine.ID; readonly generation?: number } = {}) =>
  Signature.sign(TestHand.keys.privateKey, {
    typ: "executor-refuse",
    machine: TestServer.machineId,
    generation: 1,
    exp: Math.floor(Date.now() / 1000) + 300,
    ...claims,
  })

const statusOf = Effect.fnUntraced(function* (token: string) {
  return (yield* TestServer.post(TestServer.rpc("executor.hello", null), `Bearer ${token}`)).status
})

it.live("takes a token that names the machine by its new id, and only for this machine", () =>
  Effect.gen(function* () {
    const brain = Brain.ID.create()
    expect(yield* statusOf(yield* newToken(brain))).toBe(200)
    expect(yield* statusOf(yield* newToken(brain, { machine: Machine.ID.create() }))).toBe(401)
    const hello = yield* (yield* TestServer.client())["executor.hello"]()
    expect(hello).toMatchObject({
      machineId: TestServer.machineId,
      environmentId: HandToken.oldId(TestServer.machineId),
    })
  }),
)

it.live("a newer generation of a brain refuses the tokens of its older one", () =>
  Effect.gen(function* () {
    const brain = Brain.ID.create()
    const older = yield* newToken(brain, { brainGeneration: 1 })
    expect(yield* statusOf(older)).toBe(200)
    expect(yield* statusOf(yield* newToken(brain, { brainGeneration: 2 }))).toBe(200)
    expect(yield* statusOf(older)).toBe(401)
  }),
)

it.live("a refused brain loses its commands and its running calls, and its later tokens work", () =>
  Effect.gen(function* () {
    const brain = Brain.ID.create()
    const before = Math.floor(Date.now() / 1000)
    const old = yield* newToken(brain, { iat: before })
    const api = yield* TestServer.connect(old)
    const marker = `ren-refused-${crypto.randomUUID()}`
    const spawned = yield* api["process.spawn"]({
      command: "sh",
      arguments: ["-c", "echo started; sleep 60; true", marker],
    })
    const started = yield* Deferred.make<void>()
    const reader = yield* api["process.output"]({ id: spawned.id }).pipe(
      Stream.runForEach((event) => (event.type === "stdout" ? Deferred.succeed(started, undefined) : Effect.void)),
      Effect.exit,
      Effect.forkScoped,
    )
    yield* Deferred.await(started)
    const other = yield* (yield* TestServer.client())["process.spawn"]({ command: "sleep", arguments: ["60"] })
    const ren = yield* TestServer.connect(yield* refuseToken())
    yield* ren["executor.refuseBrain"]({ brain, before })
    expect(Processes.matching(marker)).toEqual([])
    expect(Processes.running(other.pid)).toBe(true)
    yield* Fiber.join(reader)
    expect(yield* statusOf(old)).toBe(401)
    expect(yield* statusOf(yield* TestServer.token({ brain }))).toBe(401)
    expect(yield* statusOf(yield* newToken(brain, { iat: before + 1 }))).toBe(200)
    yield* ren["executor.refuseBrain"]({ brain, before: before - 60 })
    expect(yield* statusOf(old)).toBe(401)
    yield* (yield* TestServer.client())["process.kill"]({ id: other.id, signal: "SIGKILL" })
  }),
)

it.live("a refusal that Ren sends again, or late, spares what the brain started with a newer token", () =>
  Effect.gen(function* () {
    const brain = Brain.ID.create()
    const before = Math.floor(Date.now() / 1000)
    const api = yield* TestServer.connect(yield* newToken(brain, { brainGeneration: 2, iat: before + 1 }))
    const spawned = yield* api["process.spawn"]({
      command: "sh",
      arguments: ["-c", "echo started; read line"],
      hasStdin: true,
    })
    const started = yield* Deferred.make<void>()
    const reader = yield* api["process.output"]({ id: spawned.id }).pipe(
      Stream.tap((event) => (event.type === "stdout" ? Deferred.succeed(started, undefined) : Effect.void)),
      Stream.runCollect,
      Effect.forkScoped,
    )
    yield* Deferred.await(started)
    const ren = yield* TestServer.connect(yield* refuseToken())
    yield* Effect.forEach([before, before, before - 60], (time) => ren["executor.refuseBrain"]({ brain, before: time }))
    expect(Processes.running(spawned.pid)).toBe(true)
    yield* api["process.write"]({ id: spawned.id, data: new Uint8Array([10]), end: true })
    expect((yield* Fiber.join(reader)).at(-1)).toEqual({ type: "exit", exitCode: 0, signal: null })
  }),
)

it.live("only an update token of this machine and generation updates it, and it does nothing else", () =>
  Effect.gen(function* () {
    const updateToken = (claims: { readonly machine?: Machine.ID; readonly generation?: number } = {}) =>
      Signature.sign(
        TestHand.keys.privateKey,
        HandToken.updatePayload({
          machine: TestServer.machineId,
          generation: 1,
          exp: Math.floor(Date.now() / 1000) + HandToken.lifetimeSeconds.update,
          ...claims,
        }),
      )
    const update = Effect.fnUntraced(function* (token: string) {
      const api = yield* TestServer.connect(token)
      return yield* api["executor.update"]({ parts: [], steps: [] }).pipe(Effect.flip)
    })
    const answers = yield* Effect.forEach(
      [
        yield* TestServer.token(),
        yield* refuseToken(),
        yield* updateToken({ machine: Machine.ID.create() }),
        yield* updateToken({ generation: 2 }),
        yield* updateToken(),
      ],
      update,
    )
    // oxlint-disable-next-line ren/no-comments -- This hand runs without a start script, so the call that got in is refused for that.
    expect(answers.map((error) => error._tag)).toEqual([...Array(4).fill("UnauthorizedError"), "UpdateFailedError"])
    const ren = yield* TestServer.connect(yield* updateToken())
    const others = [
      ren["executor.refuseBrain"]({ brain: TestServer.brain, before: 1 }),
      ren["files.stat"]({ path: "." }),
    ]
    expect((yield* Effect.forEach(others, (call) => call.pipe(Effect.flip))).map((error) => error._tag)).toEqual([
      "UnauthorizedError",
      "UnauthorizedError",
    ])
  }),
)

it.live("only a refuse token of this machine and generation refuses a brain, and it does nothing else", () =>
  Effect.gen(function* () {
    const brain = Brain.ID.create()
    const refuse = Effect.fnUntraced(function* (token: string) {
      const api = yield* TestServer.connect(token)
      return yield* api["executor.refuseBrain"]({ brain, before: 1 }).pipe(Effect.flip)
    })
    const refusals = yield* Effect.forEach(
      [
        yield* TestServer.token(),
        yield* newToken(brain),
        yield* refuseToken({ machine: Machine.ID.create() }),
        yield* refuseToken({ generation: 2 }),
      ],
      refuse,
    )
    expect(refusals.map((error) => error._tag)).toEqual(Array(4).fill("UnauthorizedError"))
    const ren = yield* TestServer.connect(yield* refuseToken())
    expect((yield* ren["files.stat"]({ path: "." }).pipe(Effect.flip))._tag).toBe("UnauthorizedError")
  }),
)

it.live("a chat's file that is on no remote goes over the Hand API to another folder", () =>
  Effect.gen(function* () {
    const storage = yield* Effect.acquireRelease(
      Effect.sync(() => {
        const kept: { pack: Uint8Array<ArrayBuffer> } = { pack: new Uint8Array() }
        return Bun.serve({
          port: 0,
          hostname: "127.0.0.1",
          fetch: async (request) => {
            if (request.method === "PUT") kept.pack = await request.bytes()
            return new Response(request.method === "PUT" ? null : kept.pack)
          },
        })
      }),
      (server) => Effect.promise(() => server.stop(true)),
    )
    const link = { url: `${storage.url.origin}/pack` }
    const client = yield* TestServer.client()
    expect((yield* client["executor.hello"]()).abilities).toContain("sessionFiles")
    const [from, to] = [join(TestServer.workspace, "from"), join(TestServer.workspace, "to")]
    yield* client["files.mkdir"]({ path: from })
    yield* client["files.write"]({ path: join(from, "notes.txt"), bytes: encoder.encode("unpushed\n") })
    const moveId = SessionFiles.MoveID.create()
    expect((yield* client["sessionFiles.inspect"]({ folder: from })).otherFiles).toBe(1)
    const packed = yield* client["sessionFiles.pack"]({ folder: from, link, maxBytes: 1_000_000, withinMs: 20_000 })
    yield* client["sessionFiles.prepare"]({ folder: to, moveId, repositories: packed.repositories })
    yield* client["sessionFiles.unpack"]({ folder: to, moveId, link, withinMs: 20_000 })
    expect(decoder.decode((yield* client["files.read"]({ path: join(to, "notes.txt") })).bytes)).toBe("unpushed\n")
  }),
)

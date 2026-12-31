import { describe, expect, setDefaultTimeout, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { SessionCatalog } from "@ren/schema/session/catalog"
import { SessionMessage } from "@ren/schema/session/message"
import { Shell } from "@ren/schema/shell"
import { Shared } from "@ren/brain/testing"
import { BrainTest } from "@ren/brain/testing/brain"
import { DateTime, Deferred, Effect, Fiber, Layer, Option, Predicate, Schedule, SubscriptionRef } from "effect"
import { FetchHttpClient } from "effect/http"
import { ChatSession } from "../src/chat-session.js"
import { ChatState } from "../src/chat-state.js"
import { Family } from "../src/family.js"
import { Outbox } from "../src/outbox.js"
import { ChatTest } from "./lib/chat.js"
import { Fixture } from "./lib/fixture.js"

setDefaultTimeout(60_000)

const stub = Shared.stub()

type Brain = Effect.Success<ReturnType<typeof BrainTest.make>>

const http = (brain: Brain) =>
  FetchHttpClient.layer.pipe(
    Layer.provide(
      Layer.succeed(
        FetchHttpClient.Fetch,
        Object.assign(
          (input: string | URL | Request, init?: RequestInit) => {
            const url = new URL(input instanceof Request ? input.url : String(input))
            return brain.chatFetch(`${url.pathname}${url.search}`, input instanceof Request ? input : (init ?? {}))
          },
          { preconnect: fetch.preconnect },
        ),
      ),
    ),
  )

const access = () =>
  Effect.sync(() => ({
    status: "ready" as const,
    url: "http://brain",
    token: "a-client-token",
    expiresAt: DateTime.makeUnsafe(Date.now() + 3_600_000),
  }))

const open = (brain: Brain) =>
  ChatSession.make({ sessionID: brain.id, access, sender: { userId: "user_1" } }).pipe(Effect.provide(http(brain)))

const answering = (brain: Brain, answer: (url: URL) => Response | undefined) =>
  FetchHttpClient.layer.pipe(
    Layer.provide(
      Layer.succeed(
        FetchHttpClient.Fetch,
        Object.assign(
          async (input: string | URL | Request, init?: RequestInit) => {
            const url = new URL(input instanceof Request ? input.url : String(input))
            return (
              answer(url) ??
              (await brain.chatFetch(`${url.pathname}${url.search}`, input instanceof Request ? input : (init ?? {})))
            )
          },
          { preconnect: fetch.preconnect },
        ),
      ),
    ),
  )

const settled = (sessionID: string) => (state: ChatState.State) =>
  ChatState.activity(state, sessionID) === "idle" &&
  ChatState.messages(state, sessionID).some((message) => message.type === "assistant") &&
  ChatState.pending(state, sessionID).length === 0

const shape = (messages: ReadonlyArray<ChatState.State["messages"][string][number]>) =>
  messages.map((message) => ({
    id: message.id,
    type: message.type,
    ...(message.type === "user" && { text: message.text, sender: message.sender }),
    ...(message.type === "assistant" && {
      content: message.content.map((part) =>
        part.type === "tool" ? { type: part.type, name: part.name, status: part.state.status } : part.text,
      ),
    }),
  }))

const counting = (brain: Brain, reads: Array<string>) =>
  FetchHttpClient.layer.pipe(
    Layer.provide(
      Layer.succeed(
        FetchHttpClient.Fetch,
        Object.assign(
          (input: string | URL | Request, init?: RequestInit) => {
            const url = new URL(input instanceof Request ? input.url : String(input))
            if (url.pathname.endsWith("/message")) reads.push(url.search)
            return brain.chatFetch(`${url.pathname}${url.search}`, input instanceof Request ? input : (init ?? {}))
          },
          { preconnect: fetch.preconnect },
        ),
      ),
    ),
  )

const tenTurns = (brain: Brain) =>
  Effect.gen(function* () {
    const first = yield* open(brain)
    yield* first.open(brain.id)
    yield* Effect.forEach(
      Array.from({ length: 10 }, (_, index) => index + 1),
      (turns) =>
        first
          .prompt({ text: stub.script().marker })
          .pipe(
            Effect.andThen(
              ChatTest.until(
                first.state,
                (state) =>
                  settled(brain.id)(state) &&
                  ChatState.messages(state, brain.id).filter((message) => message.type === "idle").length === turns,
              ),
            ),
          ),
      { discard: true },
    )
  })

test("a prompt shows at once, streams its turn, and the live transcript equals a fresh read", () =>
  ChatTest.live(
    Effect.gen(function* () {
      const brain = yield* BrainTest.make()
      yield* brain.start()
      const chat = yield* open(brain)
      yield* chat.open(brain.id)
      yield* ChatTest.until(chat.status, (status) => status === "connected")
      const held = stub.script({
        hold: true,
        reasoning: "thinking it over",
        tool: { name: "skill", input: { name: "missing" } },
      })
      const id = yield* chat.prompt({ text: `plan ${held.marker}` })
      expect(ChatState.messages(yield* SubscriptionRef.get(chat.state), brain.id).at(-1)).toMatchObject({
        id,
        type: "user",
        sender: { userId: "user_1" },
      })
      yield* Effect.promise(() => held.called())
      held.release()
      const done = yield* ChatTest.until(chat.state, settled(brain.id))
      expect(shape(ChatState.messages(done, brain.id)).map((message) => message.type)).toEqual([
        "user",
        "assistant",
        "assistant",
        "idle",
      ])
      const fresh = yield* open(brain)
      yield* fresh.open(brain.id)
      const read = yield* SubscriptionRef.get(fresh.state)
      expect(shape(ChatState.messages(done, brain.id))).toEqual(shape(ChatState.messages(read, brain.id)))
    }),
  ))

const logged = (brain: Brain, log: Array<string>) =>
  FetchHttpClient.layer.pipe(
    Layer.provide(
      Layer.succeed(
        FetchHttpClient.Fetch,
        Object.assign(
          (input: string | URL | Request, init?: RequestInit) => {
            const url = new URL(input instanceof Request ? input.url : String(input))
            log.push(`${url.origin} ${url.pathname}`)
            return brain.chatFetch(`${url.pathname}${url.search}`, input instanceof Request ? input : (init ?? {}))
          },
          { preconnect: fetch.preconnect },
        ),
      ),
    ),
  )

test("an unreadable live rename rereads the persisted title without another user action", () =>
  ChatTest.live(
    Effect.gen(function* () {
      const brain = yield* BrainTest.make({ unreadableEvent: "session.renamed" })
      yield* brain.start()
      const log: Array<string> = []
      const chat = yield* ChatSession.make({ sessionID: brain.id, access }).pipe(Effect.provide(logged(brain, log)))
      yield* chat.open(brain.id)
      yield* ChatTest.until(chat.status, (status) => status === "connected")
      yield* ChatTest.until(chat.state, (state) => Boolean(state.info[brain.id]))
      const streams = log.filter((path) => path.endsWith("/event")).length
      yield* brain.driver.rename(brain.id, "Recovered title")
      const recovered = yield* ChatTest.until(chat.state, (state) => state.info[brain.id]?.title === "Recovered title")
      expect(recovered.info[brain.id]?.title).toBe("Recovered title")
      expect(log.filter((path) => path.endsWith("/event"))).toHaveLength(streams)
    }),
  ))

test("while access is starting the history comes from Ren, a page that is too large is asked again smaller, and at ready the brain's history shows each message once (E108, E111)", () =>
  ChatTest.live(
    Effect.gen(function* () {
      const brain = yield* BrainTest.make()
      yield* brain.start()
      const first = yield* open(brain)
      yield* first.open(brain.id)
      yield* first.prompt({ text: stub.script().marker })
      const done = yield* ChatTest.until(first.state, settled(brain.id))
      const expected = ChatState.messages(done, brain.id).map((message) => message.id)
      const ready = { value: false }
      const limits: Array<number> = []
      const chat = yield* ChatSession.make({
        sessionID: brain.id,
        access: () =>
          Effect.sync(() =>
            ready.value
              ? {
                  status: "ready" as const,
                  url: "http://brain",
                  token: "a-client-token",
                  expiresAt: DateTime.makeUnsafe(Date.now() + 3_600_000),
                }
              : { status: "starting" as const, phase: "waking" },
          ),
        saved: (query) =>
          Effect.suspend(() => {
            limits.push(query.limit)
            if (query.limit > 5) return Effect.fail({ _tag: "TooLargeError", message: "The page is too large" })
            return brain.chat.session["session.messages"]({
              params: { sessionID: brain.id },
              query: { limit: query.limit },
            })
          }),
        sender: { userId: "user_1" },
      }).pipe(Effect.provide(http(brain)))
      yield* chat.open(brain.id).pipe(Effect.forkChild)
      expect(yield* ChatTest.until(chat.boot, (boot) => boot._tag === "Starting")).toEqual({
        _tag: "Starting",
        phase: "waking",
        since: expect.any(Number),
      })
      const saved = yield* ChatTest.until(chat.state, (state) => ChatState.messages(state, brain.id).length > 0)
      expect(limits).toEqual([20, 5])
      expect(ChatState.messages(saved, brain.id).map((message) => message.id)).toEqual(expected)
      ready.value = true
      yield* ChatTest.until(chat.status, (status) => status === "connected")
      expect(yield* SubscriptionRef.get(chat.boot)).toEqual({ _tag: "Ready" })
      const live = yield* ChatTest.until(chat.state, settled(brain.id))
      expect(ChatState.messages(live, brain.id).map((message) => message.id)).toEqual(expected)
    }),
  ))

test("the boot is Checking until Ren answers access, then Starting", () =>
  ChatTest.live(
    Effect.gen(function* () {
      const brain = yield* BrainTest.make()
      const answer = yield* Deferred.make<{ readonly status: "starting"; readonly phase: string }>()
      const chat = yield* ChatSession.make({
        sessionID: brain.id,
        access: () => Deferred.await(answer),
      }).pipe(Effect.provide(http(brain)))
      expect(yield* SubscriptionRef.get(chat.boot)).toEqual({ _tag: "Checking" })
      yield* chat.open(brain.id).pipe(Effect.forkChild)
      expect(yield* SubscriptionRef.get(chat.boot)).toEqual({ _tag: "Checking" })
      yield* Deferred.succeed(answer, { status: "starting" as const, phase: "waking" })
      expect(yield* ChatTest.until(chat.boot, (boot) => boot._tag === "Starting")).toEqual({
        _tag: "Starting",
        phase: "waking",
        since: expect.any(Number),
      })
    }),
  ))

test("a saved page that holds only the newest messages makes the brain's read stop at its oldest message, and messages a prompt put in the chat before its first read do not make it walk the whole history either (#253)", () =>
  ChatTest.live(
    Effect.gen(function* () {
      const brain = yield* BrainTest.make()
      yield* brain.start()
      yield* tenTurns(brain)
      const all = (yield* brain.chat.session["session.messages"]({
        params: { sessionID: brain.id },
        query: { limit: 200 },
      })).items.length
      const ready = { value: false }
      const reads: Array<string> = []
      const chat = yield* ChatSession.make({
        sessionID: brain.id,
        access: () =>
          Effect.sync(() =>
            ready.value
              ? {
                  status: "ready" as const,
                  url: "http://brain",
                  token: "a-client-token",
                  expiresAt: DateTime.makeUnsafe(Date.now() + 3_600_000),
                }
              : { status: "starting" as const, phase: "waking" },
          ),
        saved: (query) =>
          brain.chat.session["session.messages"]({ params: { sessionID: brain.id }, query: { limit: query.limit } }),
        sender: { userId: "user_1" },
      }).pipe(Effect.provide(counting(brain, reads)))
      yield* chat.open(brain.id).pipe(Effect.forkChild)
      const saved = yield* ChatTest.until(chat.state, (state) => ChatState.messages(state, brain.id).length > 0)
      const shown = ChatState.messages(saved, brain.id).map((message) => message.id)
      ready.value = true
      yield* ChatTest.until(chat.status, (status) => status === "connected")
      const live = yield* ChatTest.until(chat.state, (state) => ChatState.more(state, brain.id))
      expect(all).toBeGreaterThan(shown.length)
      const loaded = ChatState.messages(live, brain.id).map((message) => message.id)
      expect(shown.filter((id) => !loaded.includes(id))).toEqual([])
      expect(loaded.length).toBeLessThan(all)
      expect(reads.filter((search) => search.includes("cursor=")).length).toBeLessThanOrEqual(1)
      const handed: Array<string> = []
      const handoff = yield* ChatSession.make({
        sessionID: brain.id,
        access,
        handoff: { id: SessionMessage.ID.create(), text: stub.script().marker },
        sender: { userId: "user_1" },
      }).pipe(Effect.provide(counting(brain, handed)))
      yield* handoff.open(brain.id)
      yield* ChatTest.until(handoff.state, settled(brain.id))
      expect(handed.filter((search) => search.includes("cursor="))).toEqual([])
      expect(ChatState.more(yield* SubscriptionRef.get(handoff.state), brain.id)).toBe(true)
    }),
  ))

test("a chat in the device cache paints before Ren gives access, the brain's read replaces it with each message once, and the cache gets the live turns (#254)", () =>
  ChatTest.live(
    Effect.gen(function* () {
      const brain = yield* BrainTest.make()
      yield* brain.start()
      const first = yield* open(brain)
      yield* first.open(brain.id)
      yield* first.prompt({ text: stub.script().marker })
      const done = yield* ChatTest.until(first.state, settled(brain.id))
      const expected = ChatState.messages(done, brain.id).map((message) => message.id)
      const cached = ChatState.messages(done, brain.id).slice(1)
      const ready = { value: false }
      const written = yield* Deferred.make<ReadonlyArray<string>>()
      const chat = yield* ChatSession.make({
        sessionID: brain.id,
        access: () =>
          Effect.sync(() =>
            ready.value
              ? {
                  status: "ready" as const,
                  url: "http://brain",
                  token: "a-client-token",
                  expiresAt: DateTime.makeUnsafe(Date.now() + 3_600_000),
                }
              : { status: "starting" as const, phase: "waking" },
          ),
        cache: {
          read: Effect.succeed(cached),
          write: (messages) =>
            Deferred.succeed(
              written,
              messages.map((message) => message.id),
            ).pipe(Effect.asVoid),
        },
        sender: { userId: "user_1" },
      }).pipe(Effect.provide(http(brain)))
      yield* chat.open(brain.id).pipe(Effect.forkChild)
      const shown = yield* ChatTest.until(chat.state, (state) => ChatState.messages(state, brain.id).length > 0)
      expect(ChatState.messages(shown, brain.id).map((message) => message.id)).toEqual(
        cached.map((message) => message.id),
      )
      ready.value = true
      const live = yield* ChatTest.until(
        chat.state,
        (state) => ChatState.messages(state, brain.id).length === expected.length && !state.partial.has(brain.id),
      )
      expect(ChatState.messages(live, brain.id).map((message) => message.id)).toEqual(expected)
      expect(yield* Deferred.await(written)).toEqual(expected)
    }),
  ))

test("after the whole history is loaded, a re-read on reconnect reads only the newest page and keeps the older messages", () =>
  ChatTest.live(
    Effect.gen(function* () {
      const brain = yield* BrainTest.make()
      yield* brain.start()
      yield* tenTurns(brain)
      const reads: Array<string> = []
      const chat = yield* ChatSession.make({ sessionID: brain.id, access, sender: { userId: "user_1" } }).pipe(
        Effect.provide(counting(brain, reads)),
      )
      yield* chat.open(brain.id)
      yield* ChatTest.until(chat.status, (status) => status === "connected")
      yield* chat.loadMore(brain.id, true)
      const loaded = ChatState.messages(yield* SubscriptionRef.get(chat.state), brain.id).map((message) => message.id)
      expect(ChatState.more(yield* SubscriptionRef.get(chat.state), brain.id)).toBe(false)
      reads.length = 0
      yield* chat.resync("a test reconnect")
      yield* ChatTest.until(chat.status, (status) => status === "reconnecting")
      yield* ChatTest.until(chat.status, (status) => status === "connected")
      yield* Effect.sleep("500 millis")
      expect(reads).toEqual(["?limit=20"])
      expect(ChatState.messages(yield* SubscriptionRef.get(chat.state), brain.id).map((message) => message.id)).toEqual(
        loaded,
      )
    }),
  ))

test("a message sent while access is starting outlives a rebuilt runtime and is sent once after ready with its id; one the brain already accepted is not sent twice (E118)", () =>
  ChatTest.live(
    Effect.gen(function* () {
      const brain = yield* BrainTest.make()
      yield* brain.start()
      const stored: { items: ReadonlyArray<Outbox.Kept> } = { items: [] }
      const ready = { value: false }
      const make = ChatSession.make({
        sessionID: brain.id,
        access: () =>
          Effect.sync(() =>
            ready.value
              ? {
                  status: "ready" as const,
                  url: "http://brain",
                  token: "a-client-token",
                  expiresAt: DateTime.makeUnsafe(Date.now() + 3_600_000),
                }
              : { status: "starting" as const, phase: "waking" },
          ),
        outbox: {
          load: Effect.sync(() => stored.items),
          keep: (items) => Effect.sync(() => void (stored.items = items)),
        },
        sender: { userId: "user_1" },
      }).pipe(Effect.provide(http(brain)))
      const script = stub.script()
      yield* Effect.scoped(
        Effect.gen(function* () {
          const chat = yield* make
          yield* chat.prompt({ text: script.marker }).pipe(Effect.forkChild)
          yield* Effect.sync(() => stored.items.length).pipe(
            Effect.repeat({ until: (count) => count === 1, schedule: Schedule.spaced("10 millis") }),
          )
        }),
      )
      const id = stored.items.at(0)?.id
      ready.value = true
      const sent = (state: ChatState.State) =>
        ChatState.messages(state, brain.id).filter((message) => message.id === id)
      const reloaded = yield* make
      yield* reloaded.open(brain.id)
      yield* Effect.promise(() => script.called())
      expect(sent(yield* ChatTest.until(reloaded.state, settled(brain.id)))).toHaveLength(1)
      yield* Effect.sync(() => stored.items.length).pipe(
        Effect.repeat({ until: (count) => count === 0, schedule: Schedule.spaced("10 millis") }),
      )
      stored.items = [{ id: SessionMessage.ID.make(id ?? ""), text: script.marker, delivery: "steer" }]
      const again = yield* make
      yield* again.open(brain.id)
      yield* Effect.sync(() => stored.items.length).pipe(
        Effect.repeat({ until: (count) => count === 0, schedule: Schedule.spaced("10 millis") }),
      )
      expect(sent(yield* SubscriptionRef.get(again.state))).toHaveLength(1)
      expect(script.calls.filter((call) => call.kind === "turn")).toHaveLength(1)
    }),
  ))

test("a question whose turn stopped shows as expired, and answering it sends one message that quotes the question (E129)", () =>
  ChatTest.live(
    Effect.gen(function* () {
      const brain = yield* BrainTest.make()
      yield* brain.start()
      const chat = yield* open(brain)
      yield* chat.open(brain.id)
      yield* ChatTest.until(chat.status, (status) => status === "connected")
      const asking = stub.script({
        tool: {
          name: "question",
          input: {
            questions: [
              { question: "Which colour?", header: "Colour", options: [{ label: "Blue", description: "b" }] },
            ],
          },
        },
      })
      yield* chat.prompt({ text: asking.marker })
      const asked = yield* ChatTest.until(chat.state, (state) => (state.forms[brain.id] ?? []).length > 0)
      const form = asked.forms[brain.id]?.at(0)
      if (!form) return yield* Effect.die(new Error("No question"))
      yield* brain.driver.interrupt(brain.id)
      yield* ChatTest.until(chat.state, (state) =>
        ChatState.expiredForms(state, brain.id).some((each) => each.id === form.id),
      )
      const field = form.fields[0]
      const answer = stub.script()
      yield* chat.replyForm(brain.id, form.id, { [field.key]: `Blue ${answer.marker}` })
      const call = yield* Effect.promise(() => answer.called())
      expect(call.text).toContain("Which colour?")
      expect(call.text).toContain("Blue")
      const state = yield* SubscriptionRef.get(chat.state)
      expect(ChatState.expiredForms(state, brain.id)).toEqual([])
      expect(
        ChatState.messages(state, brain.id).filter(
          (message) => message.type === "user" && message.text.includes("Which colour?"),
        ),
      ).toHaveLength(1)
    }),
  ))

test("typing while the connection is parked asks Ren for access once, which wakes the brain, and not again right after (E130)", () =>
  ChatTest.live(
    Effect.gen(function* () {
      const brain = yield* BrainTest.make({ vars: { CHAT_IDLE_MS: "300", CHAT_HEARTBEAT_MS: "50" } })
      yield* brain.start()
      const accessed = { count: 0 }
      const chat = yield* ChatSession.make({
        sessionID: brain.id,
        access: () =>
          Effect.sync(() => {
            accessed.count++
            return {
              status: "ready" as const,
              url: "http://brain",
              token: "a-client-token",
              expiresAt: DateTime.makeUnsafe(Date.now() + 3_600_000),
            }
          }),
        sender: { userId: "user_1" },
      }).pipe(Effect.provide(http(brain)))
      yield* chat.open(brain.id)
      yield* ChatTest.until(chat.status, (status) => status === "parked")
      const parked = accessed.count
      yield* chat.typing
      yield* chat.typing
      yield* Effect.sync(() => accessed.count).pipe(
        Effect.repeat({ until: (count) => count > parked, schedule: Schedule.spaced("10 millis") }),
      )
      yield* chat.typing
      expect(accessed.count).toBe(parked + 1)
    }),
  ))

test("a chat restored while its event stream is open shows each restored message once and adds no other chat", () =>
  ChatTest.live(
    Effect.gen(function* () {
      const folder = yield* Effect.acquireRelease(
        Effect.promise(() => mkdtemp(join(tmpdir(), "ren-chat-restore-"))),
        (path) => Effect.promise(() => rm(path, { recursive: true, force: true })),
      )
      const source = yield* BrainTest.make({ database: join(folder, "source.db") })
      yield* source.start()
      yield* source.send(stub.script().marker)
      yield* source.driver.wait(source.id)
      const target = yield* BrainTest.make({ id: source.id, database: join(folder, "target.db") })
      const chat = yield* open(target)
      yield* chat.open(target.id).pipe(Effect.ignore)
      yield* ChatTest.until(chat.status, (status) => status === "connected")
      yield* target.driver.copy({ database: join(folder, "source.db"), id: source.id })
      const expected = (yield* target.chat.session["session.messages"]({
        params: { sessionID: target.id },
        query: { limit: 200 },
      })).items
        .map((message) => message.id)
        .toReversed()
      yield* chat.resync("The chat was restored")
      const restored = yield* ChatTest.until(
        chat.state,
        (state) => ChatState.messages(state, target.id).length >= expected.length,
      )
      expect(ChatState.messages(restored, target.id).map((message) => message.id)).toEqual(expected)
      expect(Object.keys(restored.info)).toEqual([target.id])
    }),
  ))

test("after the connection parks, a history read asks for access before any request to the old URL", () =>
  ChatTest.live(
    Effect.gen(function* () {
      const brain = yield* BrainTest.make({ vars: { CHAT_IDLE_MS: "300", CHAT_HEARTBEAT_MS: "50" } })
      yield* brain.start()
      const log: Array<string> = []
      const chat = yield* ChatSession.make({
        sessionID: brain.id,
        access: () =>
          Effect.sync(() => {
            log.push("access")
            return {
              status: "ready" as const,
              url: "http://brain",
              token: "a-client-token",
              expiresAt: DateTime.makeUnsafe(Date.now() + 3_600_000),
            }
          }),
        sender: { userId: "user_1" },
      }).pipe(Effect.provide(logged(brain, log)))
      yield* chat.open(brain.id)
      yield* ChatTest.until(chat.status, (status) => status === "parked")
      const parked = log.length
      yield* chat.open(brain.id)
      expect(log.slice(parked).at(0)).toBe("access")
    }),
  ))

test("after a request to the brain gets no answer, or the sandbox proxy answers 502 for a gone sandbox, the next access says the brain is unreachable, and the one after does not", () =>
  ChatTest.live(
    Effect.gen(function* () {
      const brain = yield* BrainTest.make()
      yield* brain.start()
      yield* Effect.forEach(
        [
          () => Promise.reject(new TypeError("fetch failed")),
          () =>
            Promise.resolve(
              Response.json({ sandboxId: "gone", message: "The sandbox was not found", code: 502 }, { status: 502 }),
            ),
        ],
        (failure) =>
          Effect.gen(function* () {
            const down = { value: true }
            const asked: Array<boolean> = []
            const fetching = FetchHttpClient.layer.pipe(
              Layer.provide(
                Layer.succeed(
                  FetchHttpClient.Fetch,
                  Object.assign(
                    (input: string | URL | Request, init?: RequestInit) => {
                      if (down.value) return failure()
                      const url = new URL(input instanceof Request ? input.url : String(input))
                      return brain.chatFetch(
                        `${url.pathname}${url.search}`,
                        input instanceof Request ? input : (init ?? {}),
                      )
                    },
                    { preconnect: fetch.preconnect },
                  ),
                ),
              ),
            )
            const chat = yield* ChatSession.make({
              sessionID: brain.id,
              access: (input) =>
                Effect.sync(() => {
                  asked.push(input.unreachable)
                  return {
                    status: "ready" as const,
                    url: "http://brain",
                    token: "a-client-token",
                    expiresAt: DateTime.makeUnsafe(Date.now() + 30_000),
                  }
                }),
              connection: { reconnectDelay: 60_000 },
            }).pipe(Effect.provide(fetching))
            yield* chat.open(brain.id).pipe(Effect.ignore)
            down.value = false
            yield* chat.open(brain.id)
            expect([asked[0], asked.includes(true), asked.at(-1)]).toEqual([false, true, false])
          }).pipe(Effect.scoped),
        { discard: true },
      )
    }),
  ))

test("a brain URL that takes no connection, as a paused sandbox, makes the next access ask Ren to check the sandbox, and the chat connects once it wakes (#196)", () =>
  ChatTest.live(
    Effect.gen(function* () {
      const brain = yield* BrainTest.make()
      yield* brain.start()
      const paused = { value: true }
      const asked: Array<boolean> = []
      const fetching = FetchHttpClient.layer.pipe(
        Layer.provide(
          Layer.succeed(
            FetchHttpClient.Fetch,
            Object.assign(
              (input: string | URL | Request, init?: RequestInit) => {
                const url = new URL(input instanceof Request ? input.url : String(input))
                const signal = input instanceof Request ? input.signal : init?.signal
                if (paused.value)
                  return new Promise<Response>((_resolve, reject) =>
                    signal?.addEventListener("abort", () =>
                      reject(new DOMException("The request was aborted", "AbortError")),
                    ),
                  )
                return brain.chatFetch(`${url.pathname}${url.search}`, input instanceof Request ? input : (init ?? {}))
              },
              { preconnect: fetch.preconnect },
            ),
          ),
        ),
      )
      const chat = yield* ChatSession.make({
        sessionID: brain.id,
        access: (input) =>
          Effect.sync(() => {
            asked.push(input.unreachable)
            if (input.unreachable) paused.value = false
            return {
              status: "ready" as const,
              url: "http://brain",
              token: "a-client-token",
              expiresAt: DateTime.makeUnsafe(Date.now() + 3_600_000),
            }
          }),
        connection: { connectTimeout: "100 millis", reconnectDelay: 10 },
      }).pipe(Effect.provide(fetching))
      yield* ChatTest.until(chat.status, (status) => status === "connected")
      expect(asked).toContain(true)
      expect(asked.at(-1)).toBe(true)
    }),
  ))

test("a prompt that Ren cannot give access for stays in the chat as unsent, and retrying it sends it once with its id (E126)", () =>
  ChatTest.live(
    Effect.gen(function* () {
      const brain = yield* BrainTest.make()
      yield* brain.start()
      const reachable = { value: false }
      const script = stub.script()
      const chat = yield* ChatSession.make({
        sessionID: brain.id,
        access: () => (reachable.value ? access() : Effect.fail(new Error("Ren is unreachable"))),
        connection: { reconnectDelay: 60_000 },
      }).pipe(Effect.provide(http(brain)))
      const failed = yield* chat.prompt({ text: script.marker }).pipe(Effect.flip)
      expect(failed._tag).toBe("ChatSession.AccessFailed")
      const unsent = yield* SubscriptionRef.get(chat.state)
      const id = ChatState.messages(unsent, brain.id).at(0)?.id ?? ""
      expect(ChatState.messages(unsent, brain.id)).toMatchObject([{ text: script.marker }])
      expect(unsent.outbox.size).toBe(1)
      expect(ChatState.pendingStatus(unsent, brain.id, id)).toBe("unsent")
      reachable.value = true
      yield* chat.retryMessage(SessionMessage.ID.make(id))
      const retried = yield* SubscriptionRef.get(chat.state)
      expect(ChatState.pendingStatus(retried, brain.id, id)).not.toBe("unsent")
      yield* chat.open(brain.id)
      yield* Effect.promise(() => script.called())
      const done = yield* ChatTest.until(chat.state, settled(brain.id))
      expect(ChatState.messages(done, brain.id).filter((message) => message.id === id)).toHaveLength(1)
      expect(script.calls.filter((call) => call.kind === "turn")).toHaveLength(1)
    }),
  ))

test("removing an unsent prompt takes it out of the chat and returns what it held, and a retry sends every unsent prompt in order, even one retried while Ren was unreachable (E126)", () =>
  ChatTest.live(
    Effect.gen(function* () {
      const brain = yield* BrainTest.make()
      yield* brain.start()
      const reachable = { value: false }
      const first = stub.script()
      const second = stub.script()
      const chat = yield* ChatSession.make({
        sessionID: brain.id,
        access: () => (reachable.value ? access() : Effect.fail(new Error("Ren is unreachable"))),
        connection: { reconnectDelay: 60_000 },
      }).pipe(Effect.provide(http(brain)))
      const one = SessionMessage.ID.create()
      const two = SessionMessage.ID.create()
      const three = SessionMessage.ID.create()
      yield* chat.prompt({ id: one, text: first.marker }).pipe(Effect.flip)
      yield* chat.prompt({ id: two, text: "drop me" }).pipe(Effect.flip)
      yield* chat.prompt({ id: three, text: second.marker }).pipe(Effect.flip)
      const removed = yield* chat.removeMessage(two)
      expect(removed).toMatchObject({ id: two, text: "drop me" })
      const left = yield* SubscriptionRef.get(chat.state)
      expect(ChatState.messages(left, brain.id).map((message) => message.id)).toEqual([one, three])
      expect(left.stalled.has(two)).toBe(false)
      yield* chat.retryMessage(one)
      reachable.value = true
      yield* chat.retryUnsent
      yield* chat.open(brain.id)
      yield* ChatTest.until(chat.state, (state) => ChatState.pending(state, brain.id).length === 0)
      const ids = ChatState.messages(yield* SubscriptionRef.get(chat.state), brain.id)
        .filter((message) => message.type === "user")
        .map((message) => message.id)
      expect(ids).toEqual([one, three])
    }),
  ))

test("the chat parks when the brain ends an idle stream, and a prompt wakes it", () =>
  ChatTest.live(
    Effect.gen(function* () {
      const brain = yield* BrainTest.make({ vars: { CHAT_IDLE_MS: "300", CHAT_HEARTBEAT_MS: "50" } })
      yield* brain.start()
      const chat = yield* open(brain)
      yield* chat.open(brain.id)
      yield* ChatTest.until(chat.status, (status) => status === "parked")
      yield* chat.prompt({ text: stub.script({ reply: "awake again" }).marker })
      yield* ChatTest.until(chat.status, (status) => status === "connected")
      const done = yield* ChatTest.until(chat.state, settled(brain.id))
      expect(ChatState.messages(done, brain.id).find((message) => message.type === "assistant")).toMatchObject({
        content: [{ type: "text", text: "awake again" }],
      })
    }),
  ))

test.each([
  ["space was shut down", { status: "stopped" as const }, "Stopped"],
  ["start failed", { status: "failed" as const, reason: "no capacity" }, "Failed"],
] as const)("a prompt to a chat whose %s starts it again once, then is delivered", (_name, blocked, boot) =>
  ChatTest.live(
    Effect.gen(function* () {
      const brain = yield* BrainTest.make()
      yield* brain.start()
      const space = { blocked: true, restarts: 0 }
      const chat = yield* ChatSession.make({
        sessionID: brain.id,
        access: () => (space.blocked ? Effect.succeed(blocked) : access()),
        restart: Effect.sync(() => {
          space.restarts += 1
          space.blocked = false
        }),
        sender: { userId: "user_1" },
      }).pipe(Effect.provide(http(brain)))
      yield* chat.open(brain.id).pipe(Effect.ignore)
      expect((yield* SubscriptionRef.get(chat.boot))._tag).toBe(boot)
      yield* chat.prompt({ text: stub.script({ reply: "started again" }).marker })
      const done = yield* ChatTest.until(chat.state, settled(brain.id))
      expect([
        space.restarts,
        ChatState.messages(done, brain.id).find((message) => message.type === "assistant"),
      ]).toMatchObject([1, { content: [{ type: "text", text: "started again" }] }])
    }),
  ),
)

test("a chat whose start failed starts again on retry, without a new session, and sends the message kept while it failed", () =>
  ChatTest.live(
    Effect.gen(function* () {
      const brain = yield* BrainTest.make()
      yield* brain.start()
      const space = { failed: true, armed: false, restarts: 0 }
      const script = stub.script({ reply: "started again" })
      const stored = {
        items: [
          { id: SessionMessage.ID.create(), text: script.marker, delivery: "steer" },
        ] as ReadonlyArray<Outbox.Kept>,
      }
      const chat = yield* ChatSession.make({
        sessionID: brain.id,
        access: () => (space.failed ? Effect.succeed({ status: "failed" as const, reason: "no capacity" }) : access()),
        restart: Effect.suspend(() =>
          space.armed
            ? Effect.sync(() => {
                space.restarts += 1
                space.failed = false
              })
            : Effect.fail(new Error("no capacity")),
        ),
        outbox: {
          load: Effect.sync(() => stored.items),
          keep: (items) => Effect.sync(() => void (stored.items = items)),
        },
        sender: { userId: "user_1" },
      }).pipe(Effect.provide(http(brain)))
      yield* ChatTest.until(chat.state, (state) => state.outbox.size === 1)
      yield* ChatTest.until(chat.boot, (boot) => boot._tag === "Failed")
      expect(stored.items).toHaveLength(1)
      space.armed = true
      yield* chat.retry
      yield* ChatTest.until(chat.boot, (boot) => boot._tag === "Ready")
      yield* chat.open(brain.id)
      const done = yield* ChatTest.until(chat.state, settled(brain.id))
      expect([
        space.restarts,
        ChatState.messages(done, brain.id).find((message) => message.type === "assistant"),
      ]).toMatchObject([1, { content: [{ type: "text", text: "started again" }] }])
    }),
  ))

test.each([
  ["failed", false],
  ["waits until the timed start is done", true],
] as const)("messages whose restart %s stay unsent, and the timed start sends each once, in order", (_name, isHeld) =>
  ChatTest.live(
    Effect.gen(function* () {
      const brain = yield* BrainTest.make()
      yield* brain.start()
      const ren = { failed: true }
      const manual = yield* Deferred.make<void>()
      const scripts = [stub.script({ reply: "first answer" }), stub.script({ reply: "second answer" })]
      const stored: { items: ReadonlyArray<Outbox.Kept> } = { items: [] }
      const chat = yield* ChatSession.make({
        sessionID: brain.id,
        access: () =>
          Effect.gen(function* () {
            if (ren.failed) return { status: "failed" as const, reason: "no capacity", retryAt: yield* DateTime.now }
            return yield* access()
          }),
        restart: Effect.suspend(() =>
          ren.failed && !isHeld ? Effect.fail(new Error("offline")) : Deferred.await(manual),
        ),
        outbox: { load: Effect.succeed([]), keep: (items) => Effect.sync(() => void (stored.items = items)) },
        sender: { userId: "user_1" },
      }).pipe(Effect.provide(http(brain)))
      yield* ChatTest.until(chat.boot, (boot) => boot._tag === "Failed")
      const sent = yield* Effect.forEach(scripts, (script) =>
        chat.prompt({ text: script.marker }).pipe(Effect.result, Effect.forkChild),
      )
      if (!isHeld) {
        yield* Effect.forEach(sent, Fiber.join)
        expect([...(yield* SubscriptionRef.get(chat.state)).stalled.values()]).toEqual(["unsent", "unsent"])
      }
      const retried = isHeld ? yield* Effect.forkChild(chat.retry) : undefined
      ren.failed = false
      yield* ChatTest.until(chat.boot, (boot) => boot._tag === "Ready")
      yield* Deferred.succeed(manual, undefined)
      if (retried) yield* Fiber.join(retried)
      yield* ChatTest.until(
        chat.state,
        (state) => state.outbox.size === 0 && scripts.every((script) => script.calls.length > 0),
      )
      yield* brain.driver.wait(brain.id)
      yield* chat.open(brain.id)
      const users = ChatState.messages(yield* SubscriptionRef.get(chat.state), brain.id).flatMap((message) =>
        message.type === "user" ? [message.text] : [],
      )
      expect(users).toEqual(scripts.map((script) => script.marker))
      expect(stored.items).toEqual([])
      expect((yield* SubscriptionRef.get(chat.boot))._tag).toBe("Ready")
    }),
  ),
)

test("a permission request arrives live and leaves once the member answers it", () =>
  ChatTest.live(
    Effect.gen(function* () {
      const brain = yield* BrainTest.make()
      yield* brain.start()
      yield* brain.driver.permissions(brain.id, [{ action: "webfetch", resource: "*", effect: "ask" }])
      const chat = yield* open(brain)
      yield* chat.open(brain.id)
      yield* ChatTest.until(chat.status, (status) => status === "connected")
      yield* chat.prompt({
        text: stub.script({ tool: { name: "webfetch", input: { url: "https://example.com" } } }).marker,
      })
      const asked = yield* ChatTest.until(chat.state, (state) => (state.permissions[brain.id] ?? []).length > 0)
      const request = asked.permissions[brain.id]?.at(0)
      if (!request) return yield* Effect.die(new Error("No permission request"))
      yield* chat.replyPermission(brain.id, request.id, "reject")
      expect((yield* SubscriptionRef.get(chat.state)).permissions[brain.id]).toEqual([])
      yield* ChatTest.until(chat.state, settled(brain.id))
    }),
  ))

test("auto-approve answers a live request once, and one asked before it was enabled", () =>
  ChatTest.live(
    Effect.gen(function* () {
      const brain = yield* BrainTest.make()
      yield* brain.start()
      yield* brain.driver.permissions(brain.id, [{ action: "webfetch", resource: "*", effect: "ask" }])
      const chat = yield* open(brain)
      yield* chat.open(brain.id)
      yield* ChatTest.until(chat.status, (status) => status === "connected")
      const fetch = { tool: { name: "webfetch", input: { url: "https://example.com" } } }
      yield* chat.prompt({ text: stub.script(fetch).marker })
      yield* ChatTest.until(chat.state, (state) => (state.permissions[brain.id] ?? []).length > 0)
      yield* SubscriptionRef.set(chat.autoApprove, true)
      yield* ChatTest.until(chat.state, settled(brain.id))
      yield* chat.prompt({ text: stub.script(fetch).marker })
      const done = yield* ChatTest.until(
        chat.state,
        (state) =>
          settled(brain.id)(state) &&
          ChatState.messages(state, brain.id).filter((message) => message.type === "idle").length === 2,
      )
      expect(done.permissions[brain.id]).toEqual([])
      const tools = ChatState.messages(done, brain.id).flatMap((message) =>
        message.type === "assistant"
          ? message.content.flatMap((part) => (part.type === "tool" ? [part.state] : []))
          : [],
      )
      expect(tools).toHaveLength(2)
      expect(
        tools.filter((tool) => tool.status === "error" && tool.error.message.toLowerCase().includes("reject")),
      ).toEqual([])
    }),
  ))

test("coalesces duplicate gestures until the admission request settles", () =>
  ChatTest.live(
    Effect.gen(function* () {
      const brain = yield* BrainTest.make()
      yield* brain.start()
      const chat = yield* open(brain)
      yield* chat.open(brain.id)
      yield* ChatTest.until(chat.status, (status) => status === "connected")
      const summarized = { summary: "## Objective\n- the summary" }
      yield* chat.prompt({ text: stub.script(summarized).marker })
      yield* ChatTest.until(chat.state, settled(brain.id))
      yield* chat.prompt({ text: stub.script(summarized).marker })
      yield* ChatTest.until(
        chat.state,
        (state) => settled(brain.id)(state) && ChatState.messages(state, brain.id).length >= 6,
      )
      const reply = stub.script({ ...summarized, reply: "after the summary" })
      const results = yield* Effect.all([chat.compact(), chat.compact(), chat.prompt({ text: reply.marker })], {
        concurrency: "unbounded",
      })
      expect(results[0]).toBe(results[1])
      const done = yield* ChatTest.until(
        chat.state,
        (state) =>
          settled(brain.id)(state) &&
          ChatState.messages(state, brain.id).some(
            (message) => message.type === "compaction" && message.status === "completed",
          ) &&
          ChatState.messages(state, brain.id).some(
            (message) =>
              message.type === "assistant" &&
              message.content.some((part) => part.type === "text" && part.text === "after the summary"),
          ),
      )
      expect(ChatState.messages(done, brain.id).filter((message) => message.type === "compaction")).toHaveLength(1)
      expect(done.compacting).toEqual({})
      expect(done.outbox.size).toBe(0)
    }),
  ))

test("bulk history (join)", () =>
  ChatTest.live(
    Effect.gen(function* () {
      const brain = yield* BrainTest.make()
      yield* brain.start()
      const writer = yield* open(brain)
      yield* writer.open(brain.id)
      yield* ChatTest.until(writer.status, (status) => status === "connected")
      yield* Effect.forEach(
        ["first", "second"],
        (reply) =>
          writer
            .prompt({ text: stub.script({ reply }).marker })
            .pipe(
              Effect.andThen(
                ChatTest.until(writer.state, (state) =>
                  ChatState.messages(state, brain.id).some(
                    (message) =>
                      message.type === "assistant" &&
                      message.content.some((part) => part.type === "text" && part.text === reply),
                  ),
                ),
              ),
              Effect.andThen(ChatTest.until(writer.state, settled(brain.id))),
            ),
        { discard: true },
      )
      const full = ChatState.messages(yield* SubscriptionRef.get(writer.state), brain.id).map((message) => message.id)
      const reader = yield* ChatSession.make({ sessionID: brain.id, access, initialMessageLimit: 2 }).pipe(
        Effect.provide(http(brain)),
      )
      yield* reader.open(brain.id)
      expect(ChatState.more(yield* SubscriptionRef.get(reader.state), brain.id)).toBe(true)
      yield* Effect.all([reader.loadMore(brain.id), reader.loadMore(brain.id), reader.loadMore(brain.id, true)], {
        concurrency: "unbounded",
      })
      const loaded = yield* SubscriptionRef.get(reader.state)
      expect(ChatState.messages(loaded, brain.id).map((message) => message.id)).toEqual(full)
      expect(ChatState.more(loaded, brain.id)).toBe(false)
      expect(ChatState.loadingHistory(loaded, brain.id)).toBe(false)
      yield* ChatTest.until(reader.status, (status) => status === "connected")
      yield* reader.resync("Verify loaded history survives a reconnect")
      yield* ChatTest.until(reader.state, (state) => state.connection > loaded.connection)
      yield* reader.open(brain.id)
      const refreshed = yield* SubscriptionRef.get(reader.state)
      expect(ChatState.messages(refreshed, brain.id).map((message) => message.id)).toEqual(full)
      expect(ChatState.more(refreshed, brain.id)).toBe(false)
    }),
  ))

test("a rename reaches the chat after its session read, so a stale read cannot undo it", () =>
  ChatTest.live(
    Effect.gen(function* () {
      const brain = yield* BrainTest.make()
      yield* brain.start()
      const chat = yield* open(brain)
      yield* ChatTest.until(chat.status, (status) => status === "connected")
      yield* Effect.all([chat.open(brain.id), brain.driver.rename(brain.id, "Renamed live")])
      const renamed = yield* ChatTest.until(chat.state, (state) => state.info[brain.id]?.title === "Renamed live")
      expect(renamed.info[brain.id]?.title).toBe("Renamed live")
    }),
  ))

const answered = (state: ChatState.State, sessionID: string, text: string) =>
  ChatState.messages(state, sessionID).some(
    (message) =>
      message.type === "assistant" && message.content.some((part) => part.type === "text" && part.text === text),
  )

const turn = (chat: ChatSession.ChatSession, reply: string) =>
  chat
    .prompt({ text: stub.script({ reply }).marker })
    .pipe(
      Effect.tap(() =>
        ChatTest.until(chat.state, (state) => settled(chat.sessionID)(state) && answered(state, chat.sessionID, reply)),
      ),
    )

const userIDs = (state: ChatState.State, sessionID: string) =>
  ChatState.userMessages(state, sessionID).map((message): string => message.id)

const pendingIDs = (state: ChatState.State, sessionID: string) =>
  ChatState.pending(state, sessionID).map((item): string => item.id)

test("undo hides the last turn, redo brings it back, and the next prompt commits the revert", () =>
  ChatTest.live(
    Effect.gen(function* () {
      const brain = yield* BrainTest.make()
      yield* brain.start()
      const chat = yield* open(brain)
      yield* chat.open(brain.id)
      yield* ChatTest.until(chat.status, (status) => status === "connected")
      const first = yield* turn(chat, "first")
      const second = yield* turn(chat, "second")
      expect(Option.map(yield* chat.undo, (message): string => message.id)).toEqual(Option.some(second))
      const staged = yield* SubscriptionRef.get(chat.state)
      expect(ChatState.revertMessageID(staged, brain.id)).toBe(second)
      expect(ChatState.visible(staged, brain.id).some((message) => message.id >= second)).toBe(false)
      yield* chat.redo
      expect(ChatState.revertMessageID(yield* SubscriptionRef.get(chat.state), brain.id)).toBeUndefined()
      yield* chat.undo
      const third = yield* turn(chat, "third")
      const done = yield* SubscriptionRef.get(chat.state)
      expect(ChatState.revertMessageID(done, brain.id)).toBeUndefined()
      expect(userIDs(done, brain.id)).toEqual([first, third])
      const fresh = yield* open(brain)
      yield* fresh.open(brain.id)
      expect(shape(ChatState.messages(yield* SubscriptionRef.get(fresh.state), brain.id))).toEqual(
        shape(ChatState.messages(done, brain.id)),
      )
    }),
  ))

test("reverting an undelivered prompt withdraws it from the inbox and leaves the running turn alone", () =>
  ChatTest.live(
    Effect.gen(function* () {
      const brain = yield* BrainTest.make()
      yield* brain.start()
      const chat = yield* open(brain)
      yield* chat.open(brain.id)
      yield* ChatTest.until(chat.status, (status) => status === "connected")
      const held = stub.script({ hold: true })
      yield* chat.prompt({ text: held.marker })
      yield* Effect.promise(() => held.called())
      yield* ChatTest.until(chat.state, (state) => ChatState.activity(state, brain.id) === "running")
      const queued = yield* chat.prompt({ text: stub.script().marker, delivery: "queue" })
      expect(Option.map(yield* chat.revert(queued), (message): string => message.id)).toEqual(Option.some(queued))
      const withdrawn = yield* SubscriptionRef.get(chat.state)
      expect(pendingIDs(withdrawn, brain.id)).not.toContain(queued)
      expect(userIDs(withdrawn, brain.id)).not.toContain(queued)
      expect(ChatState.activity(withdrawn, brain.id)).toBe("running")
      held.release()
      const done = yield* ChatTest.until(chat.state, settled(brain.id))
      expect(ChatState.revertMessageID(done, brain.id)).toBeUndefined()
      expect(userIDs(done, brain.id)).not.toContain(queued)
    }),
  ))

test("a queued prompt is withdrawn at once, and one the session took meanwhile stays and answers a conflict", () =>
  ChatTest.live(
    Effect.gen(function* () {
      const brain = yield* BrainTest.make()
      yield* brain.start()
      const chat = yield* open(brain)
      yield* chat.open(brain.id)
      yield* ChatTest.until(chat.status, (status) => status === "connected")
      const held = stub.script({ hold: true })
      yield* chat.prompt({ text: held.marker })
      yield* Effect.promise(() => held.called())
      yield* ChatTest.until(chat.state, (state) => ChatState.pending(state, brain.id).length === 0)
      const withdrawn = yield* chat.prompt({ text: stub.script().marker, delivery: "queue" })
      yield* chat.cancelInput(withdrawn)
      const after = yield* SubscriptionRef.get(chat.state)
      expect(pendingIDs(after, brain.id)).not.toContain(withdrawn)
      expect(userIDs(after, brain.id)).not.toContain(withdrawn)
      const taken = yield* chat.prompt({ text: stub.script({ reply: "taken" }).marker, delivery: "queue" })
      held.release()
      yield* ChatTest.until(chat.state, (state) => settled(brain.id)(state) && answered(state, brain.id, "taken"))
      expect((yield* chat.cancelInput(taken).pipe(Effect.flip))._tag).toBe("ConflictError")
      expect(userIDs(yield* SubscriptionRef.get(chat.state), brain.id)).toContain(taken)
    }),
  ))

test("a queued prompt sent now leaves the queue at once, steers into the running turn and goes back to the queue", () =>
  ChatTest.live(
    Effect.gen(function* () {
      const brain = yield* BrainTest.make()
      yield* brain.start()
      const chat = yield* open(brain)
      yield* chat.open(brain.id)
      yield* ChatTest.until(chat.status, (status) => status === "connected")
      const held = stub.script({ hold: true })
      yield* chat.prompt({ text: held.marker })
      yield* Effect.promise(() => held.called())
      const queued = yield* chat.prompt({ text: stub.script({ reply: "queued" }).marker, delivery: "queue" })
      const delivery = (state: ChatState.State) =>
        ChatState.pending(state, brain.id).find((item) => item.id === queued)?.delivery
      const steering = yield* chat.steerInput(queued).pipe(Effect.forkChild)
      yield* Effect.yieldNow
      expect(delivery(yield* SubscriptionRef.get(chat.state))).toBe("steer")
      yield* Fiber.join(steering)
      expect(delivery(yield* SubscriptionRef.get(chat.state))).toBe("steer")
      yield* chat.queueInput(queued)
      expect(delivery(yield* SubscriptionRef.get(chat.state))).toBe("queue")
      expect(yield* brain.chat.session["session.inbox.list"]({ params: { sessionID: brain.id } })).toMatchObject([
        { id: queued, delivery: "queue" },
      ])
      held.release()
      yield* ChatTest.until(chat.state, (state) => settled(brain.id)(state) && answered(state, brain.id, "queued"))
      expect((yield* chat.steerInput(queued).pipe(Effect.flip))._tag).toBe("ConflictError")
    }),
  ))

test("dragging reorders queued prompts", () =>
  ChatTest.live(
    Effect.gen(function* () {
      const brain = yield* BrainTest.make()
      yield* brain.start()
      const chat = yield* open(brain)
      yield* chat.open(brain.id)
      yield* ChatTest.until(chat.status, (status) => status === "connected")
      const held = stub.script({ hold: true })
      yield* chat.prompt({ text: held.marker })
      yield* Effect.promise(() => held.called())
      const order = ["first queued prompt", "second queued prompt", "third queued prompt"]
      const ids = yield* Effect.forEach(order, (text) => chat.prompt({ text, delivery: "queue" }))
      const texts = (state: ChatState.State) =>
        ChatState.pending(state, brain.id).flatMap((item) => (item.type === "user" ? [item.payload.text] : []))
      yield* ChatTest.until(chat.state, (state) => texts(state).length === 3)
      yield* chat.reorderInput([ids[1], ids[2], ids[0]].filter(Predicate.isNotUndefined))
      const reordered = ["second queued prompt", "third queued prompt", "first queued prompt"]
      const inbox = yield* brain.chat.session["session.inbox.list"]({ params: { sessionID: brain.id } })
      expect(inbox.flatMap((item) => (item.type === "user" ? [item.payload.text] : []))).toEqual(reordered)
      expect(inbox.some((item) => ids.includes(item.id))).toBe(false)
      yield* ChatTest.until(chat.state, (state) => texts(state).join() === reordered.join())
      held.release()
    }),
  ))

test("a staged revert refuses a queue reorder, whose admission would commit it", () =>
  ChatTest.live(
    Effect.gen(function* () {
      const brain = yield* BrainTest.make()
      yield* brain.start()
      const chat = yield* open(brain)
      yield* chat.open(brain.id)
      yield* ChatTest.until(chat.status, (status) => status === "connected")
      const first = yield* turn(chat, "first")
      yield* chat.undo
      const refused = yield* chat.reorderInput([first]).pipe(Effect.flip)
      expect(refused).toMatchObject({ _tag: "ChatSession.QueueRefused", reason: "reverted" })
      expect(ChatState.revertMessageID(yield* SubscriptionRef.get(chat.state), brain.id)).toBe(first)
    }),
  ))

test("the composer lists come from where the session works, a mention shows at once, and a command runs", () =>
  ChatTest.live(
    Effect.gen(function* () {
      const brain = yield* BrainTest.make()
      yield* brain.start()
      yield* Effect.promise(() => Bun.write(`${brain.directory}/release-plan.md`, "# Plan"))
      const chat = yield* open(brain)
      yield* chat.open(brain.id)
      yield* ChatTest.until(chat.status, (status) => status === "connected")
      expect(SessionCatalog.mentionable(yield* chat.agents).map((agent) => agent.id)).toContain("general")
      expect((yield* chat.skills).map((skill) => skill.id)).toContain("opencode")
      expect((yield* chat.commands).map((command) => command.name)).toContain("review")
      expect(yield* chat.searchFiles("release", "file")).toEqual([{ path: "release-plan.md", type: "file" }])
      const agents = [{ name: "general", mention: { start: 0, end: 8, text: "@general" } }]
      const mentioned = stub.script({ reply: "mentioned" })
      const id = yield* chat.prompt({ text: `@general ${mentioned.marker}`, agents })
      expect(ChatState.messages(yield* SubscriptionRef.get(chat.state), brain.id).at(-1)).toMatchObject({ id, agents })
      yield* ChatTest.until(chat.state, (state) => settled(brain.id)(state) && answered(state, brain.id, "mentioned"))
      const reviewed = stub.script()
      yield* chat.command({ name: "review", text: reviewed.marker })
      yield* ChatTest.until(chat.state, (state) =>
        ChatState.userMessages(state, brain.id).some((message) => message.text.includes(reviewed.marker)),
      )
    }),
  ))

test("a rename shows at once and reaches the session", () =>
  ChatTest.live(
    Effect.gen(function* () {
      const brain = yield* BrainTest.make()
      yield* brain.start()
      const chat = yield* open(brain)
      yield* chat.open(brain.id)
      yield* chat.rename("  Release notes  ")
      expect((yield* SubscriptionRef.get(chat.state)).info[brain.id]?.title).toBe("Release notes")
      expect(yield* brain.chat.session["session.get"]({ params: { sessionID: brain.id } })).toMatchObject({
        title: "Release notes",
      })
    }),
  ))

test("a link to an older message loads pages until the message is in the transcript", () =>
  ChatTest.live(
    Effect.gen(function* () {
      const brain = yield* BrainTest.make()
      yield* brain.start()
      const writer = yield* open(brain)
      yield* writer.open(brain.id)
      yield* ChatTest.until(writer.status, (status) => status === "connected")
      const first = yield* turn(writer, "first")
      yield* turn(writer, "second")
      yield* turn(writer, "third")
      const reader = yield* ChatSession.make({ sessionID: brain.id, access, initialMessageLimit: 2 }).pipe(
        Effect.provide(http(brain)),
      )
      yield* reader.open(brain.id)
      expect(userIDs(yield* SubscriptionRef.get(reader.state), brain.id)).not.toContain(first)
      expect(yield* reader.reveal(brain.id, first)).toBe(true)
      const revealed = yield* SubscriptionRef.get(reader.state)
      expect(userIDs(revealed, brain.id)).toContain(first)
      expect(yield* reader.reveal(brain.id, SessionMessage.ID.create())).toBe(false)
      expect(ChatState.more(yield* SubscriptionRef.get(reader.state), brain.id)).toBe(false)
    }),
  ))

test("a subagent's session, transcript and title read through the root session", () =>
  ChatTest.live(
    Effect.gen(function* () {
      const brain = yield* BrainTest.make()
      yield* brain.start()
      const chat = yield* open(brain)
      yield* chat.open(brain.id)
      yield* ChatTest.until(chat.status, (status) => status === "connected")
      const child = stub.script({ reply: "child answer" })
      yield* chat.prompt({
        text: stub.script({
          tool: { name: "subagent", input: { agent: "general", description: "Look around", prompt: child.marker } },
        }).marker,
      })
      const spawned = yield* ChatTest.until(chat.state, (state) =>
        Object.values(state.info).some((info) => info.parentID === brain.id),
      )
      const childID = Object.values(spawned.info).find((info) => info.parentID === brain.id)?.id
      if (!childID) return yield* Effect.die(new Error("No subagent session"))
      expect(Family.tree(spawned, brain.id)).toEqual([brain.id, childID])
      yield* chat.open(childID)
      const done = yield* ChatTest.until(chat.state, (state) => answered(state, childID, "child answer"))
      expect(Family.ancestors(done, childID)).toEqual([brain.id])
      yield* ChatTest.until(chat.state, settled(brain.id))
      expect(Family.childTitle(yield* SubscriptionRef.get(chat.state), childID, "Session")).toBe("Look around")
    }),
  ))

test("a running shell shows as background work, its output reads from a cursor, and stopping it ends it", () =>
  ChatTest.live(
    Effect.gen(function* () {
      const brain = yield* BrainTest.make()
      yield* brain.start()
      const chat = yield* open(brain)
      yield* chat.open(brain.id)
      yield* ChatTest.until(chat.status, (status) => status === "connected")
      yield* brain.driver.shell(brain.id, "printf 'hello world'")
      const printed = yield* ChatTest.until(chat.state, (state) =>
        ChatState.messages(state, brain.id).some((message) => message.type === "shell" && message.status !== "running"),
      )
      const ran = ChatState.messages(printed, brain.id).find((message) => message.type === "shell")
      if (ran?.type !== "shell") return yield* Effect.die(new Error("No shell message"))
      const shellID = Shell.ID.make(ran.shellID)
      expect(yield* chat.shellOutput(brain.id, shellID, 0)).toMatchObject({ output: "hello world", cursor: 11 })
      expect(yield* chat.shellOutput(brain.id, shellID, 6)).toMatchObject({ output: "world", cursor: 11 })

      yield* brain.driver.shell(brain.id, "sleep 30").pipe(Effect.forkScoped)
      const running = yield* ChatTest.until(chat.state, (state) => ChatState.shells(state, brain.id).length > 0)
      const [sleeping] = ChatState.shells(running, brain.id)
      if (!sleeping) return yield* Effect.die(new Error("No running shell"))
      expect(Family.background(running, brain.id).tasks).toEqual([
        { id: sleeping.id, type: "shell", label: "sleep 30", started: sleeping.time.started, sessionID: brain.id },
      ])
      const fresh = yield* open(brain)
      yield* fresh.open(brain.id)
      expect(ChatState.shellRunning(yield* SubscriptionRef.get(fresh.state), sleeping.id)).toBe(true)
      yield* chat.stopShell(brain.id, sleeping.id)
      expect(ChatState.shells(yield* SubscriptionRef.get(chat.state), brain.id)).toEqual([])
      expect((yield* chat.shellOutput(brain.id, sleeping.id, 0).pipe(Effect.flip))._tag).toBe("NotFoundError")
    }),
  ))

describe("timeline model", () => {
  const user = (id: string) => Fixture.user(id, 1)
  const assistant = (id: string) =>
    Fixture.message({ id, type: "assistant", agent: "build", model: Fixture.model, content: [], time: { created: 1 } })

  test.each([
    ["caps background pages when the parent remains outside the window", [assistant("msg_latest")], 3],
    ["does not load before a leading user turn", [user("msg_user"), assistant("msg_latest")], 0],
    ["does not load without an assistant turn", [user("msg_user")], 0],
  ] as const)("%s", (_name, messages, expected) =>
    Effect.gen(function* () {
      const loads = { count: 0 }
      yield* ChatSession.enrichLeadingTurn({
        messages: Effect.succeed(messages),
        more: Effect.succeed(true),
        loading: Effect.succeed(false),
        loadMore: Effect.sync(() => {
          loads.count += 1
        }),
        pause: Effect.void,
        maxPages: 3,
      })
      expect(loads.count).toBe(expected)
    }).pipe(Effect.runPromise),
  )

  test("pauses between history pages and stops once the leading turn has its parent", () =>
    Effect.gen(function* () {
      const pages = [[assistant("msg_older")], [user("msg_parent")], [user("msg_earlier")]]
      const messages = { current: [assistant("msg_latest"), user("msg_next")] }
      const calls: Array<string> = []
      yield* ChatSession.enrichLeadingTurn({
        messages: Effect.sync(() => messages.current),
        more: Effect.sync(() => pages.length > 0),
        loading: Effect.succeed(false),
        loadMore: Effect.sync(() => {
          const page = pages.shift() ?? []
          messages.current = [...page, ...messages.current]
          calls.push(`load:${page[0]?.id}`)
        }),
        pause: Effect.sync(() => {
          calls.push("pause")
        }),
        maxPages: 3,
      })
      expect(calls).toEqual(["pause", "load:msg_older", "pause", "load:msg_parent"])
      expect(pages).toHaveLength(1)
    }).pipe(Effect.runPromise))
})

test("a brain without the preview routes has no previews, and one that has them gives its list", () =>
  ChatTest.live(
    Effect.gen(function* () {
      const brain = yield* BrainTest.make()
      yield* brain.start()
      const checkout = {
        id: "prv_checkout",
        sessionID: brain.id,
        kind: "web",
        name: "Checkout",
        address: "localhost:3000",
        path: "/",
        state: "live",
        detail: null,
        runID: "run_1",
        viewers: 0,
        createdAtMs: 1,
        presentedAtMs: 1,
      }
      const answers = [
        new Response(null, { status: 404 }),
        Response.json({ message: "Not found" }, { status: 404 }),
        Response.json([checkout]),
      ]
      const chat = yield* ChatSession.make({ sessionID: brain.id, access, sender: { userId: "user_1" } }).pipe(
        Effect.provide(answering(brain, (url) => (url.pathname.endsWith("/preview") ? answers.shift() : undefined))),
      )
      yield* chat.open(brain.id)
      expect(yield* chat.previews).toEqual([])
      expect(yield* chat.previews).toEqual([])
      expect((yield* chat.previews).map((preview) => preview.name)).toEqual(["Checkout"])
    }),
  ))

test("a brain that cannot say what the device previews gives no platforms", () =>
  ChatTest.live(
    Effect.gen(function* () {
      const brain = yield* BrainTest.make()
      yield* brain.start()
      const web = { platform: "web", state: "ready", detail: null, missing: [] }
      const answers = [new Response(null, { status: 404 }), Response.json([web])]
      const chat = yield* ChatSession.make({ sessionID: brain.id, access, sender: { userId: "user_1" } }).pipe(
        Effect.provide(
          answering(brain, (url) => (url.pathname.endsWith("/preview-platform") ? answers.shift() : undefined)),
        ),
      )
      yield* chat.open(brain.id)
      expect(yield* chat.previewPlatforms).toEqual([])
      expect((yield* chat.previewPlatforms).map((each) => each.state)).toEqual(["ready"])
    }),
  ))

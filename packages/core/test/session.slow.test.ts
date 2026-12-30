import { describe, expect, setDefaultTimeout } from "bun:test"
import { BrainToken } from "@ren/brain-api/brain-token"
import { TestToken } from "@ren/brain/testing"
import { Database } from "@ren/db/database"
import { eq } from "drizzle-orm"
import { Brain } from "@ren/schema/brain"
import { SessionMessage } from "@ren/schema/session/message"
import { Effect, Option, Schedule, Schema } from "effect"
import { Brains } from "../src/brains.js"
import { Session } from "../src/session.js"
import { Space } from "../src/space.js"
import { Configured } from "./lib/configured.js"
import { testEffect } from "./lib/effect.js"
import { Host } from "./lib/host.js"
import { SavedHistory } from "./lib/saved-history.js"
import { Seed } from "./lib/seed.js"

setDefaultTimeout(60_000)

const it = testEffect(Configured.sessionLayer)

const claims = (token: string) =>
  BrainToken.verify(
    Host.keys.map((key) => key.publicKey),
    token,
  ).pipe(Effect.map(Option.getOrUndefined))

describe("Session", () => {
  it.live(
    "a member starts a chat with its first message in a space; members of the space see it, others do not, and its first message and access carry the member",
    () =>
      Effect.gen(function* () {
        const sessions = yield* Session.Service
        const spaces = yield* Space.Service
        const organizationId = yield* Seed.organization()
        const ada = yield* Configured.member(organizationId)
        const grace = yield* Configured.member(organizationId)
        const team = yield* spaces.create(ada, { name: "Team" })
        const script = Configured.stub.script()
        const id = Session.ID.create()
        const created = yield* sessions.create(ada, {
          id,
          spaceId: team.id,
          message: { id: SessionMessage.ID.create(), text: `plan ${script.marker}` },
        })
        expect(created).toMatchObject({ id, spaceId: team.id, createdBy: ada.userId, archivedAt: null })
        expect((yield* Effect.promise(() => script.called())).text).toContain(script.marker)
        const database = yield* Database.Service
        const row = (yield* database.db
          .select({ start: Database.Schema.agent_session.start_input })
          .from(Database.Schema.agent_session)
          .where(eq(Database.Schema.agent_session.id, id))).at(0)
        expect(row?.start).toMatchObject({ initialMessage: { sender: { userId: ada.userId, memberId: ada.memberId } } })
        expect(
          (yield* sessions.list(ada, { spaceId: [team.id], ...Configured.page })).items.map((item) => item.id),
        ).toEqual([id])
        expect(yield* sessions.list(grace, { spaceId: [team.id], ...Configured.page })).toMatchObject({
          items: [],
          total: 0,
        })
        expect((yield* sessions.list(ada, Configured.page)).items.map((item) => item.id)).toEqual([id])
        expect(yield* sessions.list(grace, Configured.page)).toMatchObject({ items: [], total: 0 })
        expect((yield* Effect.flip(sessions.get(grace, id)))._tag).toBe("Primitive.NotFound")
        expect((yield* Effect.flip(sessions.access(grace, id)))._tag).toBe("Primitive.NotFound")
        expect((yield* Effect.flip(sessions.create(grace, { id: Session.ID.create(), spaceId: team.id })))._tag).toBe(
          "Primitive.NotFound",
        )
        const access = yield* Host.ready(sessions.access(ada, id))
        expect(yield* claims(access.token)).toMatchObject({
          sid: id,
          scope: "client",
          sub: ada.userId,
          member: ada.memberId,
          name: `Ada (${ada.userId.toLowerCase()}@example.com)`,
        })
        const read = yield* Effect.promise(() =>
          fetch(`${access.url}/chat/session/${id}`, { headers: { authorization: TestToken.basic(access.token) } }),
        )
        expect(read.status).toBe(200)
      }),
  )

  it.live(
    "a member lists the models a new chat may use, the chat starts with the one picked, and an unlisted one is refused",
    () =>
      Effect.gen(function* () {
        const sessions = yield* Session.Service
        const spaces = yield* Space.Service
        const organizationId = yield* Seed.organization()
        const ada = yield* Configured.member(organizationId)
        const spaceId = (yield* spaces.list(ada, Configured.page)).items.at(0)?.id
        if (!spaceId) return yield* Effect.die(new Error("Ada has no space"))
        const id = Session.ID.create()
        expect((yield* sessions.models(ada, id)).models).toEqual([
          { id: "stub-model", providerID: "stub", name: "Stub", variants: [] },
          { id: "stub-other", providerID: "stub", name: "Stub Other", variants: [] },
        ])
        const script = Configured.stub.script()
        yield* sessions.create(ada, {
          id,
          spaceId,
          model: { providerID: "stub", id: "stub-other" },
          message: { id: SessionMessage.ID.create(), text: script.marker },
        })
        expect((yield* Effect.promise(() => script.called())).body.model).toBe("stub-other")
        const unlisted = yield* sessions
          .create(ada, {
            id: Session.ID.create(),
            spaceId,
            model: { providerID: "stub", id: "stub-other", variant: "max" },
          })
          .pipe(Effect.flip)
        expect(unlisted).toMatchObject({ _tag: "Primitive.NotFound", message: "Model not found." })
      }),
  )

  it.live(
    "typing in a new chat wakes the space's brain for a member of the space, and is not found for anyone else",
    () =>
      Effect.gen(function* () {
        const sessions = yield* Session.Service
        const spaces = yield* Space.Service
        const database = yield* Database.Service
        const organizationId = yield* Seed.organization()
        const ada = yield* Configured.member(organizationId)
        const grace = yield* Configured.member(organizationId)
        const team = yield* spaces.create(ada, { name: "Team" })
        const script = Configured.stub.script()
        yield* sessions.create(ada, {
          id: Session.ID.create(),
          spaceId: team.id,
          message: { id: SessionMessage.ID.create(), text: `plan ${script.marker}` },
        })
        yield* Effect.promise(() => script.called())
        const machine = Database.Schema.machine
        yield* database.db.update(machine).set({ phase: "resuming" }).where(eq(machine.space_id, team.id))
        yield* sessions.prepare(ada, team.id)
        const phase = database.db
          .select({ phase: machine.phase })
          .from(machine)
          .where(eq(machine.space_id, team.id))
          .pipe(Effect.map((rows) => rows.at(0)?.phase))
        expect(
          yield* phase.pipe(
            Effect.repeat({ until: (found) => found === "ready", schedule: Schedule.spaced("100 millis") }),
            Effect.timeout("30 seconds"),
          ),
        ).toBe("ready")
        expect((yield* sessions.prepare(grace, team.id).pipe(Effect.flip))._tag).toBe("Primitive.NotFound")
      }),
  )

  it.live(
    "a chat whose brain failed before it started starts with its first message after a Retry that sends no message, as the app's does",
    () =>
      Effect.gen(function* () {
        const sessions = yield* Session.Service
        const spaces = yield* Space.Service
        const database = yield* Database.Service
        const organizationId = yield* Seed.organization()
        const ada = yield* Configured.member(organizationId)
        const team = yield* spaces.create(ada, { name: "Team" })
        const brainId = Brain.ID.create()
        yield* Seed.brain(
          { organizationId, spaceId: team.id, brainId, scope: "space" },
          {
            phase: "failed",
            failures: 3,
            failure: "the template is broken",
            run_epoch: 1,
            retry_at: new Date(Date.now() + 3_600_000),
          },
        )
        const script = Configured.stub.script()
        const id = Session.ID.create()
        yield* sessions.create(ada, {
          id,
          spaceId: team.id,
          message: { id: SessionMessage.ID.create(), text: `plan ${script.marker}` },
        })
        const stored = (yield* database.db
          .select({ start: Database.Schema.agent_session.start_input })
          .from(Database.Schema.agent_session)
          .where(eq(Database.Schema.agent_session.id, id))).at(0)?.start
        const execution = yield* Brains.StartRun.executionId(
          yield* Schema.decodeUnknownEffect(Brains.StartRun.payloadSchema)({
            input: stored,
            placement: { organizationId, spaceId: team.id, brainId },
            epoch: 1,
          }),
        )
        yield* Brains.StartRun.poll(execution).pipe(
          Effect.repeat({ until: Option.isSome, schedule: Schedule.spaced("100 millis") }),
          Effect.timeout("20 seconds"),
        )
        yield* sessions.retry(ada, id, undefined)
        expect((yield* Effect.promise(() => script.called())).text).toContain(script.marker)
      }),
  )

  it.live("Ren refuses a page of saved history over 16 MiB; a smaller page of the same chat reads", () =>
    Effect.gen(function* () {
      const sessions = yield* Session.Service
      const chat = yield* SavedHistory.saved(["a".repeat(9 * 1024 * 1024), "b".repeat(9 * 1024 * 1024)])
      expect((yield* Effect.flip(sessions.messages(chat.actor, chat.id, { limit: 2 })))._tag).toBe(
        "Session.PageTooLarge",
      )
      expect((yield* sessions.messages(chat.actor, chat.id, { limit: 1 })).items).toHaveLength(1)
    }),
  )
})

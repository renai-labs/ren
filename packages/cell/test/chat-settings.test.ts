import { expect, test } from "bun:test"
import { Session } from "@ren/schema/session"
import { Context, Effect, Layer, Option } from "effect"
import { ChatSettings } from "../src/chat-settings.js"
import { ModelsTest } from "./lib/models.js"
import { TestSettings } from "./lib/settings.js"

const make = Effect.map(Layer.build(ChatSettings.layer.pipe(Layer.provide(ModelsTest.storage()))), (context) =>
  Context.get(context, ChatSettings.Service),
)

const chat = (id: Session.ID) => ({ id, agent: null, archived: false })

test("a delayed start cannot change another chat's primary agent", () =>
  Effect.gen(function* () {
    const settings = yield* make
    const writer = TestSettings.agent("Writer", {}, { isSubagent: false })
    const editor = TestSettings.agent("Editor", {}, { isSubagent: false })
    const id = Session.ID.create()
    yield* settings.adopt(TestSettings.layers({ agents: [writer, editor] }), { ...chat(id), agent: editor.name })
    yield* settings.adopt(TestSettings.layers({ agents: [writer] }), {
      ...chat(Session.ID.create()),
      agent: writer.name,
    })
    const resolved = yield* settings.resolve(id, Option.none(), () => Option.some({ variants: [] }))
    expect(resolved.primary.name).toBe(editor.name)
  }).pipe(Effect.scoped, Effect.runPromise))

test("a chat that its start carried keeps its settings through a pull asked before it, and leaves with the first pull asked after it", () =>
  Effect.gen(function* () {
    const settings = yield* make
    const older = Session.ID.create()
    const started = Session.ID.create()
    const before = TestSettings.layers({ ren: { instructions: "before" } })
    const carried = TestSettings.layers({ ren: { instructions: "carried" } })
    yield* settings.save(before, [chat(older)])
    const asked = yield* settings.mark
    yield* settings.adopt(carried, chat(started))
    expect(yield* settings.source(started)).toBe("start")

    yield* settings.save(before, [chat(older)], asked)
    expect(yield* settings.source(started)).toBe("start")
    const resolved = yield* settings.resolve(started, Option.none(), () => Option.some({ variants: [] }))
    expect(resolved.primary.instructions).toContain("carried")
    expect((yield* settings.layers).ren.settings?.instructions).toBe("before")

    const after = TestSettings.layers({ ren: { instructions: "after" } })
    yield* settings.save(after, [chat(older)], yield* settings.mark)
    expect((yield* settings.chats).map((each) => each.id)).toEqual([older])
    expect(yield* settings.source(started)).toBe("missing")
    expect((yield* settings.layers).ren.settings?.instructions).toBe("after")
  }).pipe(Effect.scoped, Effect.runPromise))

test("a pull that knows the carried chat replaces its entry", () =>
  Effect.gen(function* () {
    const settings = yield* make
    const started = Session.ID.create()
    const asked = yield* settings.mark
    yield* settings.adopt(TestSettings.layers(), chat(started))
    yield* settings.save(TestSettings.layers(), [{ ...chat(started), agent: "Writer" }], asked)
    expect(yield* settings.chats).toEqual([{ ...chat(started), agent: "Writer" }])
  }).pipe(Effect.scoped, Effect.runPromise))

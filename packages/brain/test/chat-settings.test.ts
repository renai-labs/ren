import { expect } from "bun:test"
import { testEffect } from "@ren/executor/testing"
import type { PullChat } from "@ren/brain-api/ren-api"
import { Hand } from "@ren/schema/hand"
import { Machine } from "@ren/schema/machine"
import { Session } from "@ren/schema/session"
import { Context, DateTime, Effect, Layer } from "effect"
import { ChatSettings } from "../src/chat-settings.js"
import { ModelsTest } from "./lib/models.js"
import { TestSettings } from "./lib/settings.js"

const it = testEffect(Layer.empty)

it.effect("a brain that restarts still knows its chats and the hand of each one", () =>
  Effect.gen(function* () {
    const stored = new Map<string, string>()
    const opened = Effect.map(
      Layer.build(ChatSettings.layer.pipe(Layer.provide(ModelsTest.storage(stored)))),
      (context) => Context.get(context, ChatSettings.Service),
    )
    const chat: PullChat = {
      id: Session.ID.create(),
      agent: null,
      archived: false,
      hand: {
        placement: "remote",
        name: "Sandbox",
        machineId: Machine.ID.create(),
        generation: 2,
        folder: Hand.Directory.make("/workspace/chat"),
        canGetKeys: true,
        status: "ready",
        changedAt: DateTime.makeUnsafe(1_000),
      },
    }
    yield* Effect.scoped(Effect.flatMap(opened, (settings) => settings.save(TestSettings.layers(), [chat])))
    const reopened = yield* opened
    expect(yield* reopened.chats).toEqual([chat])
  }),
)

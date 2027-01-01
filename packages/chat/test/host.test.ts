import { expect, test } from "bun:test"
import { Session } from "@ren/schema/session"
import { SessionMessage } from "@ren/schema/session/message"
import { Effect } from "effect"
import { ChatHost } from "../src/host.js"
import { ChatTest } from "./lib/chat.js"

const message = (id: string) => ({ id: SessionMessage.ID.make(id), text: id, delivery: "steer" as const })

test("each open page of a chat adds and removes only its own unsent messages", () => {
  const sessionID = Session.ID.create()
  const storage = ChatTest.storage([
    [`session.${sessionID}.outbox`, '[{"id":"msg_1","text":"msg_1","delivery":"steer"}]'],
  ])
  const first = ChatHost.outbox(storage, sessionID)
  const second = ChatHost.outbox(storage, sessionID)
  const stored = Effect.gen(function* () {
    expect(yield* first.load).toEqual([message("msg_1")])
    yield* second.put(message("msg_2"))
    yield* first.put(message("msg_3"))
    yield* first.remove(message("msg_1").id)
    yield* first.remove(message("msg_3").id)
    return yield* second.load
  })
  expect(Effect.runSync(stored)).toEqual([message("msg_2")])
})

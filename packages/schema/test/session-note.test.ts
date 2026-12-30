import { expect, test } from "bun:test"
import { DateTime } from "effect"
import { SessionNote } from "../src/session-note.js"

test("a person reads how old the copy is that moved with their chat", () => {
  const stayed = SessionNote.changedAfterCopy("MacBook", DateTime.makeUnsafe("2026-12-30T07:00:00Z"))
  const note = {
    type: "handChanged",
    name: "Space device",
    folder: "/workspace/ses_1",
    work: "moved",
    from: "MacBook",
    renamedFolder: null,
    leftBehind: [stayed],
    keysNotAvailable: [],
    appsNotAvailable: [],
    by: "agentOffline",
    person: null,
  } as const
  expect(SessionNote.describe(note).description).toMatch(
    /^This chat now runs on Space device in \/workspace\/ses_1, without what changed on MacBook after 30 Dec 2026\D+07:00 UTC$/u,
  )
})

import { expect, test } from "bun:test"
import { Session } from "@ren/schema/session"
import { LastWriter } from "../src/last-writer.js"

const id = Session.ID.create()

test.each<[string, { syncSeq: number | null; savedUpload?: number | null }, number | null, boolean]>([
  ["the save that this disk announced", { syncSeq: 5, savedUpload: 4 }, 4, false],
  ["an announced save that did not reach Ren", { syncSeq: 4, savedUpload: 3 }, 4, false],
  ["a later save of another disk with the same event number", { syncSeq: 5, savedUpload: 5 }, 4, true],
  ["a later save of another disk with a lower event number", { syncSeq: 2, savedUpload: 5 }, 4, true],
  ["a chat that Ren has no save of", { syncSeq: null, savedUpload: null }, null, false],
  ["a first save that did not reach Ren", { syncSeq: null, savedUpload: null }, 4, false],
  ["a later save of an older brain, which leaves no upload", { syncSeq: 5, savedUpload: null }, 4, true],
  ["no receipt, and another disk restored the chat since", { syncSeq: null, savedUpload: 2 }, null, true],
  ["no receipt, and Ren's event number is not higher", { syncSeq: 5, savedUpload: 2 }, null, false],
  ["a Ren that sends no upload, with an equal event number", { syncSeq: 5 }, 4, false],
  ["a Ren that sends no upload, with a higher event number", { syncSeq: 6 }, 4, true],
])("a disk of another generation is old only after a save of another disk: %s", (_name, saved, upload, old) => {
  expect(LastWriter.isOld({ id, timeSuspended: null, ...saved }, { seq: 5, upload, has_receipt: upload ? 1 : 0 })).toBe(
    old,
  )
})

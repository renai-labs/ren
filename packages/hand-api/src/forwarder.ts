export * as Forwarder from "./forwarder.js"

import type { Credential } from "@ren/schema/credential"
import { Effect, Option, Schema } from "effect"
import { rename, rm } from "node:fs/promises"
import { join } from "node:path"

// oxlint-disable-next-line ren/no-comments -- start.js sets REN_FORWARD_DIR to this folder in split mode.
export const decryptListIn = (folder: string) => join(folder, "decrypt-list.json")

export const eventsIn = (folder: string) => join(folder, "events.jsonl")

// oxlint-disable-next-line ren/no-comments -- Renaming a file of its own: writers never collide and the forwarder never reads half a list. A failed write only logs.
export const writeDecryptList = (folder: string, list: Credential.DecryptList) => {
  const file = decryptListIn(folder)
  const content = JSON.stringify(list)
  return Effect.tryPromise(async () => {
    const current = Bun.file(file)
    if ((await current.exists()) && (await current.text()) === content) return
    const next = `${file}.${crypto.randomUUID()}`
    await Bun.write(next, content)
    await rename(next, file).catch(async (error: unknown) => {
      await rm(next, { force: true })
      throw error
    })
  }).pipe(Effect.catch((error) => Effect.logWarning("The forwarder's decrypt list was not written", error)))
}

const Event = Schema.Struct({
  host: Schema.String,
  fingerprint: Schema.String,
  source: Schema.String,
  reason: Schema.String,
})

const decodeEvent = Schema.decodeUnknownOption(Schema.fromJsonString(Event))

// oxlint-disable-next-line ren/no-comments -- The rename makes one process the only reader of these lines.
export const relayEvents = (folder: string) => {
  const file = eventsIn(folder)
  return Effect.tryPromise(async () => {
    const taken = `${file}.${crypto.randomUUID()}`
    const isTaken = await rename(file, taken).then(
      () => true,
      () => false,
    )
    if (!isTaken) return []
    const text = await Bun.file(taken).text()
    await rm(taken, { force: true })
    return text.split("\n").filter((line) => line.length > 0)
  }).pipe(
    Effect.flatMap((lines) =>
      Effect.forEach(
        lines,
        (line) =>
          Option.match(decodeEvent(line), {
            onNone: () => Effect.logWarning("The forwarder wrote an event Ren cannot read", line),
            onSome: (event) =>
              Effect.logWarning("The forwarder sends a host's credential requests unread for an hour").pipe(
                Effect.annotateLogs(event),
              ),
          }),
        { discard: true },
      ),
    ),
    Effect.catch((error) => Effect.logWarning("The forwarder's events were not read", error)),
  )
}

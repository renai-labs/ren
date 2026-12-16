export * as Forwarder from "./forwarder.js"

import type { Credential } from "@ren/schema/credential"
import { Effect, Option, Schema } from "effect"
import { rename, rm } from "node:fs/promises"
import { join } from "node:path"

// oxlint-disable-next-line ren/no-comments -- The folder that start.js makes for the forwarder of a sandbox in split mode, and gives the brain and the executor as REN_FORWARD_DIR. They write the decrypt list there; the forwarder writes its events.
export const decryptListIn = (folder: string) => join(folder, "decrypt-list.json")

export const eventsIn = (folder: string) => join(folder, "events.jsonl")

// oxlint-disable-next-line ren/no-comments -- The forwarder reads the list at each new connection. Each writer renames a file of its own over the list, so two writers never collide and the forwarder never reads half a list; an unchanged list leaves the file alone. A failed write only logs: the forwarder keeps its last list.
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

// oxlint-disable-next-line ren/no-comments -- The forwarder stopped decrypting a host for one TLS stack (a ClientHello fingerprint) from a container or from the machine, so for an hour that stack's credential requests to the host go out unread.
const Event = Schema.Struct({
  host: Schema.String,
  fingerprint: Schema.String,
  source: Schema.String,
  reason: Schema.String,
})

const decodeEvent = Schema.decodeUnknownOption(Schema.fromJsonString(Event))

// oxlint-disable-next-line ren/no-comments -- Takes the forwarder's events and logs each as a warning, which the process's telemetry exports. The rename makes this the only reader of those lines, also when the brain and the executor of one machine both relay; the forwarder starts a new file at its next event.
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

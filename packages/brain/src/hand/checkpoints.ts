export * as HandCheckpoints from "./checkpoints.js"

import type { CheckpointResult } from "@ren/brain-api/ren-api"
import type { HandClient } from "@ren/hand-api/hand-client"
import { SessionFilesApi } from "@ren/hand-api/session-files-api"
import type { Hand } from "@ren/schema/hand"
import { Machine } from "@ren/schema/machine"
import type { Session } from "@ren/schema/session"
import { Effect, Exit, Scope } from "effect"
import type { HandAccess } from "./access.js"

// oxlint-disable-next-line ren/no-comments -- Ren can wake a cloud machine and read its files, so only a person's own device sends copies.
export const isNeeded = (access: Hand.Access) =>
  access.canGetKeys === false && Boolean(access.abilities?.includes(Machine.Ability.sessionFiles))

// oxlint-disable-next-line ren/no-comments -- The executor stops first, so its reason arrives and the connection stays open.
const withinMs = SessionFilesApi.answerWithinMs["sessionFiles.pack"] - 60_000

export interface Device {
  readonly access: Hand.Access
  readonly client: HandClient.Client
  // oxlint-disable-next-line ren/no-comments -- Holds the connection to the device open for this copy.
  readonly held: Scope.Closeable
}

// oxlint-disable-next-line ren/no-comments -- Copies the unpushed work of chats from their devices to Ren's storage, in the background. A chat sends one copy at a time. A copy that is asked for meanwhile runs after it, one time.
export const make = Effect.fnUntraced(function* (
  ren: Pick<HandAccess.Interface, "startCheckpoint" | "finishCheckpoint">,
) {
  const scope = yield* Effect.scope
  const waiting = new Map<Session.ID, Device | undefined>()

  const copy = Effect.fn("HandCheckpoints.copy")(function* (sessionId: Session.ID, device: Device) {
    const started = yield* ren.startCheckpoint(sessionId, device.access.machineId)
    if (started._tag === "None") return
    const { key, last, link, maxBytes, unless } = started.value
    const failed = (error: { readonly message: string }): CheckpointResult => ({
      type: "failed",
      key,
      reason: error.message,
    })
    const result = yield* device.client["sessionFiles.pack"]({
      folder: device.access.directory,
      link: { url: link.url, headers: link.headers },
      maxBytes,
      withinMs,
      // oxlint-disable-next-line ren/no-comments -- A folder that the person renamed must not replace the last good copy with an empty one.
      mustExist: true,
      ...(unless && { unless }),
      ...(last && { last: { url: last.url, headers: last.headers } }),
    }).pipe(
      Effect.map((packed): CheckpointResult =>
        packed.isSent
          ? {
              type: "saved",
              key,
              sizeBytes: packed.sizeBytes,
              fingerprint: packed.fingerprint,
              repositories: packed.repositories,
            }
          : { type: "unchanged", key },
      ),
      Effect.catchTag("PackFailedError", (error) => Effect.succeed(failed(error))),
      Effect.catch(() => Effect.succeed(failed({ message: "The device did not answer." }))),
    )
    yield* ren.finishCheckpoint(sessionId, result)
  })

  const run = (sessionId: Session.ID, device: Device): Effect.Effect<void> =>
    copy(sessionId, device).pipe(
      Effect.catch((error) => Effect.logWarning(`No copy of the files of session ${sessionId}: ${error.message}`)),
      Effect.ensuring(Scope.close(device.held, Exit.void)),
      Effect.andThen(
        Effect.suspend(() => {
          const next = waiting.get(sessionId)
          if (next) {
            waiting.set(sessionId, undefined)
            return run(sessionId, next)
          }
          waiting.delete(sessionId)
          return Effect.void
        }),
      ),
    )

  return (sessionId: Session.ID, device: Device) =>
    Effect.suspend(() => {
      if (!waiting.has(sessionId)) {
        waiting.set(sessionId, undefined)
        return run(sessionId, device).pipe(Effect.withErrorReporting, Effect.forkIn(scope), Effect.asVoid)
      }
      const replaced = waiting.get(sessionId)
      waiting.set(sessionId, device)
      return replaced ? Scope.close(replaced.held, Exit.void) : Effect.void
    })
})

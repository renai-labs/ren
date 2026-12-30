export * as DriveLinks from "./drive-links.js"

import type { Session } from "@ren/schema/session"
import { Effect, Option } from "effect"
import { CurrentToken } from "../current-token.js"
import { RenAddress } from "../ren-address.js"
import { DriveCopy } from "@ren/hand-api/drive-copy"

const refused = (error: { readonly _tag: string; readonly message: string }) =>
  new DriveCopy.NoLink({ message: error.message, isFinal: error._tag === "LinkRefusedError" })

export const make = Effect.fnUntraced(function* (url: string) {
  const brainToken = yield* CurrentToken.Service
  const ren = yield* CurrentToken.client(url).pipe(Effect.provide(RenAddress.http))
  const ask = <A, E extends { readonly _tag: string; readonly message: string }, R>(call: Effect.Effect<A, E, R>) =>
    Effect.gen(function* () {
      const token = yield* brainToken.current
      if (Option.isNone(token))
        return yield* new DriveCopy.NoLink({ message: "The brain has no valid token.", isFinal: false })
      return yield* call.pipe(
        CurrentToken.withToken(token.value),
        Effect.timeout(CurrentToken.renAnswersWithin),
        Effect.mapError(refused),
      )
    })
  return (sessionId: Session.ID): DriveCopy.Ren => ({
    list: (input) =>
      ask(
        ren.files["files.list"]({
          params: { id: sessionId },
          query: { kind: input.kind, ...(input.cursor && { cursor: input.cursor }) },
        }),
      ),
    link: (input) => ask(ren.files["files.link"]({ params: { id: sessionId }, payload: input })),
    remove: (input) => ask(ren.files["files.remove"]({ params: { id: sessionId }, payload: input })),
  })
})

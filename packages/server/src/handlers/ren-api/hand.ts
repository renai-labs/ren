import { CallingBrain, RenApi } from "@ren/brain-api/ren-api"
import { legacyHandError, MoveRefusedError } from "@ren/brain-api/errors"
import { AgentMoves } from "@ren/core/agent-moves"
import { Brains } from "@ren/core/brains"
import { SessionMoves } from "@ren/core/session-moves"
import type { Session } from "@ren/schema/session"
import { Effect, Struct } from "effect"
import { HttpServerResponse } from "effect/http"
import { HttpApiBuilder } from "effect/http-api"

const refused = (reason: MoveRefusedError["reason"], message: string) =>
  Effect.fail(new MoveRefusedError({ reason, message }))

export const BrainHandsHandler = HttpApiBuilder.group(RenApi, "hands", (handlers) =>
  Effect.gen(function* () {
    const brain = yield* Brains.Service
    const moves = yield* AgentMoves.Service
    const sessionMoves = yield* SessionMoves.Service
    const access = (
      id: Session.ID,
      query: { readonly unreachable?: string | undefined; readonly features?: string | undefined },
    ) =>
      Effect.flatMap(CallingBrain, (caller) =>
        brain.accessHand(caller, id, {
          unreachable: query.unreachable === "true",
          features: query.features?.split(",") ?? [],
        }),
      )
    const renew = (id: Session.ID) =>
      Effect.flatMap(CallingBrain, (caller) => brain.renewHand(caller, id)).pipe(
        Effect.catchTag("MachineRows.Contended", () => Effect.succeed(HttpServerResponse.empty({ status: 503 }))),
      )
    return handlers
      .handle("hands.access", (request) => access(request.params.id, request.query))
      .handle("hands.renew", (request) => renew(request.params.id))
      .handle("hands.offers", (request) =>
        Effect.flatMap(CallingBrain, (caller) => moves.offers(caller, request.params.id)),
      )
      .handle("hands.move", (request) =>
        Effect.gen(function* () {
          const caller = yield* CallingBrain
          const id = request.params.id
          const allowed = yield* moves.check(
            caller,
            id,
            request.payload,
            brain.flush(id).pipe(
              Effect.as(true),
              Effect.orElseSucceed(() => false),
            ),
          )
          yield* sessionMoves.start({ sessionId: id, ...Struct.pick(allowed, ["to", "files", "asker"]) }).pipe(
            Effect.catchTags({
              "SessionMoves.Refused": (error) => refused("running", error.message),
              "SessionMoves.NotFound": (error) => refused("notInMenu", error.message),
            }),
          )
          const info = yield* brain.handInfo(id)
          if (!info.move) return yield* refused("running", info.failedMove?.reason ?? "The move has ended already.")
          return { ...info.move, checkpoint: allowed.checkpoint }
        }),
      )
      .handle("environments.access", (request) =>
        access(request.params.id, request.query).pipe(Effect.mapError(legacyHandError)),
      )
      .handle("environments.release", (request) => renew(request.params.id))
  }),
)

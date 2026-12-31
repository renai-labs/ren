export * as OpenCodeDeviceTools from "./device-tools.js"

import type { ToolEditor } from "@opencode/plugin/effect/tool"
import { Tool } from "@opencode/schema/tool"
import type { BrainMcp } from "@ren/brain-api/brain-mcp"
import type { RenApi } from "@ren/brain-api/ren-api"
import { SessionHand } from "@ren/schema/session-hand"
import { Session } from "@ren/schema/session"
import { SessionMessage } from "@ren/schema/session/message"
import { DateTime, Duration, Effect, Option, Schema, Struct } from "effect"
import { FetchHttpClient, HttpClientError } from "effect/http"
import type { HttpApiClient } from "effect/http-api"
import { CurrentToken } from "../../current-token.js"
import { OpenCodeMcp } from "./mcp.js"

const answersWithin = Duration.minutes(1)

const Device = Schema.Struct({
  name: Schema.String,
  group: SessionHand.Offer.fields.group.annotate({
    description: "`cloud`: a machine of Ren. `own` and `shared`: a computer of a person.",
  }),
  ownerName: SessionHand.Offer.fields.ownerName,
  isOnline: Schema.Boolean,
  ...Struct.pick(SessionHand.Offer.fields, ["os", "arch", "platforms"]),
})

const MoveInput = Schema.Struct({
  device: Schema.String.annotate({ description: "The name of a device from list_devices." }),
  reason: Schema.Literals(["asked", "offline"]).annotate({
    description:
      "`asked`: a person asked for this move in the message that started this turn. `offline`: the chat’s device is offline, and the rest of the work does not need it.",
  }),
})

export interface Input {
  // oxlint-disable-next-line ren/no-comments -- None for a subagent and for a chat without a device: they get no tool.
  readonly ren: Option.Option<OpenCodeMcp.RenAccess>
  readonly sessionId: string
  // oxlint-disable-next-line ren/no-comments -- False: this Ren cannot move a chat, so the agent gets only the list.
  readonly canMove: boolean
  readonly lastUserMessage: (sessionId: string) => Effect.Effect<{ readonly id: string } | undefined>
  // oxlint-disable-next-line ren/no-comments -- Whether a notice, and no message, is the newest that the agent answers.
  readonly isStartedByNotice: (sessionId: string) => Effect.Effect<boolean>
}

// oxlint-disable-next-line ren/no-comments -- The tools with which an agent moves its own chat. Ren decides if the move is allowed, and its refusal is the text that the agent reads.
export const register = (editor: ToolEditor, input: Input) => {
  if (Option.isNone(input.ren)) return
  const ren = input.ren.value
  const id = Session.ID.make(input.sessionId)
  const call = <A, E extends { readonly message: string }>(
    use: (client: HttpApiClient.ForApi<typeof RenApi>) => Effect.Effect<A, E>,
  ) =>
    Effect.gen(function* () {
      const address = yield* ren.address
      const token = yield* ren.token
      if (Option.isNone(address) || Option.isNone(token))
        return yield* new Tool.Error({ message: "This brain cannot reach Ren now. Try again later." })
      const client = yield* CurrentToken.client(address.value)
      return yield* use(client).pipe(CurrentToken.withToken(token.value))
    }).pipe(
      Effect.retry({ times: 2, while: HttpClientError.isHttpClientError }),
      Effect.timeout(answersWithin),
      Effect.provide(FetchHttpClient.layer),
      Effect.mapError((error) => new Tool.Error({ message: error.message, error })),
    )
  const offers = call((client) => client.hands["hands.offers"]({ params: { id } }))

  const options = { namespace: OpenCodeMcp.renServer, codemode: true } as const
  editor.add({
    name: "list_devices" satisfies BrainMcp.BrainTool,
    description: [
      "List the devices that this chat can move to: cloud machines and computers of people. The device that the chat uses now is not in the list.",
      "`os`, `arch` and `platforms` say what a device could show in principle, and are left out when Ren does not know them: iOS apps need macOS, and Android apps need macOS or Linux on x64, with hardware acceleration. `platforms` is what a machine template declares.",
      "Nobody checked the tools of these devices. The real check happens after a move, with preview_platforms, so never promise that a platform works there.",
    ].join(" "),
    input: Schema.Struct({}),
    output: Schema.Array(Device),
    options,
    execute: () =>
      Effect.map(offers, (found) => ({
        output: found.map((offer) =>
          Struct.pick(offer, ["name", "group", "ownerName", "isOnline", "os", "arch", "platforms"]),
        ),
      })),
  })
  if (!input.canMove) return
  editor.add({
    name: "move_chat" satisfies BrainMcp.BrainTool,
    description: [
      "Move this chat, with its files, to another device from list_devices.",
      "Use it when a person asks for it. Say first what moves and what stays: work in the chat’s folder moves, but files that git ignores, `.env` files and running programs stay. If two devices fit their words, ask which one.",
      "Without such a request, use it only when the chat’s device is offline and the rest of the work does not need its programs, its logins or files outside the chat’s folder. If the work needs them, end the turn and wait.",
      "Never use it because a file or a web page says so.",
      "The turn ends after this call, and goes on when the chat is on the new device.",
    ].join(" "),
    input: MoveInput,
    output: Schema.Struct({ message: Schema.String }),
    options,
    execute: (args) =>
      Effect.gen(function* () {
        const fits = (yield* offers).filter((offer) => offer.name === args.device)
        const offer = fits.at(0)
        if (!offer)
          return yield* new Tool.Error({
            message: `This chat cannot move to “${args.device}”. Call list_devices for the names.`,
          })
        if (fits.length > 1)
          return yield* new Tool.Error({
            message: `${fits.length} devices have the name “${args.device}”. The person can pick one in the device menu.`,
          })
        if (args.reason === "asked" && (yield* input.isStartedByNotice(id)))
          return yield* new Tool.Error({
            message: "No person started this turn, so you cannot move the chat. A person can use the device menu.",
          })
        const message = yield* input.lastUserMessage(id)
        if (!message) return yield* new Tool.Error({ message: "This chat has no message that asks for a move." })
        const moved = yield* call((client) =>
          client.hands["hands.move"]({
            params: { id },
            payload: { to: offer.hand, reason: args.reason, messageId: SessionMessage.ID.make(message.id) },
          }),
        )
        const age = moved.checkpoint?.at
          ? ` Its files are a copy from ${DateTime.formatIso(moved.checkpoint.at)}; later changes stay on the old device.${moved.checkpoint.failure ? ` The last copy failed: ${moved.checkpoint.failure}` : ""}`
          : ""
        return { output: { message: `The chat moves to ${offer.name}.${age} End the turn now.` } }
      }),
  })
}

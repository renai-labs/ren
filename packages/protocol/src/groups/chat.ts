import { Session } from "@ren/schema/session"
import { SessionHand } from "@ren/schema/session-hand"
import { Space } from "@ren/schema/space"
import { SessionMessage } from "@ren/schema/session/message"
import { SessionModel } from "@ren/schema/session/model"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema, OpenApi } from "effect/http-api"
import { MessagesQuery } from "../chat.js"
import {
  ConflictError,
  ForbiddenError,
  InvalidRequestError,
  NotFoundError,
  TooLargeError,
  UnavailableError,
} from "../errors.js"
import { Exposure } from "../exposure.js"
import { Mcp } from "../mcp.js"
import { ActiveOrganization } from "../middleware/active-organization.js"
import { Authentication } from "../middleware/authentication.js"

const forPeople = "Only a person moves a chat with this call. An agent has its own tool, with more rules."

export const ChatGroup = HttpApiGroup.make("chat")
  .add(
    HttpApiEndpoint.post("chat.access", "/sessions/:id/chat", {
      params: { id: Session.ID },
      query: Schema.Struct({
        unreachable: Schema.optional(
          Schema.Literals(["true", "false"]).annotate({
            description:
              "`true` when the client could not reach the brain at the last URL; Ren checks the sandbox first.",
          }),
        ),
      }),
      success: Session.ClientAccess,
      error: NotFoundError,
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "chat.access",
        summary: "Open a session’s chat",
        description:
          "Return the URL of the session’s brain and a short-lived token for the Chat API. Ask again before `expiresAt`.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("chat.messages", "/sessions/:id/messages", {
      params: { id: Session.ID },
      query: MessagesQuery,
      success: SessionMessage.Page,
      error: [NotFoundError, InvalidRequestError, TooLargeError, UnavailableError],
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "chat.messages",
        summary: "List a session's saved messages",
        description:
          "Return a page of the messages Ren saved for the session, newest first, as `session.messages` in the Chat API does. Follow `cursor.next` for older messages. Read this while `chat.access` returns `starting` or `failed`. A staged revert hides its messages. `413` means the page is too large: ask for a smaller `limit`. `503` means Ren is busy: ask again after `retryAfterMs`.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("chat.retry", "/sessions/:id/chat/retry", {
      params: { id: Session.ID },
      payload: Schema.Struct({ message: Schema.optional(Session.FirstMessage) }),
      success: HttpApiSchema.NoContent,
      error: NotFoundError,
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "chat.retry",
        summary: "Retry a failed session",
        description:
          "Start the session’s brain again after `chat.access` returned `failed`, and start the session with `message` as its first message. A session that already started ignores `message`.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("chat.state", "/sessions/:id/state", {
      params: { id: Session.ID },
      success: SessionHand.Info,
      error: NotFoundError,
    })
      .annotateMerge(
        OpenApi.annotations({
          identifier: "chat.state",
          summary: "Get the state of a session’s device",
          description:
            "Return the device that runs the session’s commands, and its state. It wakes nothing. Ask every 10 seconds while a chat is open, and every 2 seconds while the device starts.",
        }),
      )
      .annotate(Mcp.Hidden, "The app reads it for the status line."),
  )
  .add(
    HttpApiEndpoint.post("chat.retryHand", "/sessions/:id/hand/retry", {
      params: { id: Session.ID },
      success: HttpApiSchema.NoContent,
      error: NotFoundError,
    })
      .annotateMerge(
        OpenApi.annotations({
          identifier: "chat.retryHand",
          summary: "Retry a session’s device",
          description:
            "Start the session’s device again after it failed. After a replace that could not take the unpushed work along, try to move that work again, unless the session is busy. A device that works is left alone.",
        }),
      )
      .annotate(Mcp.Hidden, "The Retry button of the status line. An agent’s next command tries the device again."),
  )
  .add(
    HttpApiEndpoint.post("chat.prepare", "/spaces/:id/chat/prepare", {
      params: { id: Space.ID },
      success: HttpApiSchema.NoContent,
      error: NotFoundError,
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "chat.prepare",
        summary: "Wake a space's brain",
        description:
          "Start waking the brain of a space whose chats share one brain, so a new chat there starts faster. Call it when someone begins a new chat. Ren wakes each brain at most once per 5 minutes.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("chat.models", "/sessions/:id/models", {
      params: { id: Session.ID },
      query: Schema.Struct({
        spaceId: Schema.optional(Space.ID).annotate({ description: "The space the session starts in." }),
      }),
      success: SessionModel.Choices,
      error: NotFoundError,
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "chat.models",
        summary: "List models for a new session",
        description:
          "Return the models and variants a session with this ID may start with, before it exists, and its default. Pass one as `model` to `session.create`. Once the session runs, `model.list` in the Chat API lists them.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("chat.hands", "/spaces/:id/hands", {
      params: { id: Space.ID },
      success: SessionHand.Offers,
      error: NotFoundError,
    })
      .annotateMerge(
        OpenApi.annotations({
          identifier: "chat.hands",
          summary: "List the hands of a space’s chats",
          description:
            "Return where a chat of the space can run its file and shell tools, for the caller: the space’s own device, the machine templates of the organization, and each device whose owner allows the space. Pass one as `hand` to `session.create`.",
        }),
      )
      .annotate(Mcp.Hidden, "The app reads it for the device menu."),
  )
  .add(
    HttpApiEndpoint.post("chat.setHand", "/sessions/:id/hand", {
      params: { id: Session.ID },
      payload: SessionHand.SetInput,
      success: SessionHand.Info,
      error: [NotFoundError, ForbiddenError, ConflictError, InvalidRequestError],
    })
      .annotateMerge(
        OpenApi.annotations({
          identifier: "chat.setHand",
          summary: "Change where a chat runs its tools",
          description:
            "Give a chat another hand, one of `chat.hands`. A chat without a message gets it at once. Else Ren starts to move the chat with its work that is not on GitHub, and answers at once: `move` in the answer shows the step. The chat stops only while its files are copied. Another choice before the switch replaces the running move, and the hand that the chat has now ends it. When a step fails, the chat stays where it was, and `failedMove` says why. `409` means that the device is offline, or that the chat has just moved.",
        }),
      )
      .annotate(Mcp.Hidden, forPeople),
  )
  .add(
    HttpApiEndpoint.post("chat.previewHand", "/sessions/:id/hand/preview", {
      params: { id: Session.ID },
      payload: SessionHand.SetInput,
      success: SessionHand.Preview,
      error: [NotFoundError, ConflictError, UnavailableError],
    })
      .annotateMerge(
        OpenApi.annotations({
          identifier: "chat.previewHand",
          summary: "Preview a move to another device",
          description:
            "Count the work of the session that is not on GitHub and name what a move would leave behind. It can wake the session’s device. `503` means that the device did not answer in 25 seconds, so Ren does not know what is there. A move without files is still possible.",
        }),
      )
      .annotate(Mcp.Hidden, forPeople),
  )
  .add(
    HttpApiEndpoint.post("chat.cancelMove", "/sessions/:id/hand/cancel", {
      params: { id: Session.ID },
      payload: SessionHand.CancelInput,
      success: SessionHand.Info,
      error: [NotFoundError, ConflictError],
    })
      .annotateMerge(
        OpenApi.annotations({
          identifier: "chat.cancelMove",
          summary: "Cancel a move to another device",
          description:
            "End a move before its switch. The session stays on its device and continues. `409` means that the session is on its new device already.",
        }),
      )
      .annotate(Mcp.Hidden, forPeople),
  )
  .middleware(ActiveOrganization)
  .middleware(Authentication)
  .annotate(Exposure, "sdk")
  .annotateMerge(OpenApi.annotations({ title: "chat" }))

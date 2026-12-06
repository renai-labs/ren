import { Session } from "@ren/schema/session"
import { OpenApi } from "effect/http-api"
import { Primitive } from "../primitive.js"

export const SessionGroup = Primitive.group(Session.definition, "sdk", [
  Primitive.list(Session.definition).annotateMerge(
    OpenApi.annotations({
      description:
        "Find chats. `search` takes words that must each appear in the title or in a message from a person or an assistant; filter by space, agent, creator, origin (chat, task, schedule, webhook, slack, github, linear), status and dates. Read a chat with chat_messages. Look only through chats the request is about.",
    }),
  ),
  Primitive.get(Session.definition).annotateMerge(
    OpenApi.annotations({ description: "Return one chat: its space, agent, origin, title and status." }),
  ),
  Primitive.create(Session.definition).annotateMerge(
    OpenApi.annotations({
      description:
        "Start a new chat in a space with a first message that stands alone, optionally for one of the space's agents or with a model. Use it to hand separate work to the team's agents when a person asks, and link the new chat in your reply.",
    }),
  ),
  Primitive.archive(Session.definition).annotateMerge(
    OpenApi.annotations({
      description: "Archive a chat. Only on a clear ask, and never a chat that someone else is using.",
    }),
  ),
  Primitive.action(Session.definition, "prompt", { invalid: true }).annotateMerge(
    OpenApi.annotations({
      summary: "Send a message into another chat",
      description:
        "Send a message into another existing chat, as the person you act for, to hand it work or tell it something. It queues behind that chat’s current turn and starts a turn when the chat is idle. Use it only when a person asked you to tell or ask that chat something; find the chat with session_list first. The other chat sees that the message came from this chat.",
    }),
  ),
])

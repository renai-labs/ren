import { Webhook } from "@ren/schema/webhook"
import { WebhookRequest } from "@ren/schema/webhook-request"
import { OpenApi } from "effect/http-api"
import { Mcp } from "../mcp.js"
import { Primitive } from "../primitive.js"

const secret =
  "W18: only settings shows a stored signing secret again. An agent sees a secret only when it sets one, to give it to the provider."

export const WebhookGroup = Primitive.group(Webhook.definition, "sdk", [
  Primitive.list(Webhook.definition).annotateMerge(
    OpenApi.annotations({
      description:
        "List a space's webhooks with their URL, mode (listening, shown as Debug, or live), agent and last request.",
    }),
  ),
  Primitive.get(Webhook.definition).annotateMerge(
    OpenApi.annotations({
      description:
        "Return one webhook with its URL, mode, message, parser, agent, owner and, for a preset, its app's setup steps.",
    }),
  ),
  Primitive.create(Webhook.definition).annotateMerge(
    OpenApi.annotations({
      description:
        "Create a webhook in a space. It starts in debug mode (`listening`): Ren records requests and starts no session. Then: 1. Give the URL to the user. 2. If the provider signs its requests, set the signature check, then set the signing secret with `webhook_setSigningSecret`. Without a value, Ren makes one and returns it once: put it into the provider’s webhook settings, through the provider’s app when you can, and never write it in the chat, memory or a file. 3. After a real request arrives, check the parser with `webhook_test`. 4. Make it live with `webhook_update`.",
    }),
  ),
  Primitive.update(Webhook.definition).annotateMerge(
    OpenApi.annotations({
      description:
        'Change a webhook\'s message, parser, agent or mode. Set `mode: "live"` only after webhook_test passes on real recorded requests; live needs its owner and agent in the space, and a signing secret when its signature needs one. A change to the message, parser or agent makes the person you act for its owner.',
    }),
  ),
  Primitive.archive(Webhook.definition).annotateMerge(
    OpenApi.annotations({
      description:
        "Delete a webhook: its URL stops answering. Only on a clear ask; to pause one, set its mode back to listening.",
    }),
  ),
  Primitive.action(Webhook.definition, "rotateUrl").annotateMerge(
    OpenApi.annotations({
      description:
        "Give a webhook a new URL when the old one leaked. The service must be updated with the new URL, or its requests stop arriving.",
    }),
  ),
  Primitive.action(Webhook.definition, "setSigningSecret").annotateMerge(
    OpenApi.annotations({
      description:
        "Set a webhook’s signing secret. Without `secret`, Ren makes one and returns it once; give it to the provider and nowhere else. Pass `secret` when the provider made the secret.",
    }),
  ),
  Primitive.action(Webhook.definition, "revealSigningSecret").annotate(Mcp.Hidden, secret),
  Primitive.action(Webhook.definition, "test").annotateMerge(
    OpenApi.annotations({
      description:
        "Run a parser on recorded requests, and show which ones start a session, which are ignored and which break. Use it before you make a webhook live.",
    }),
  ),
  Primitive.action(Webhook.definition, "replay").annotateMerge(
    OpenApi.annotations({
      description: "Send the requests that were recorded in debug mode to their sessions. The webhook must be live.",
    }),
  ),
])

export const WebhookRequestGroup = Primitive.group(WebhookRequest.definition, "sdk", [
  Primitive.list(WebhookRequest.definition).annotateMerge(
    OpenApi.annotations({
      description: "List the requests that a webhook received, newest first, without their bodies.",
    }),
  ),
  Primitive.action(WebhookRequest.definition, "get").annotateMerge(
    OpenApi.annotations({
      description: "Get one request with its headers and body. Use it to find the paths for the parser.",
    }),
  ),
])

import { Webhooks } from "@ren/core/webhooks"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { Api } from "../../api.js"
import { Primitive } from "../../primitive.js"

export const WebhookHandler = HttpApiBuilder.group(Api, "webhook", (handlers) =>
  Effect.gen(function* () {
    const webhooks = yield* Webhooks.Service
    return handlers
      .handle("webhook.list", Primitive.list(webhooks.list))
      .handle("webhook.get", Primitive.get(webhooks.get))
      .handle("webhook.create", Primitive.create(webhooks.create))
      .handle("webhook.update", Primitive.update(webhooks.update))
      .handle("webhook.archive", Primitive.archive(webhooks.archive))
      .handle("webhook.rotateUrl", Primitive.action(webhooks.rotateUrl))
      .handle("webhook.setSigningSecret", Primitive.action(webhooks.setSigningSecret))
      .handle("webhook.revealSigningSecret", Primitive.action(webhooks.revealSigningSecret))
      .handle("webhook.test", Primitive.action(webhooks.test))
      .handle("webhook.replay", Primitive.action(webhooks.replay))
      .handle("webhook.requestSetup", Primitive.action(webhooks.requestSetup))
  }),
)

export const WebhookRequestHandler = HttpApiBuilder.group(Api, "webhook-request", (handlers) =>
  Effect.gen(function* () {
    const webhooks = yield* Webhooks.Service
    return handlers
      .handle("webhook-request.list", Primitive.list(webhooks.requests.list))
      .handle("webhook-request.get", Primitive.action(webhooks.requests.get))
  }),
)

export * as SignupNotice from "./signup-notice.js"

import type { Auth } from "@ren/schema/auth"
import { Config, Context, Effect, Layer, Option, Redacted } from "effect"
import { HttpClient, HttpClientRequest } from "effect/http"

export interface User {
  readonly id: Auth.UserID
  readonly email: string
  readonly name: string
}

export interface Interface {
  readonly announce: (user: User) => Effect.Effect<void>
}

export class Service extends Context.Service<Service, Interface>()("@ren/core/SignupNotice") {}

const escaped = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const client = HttpClient.filterStatusOk(yield* HttpClient.HttpClient)
    const webhook = Option.filter(
      yield* Config.option(Config.Redacted("SLACK_SIGNUP_WEBHOOK_URL")),
      (value) => Redacted.value(value) !== "",
    )
    return Service.of({
      announce: Effect.fn("SignupNotice.announce")(function* (user: User) {
        if (Option.isNone(webhook)) return
        yield* HttpClientRequest.post(Redacted.value(webhook.value)).pipe(
          HttpClientRequest.bodyJsonUnsafe({
            text: escaped(
              `:wave: New signup — ${user.name.trim() || "(no name)"} <${user.email}> (id: \`${user.id}\`)`,
            ),
            unfurl_links: false,
            unfurl_media: false,
          }),
          client.execute,
          Effect.timeout("10 seconds"),
          Effect.catch((cause) =>
            Effect.logError("Signup notice did not reach Slack", cause).pipe(
              Effect.annotateLogs({ "user.id": user.id }),
            ),
          ),
        )
      }),
    })
  }),
)

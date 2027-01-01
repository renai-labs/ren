export * as Presence from "./presence.js"

import { DeviceApi } from "@ren/hand-api/device-api"
import { Config, Context, type DateTime, Effect, Layer, Schema } from "effect"
import { HttpClient } from "effect/http"
import { HttpApiClient } from "effect/http-api"

export class Unanswered extends Schema.TaggedError<Unanswered>()("Presence.Unanswered", {
  message: Schema.String,
}) {}

export interface Report {
  readonly token: string
  readonly isOnline: boolean
  readonly at: DateTime.Utc
}

export interface Interface {
  readonly report: (report: Report) => Effect.Effect<"accepted" | "refused", Unanswered>
}

export class Service extends Context.Service<Service, Interface>()("@ren/relay/Presence") {}

export const layerHttp = Layer.effect(
  Service,
  Effect.gen(function* () {
    const presence = yield* HttpApiClient.group(DeviceApi.Api, {
      group: "presence",
      httpClient: yield* HttpClient.HttpClient,
      baseUrl: yield* Config.String("REN_URL"),
    })
    return Service.of({
      report: (report) =>
        presence["presence.report"]({
          headers: { authorization: `Bearer ${report.token}` },
          payload: { isOnline: report.isOnline, at: report.at },
        }).pipe(
          Effect.as("accepted" as const),
          Effect.catchTag("ReportRefusedError", () => Effect.succeed("refused" as const)),
          Effect.mapError((error) => new Unanswered({ message: `Ren did not take the report: ${error._tag}` })),
        ),
    })
  }),
)

export * as Connections from "./connections.js"

import { AppProfile } from "@ren/schema/app-profile"
import { Effect, Option, Schema } from "effect"
import { Binding } from "./binding.js"
import { Info } from "./info.js"
import { RenApi } from "./ren.js"
import type { RenRpc } from "./rpc.js"

class ConnectError extends Schema.TaggedError<ConnectError>()("Connections.ConnectError", {
  message: Schema.String,
}) {}

const Options = Schema.Struct({ appUrl: Schema.optional(Schema.String) })

const severity: Record<AppProfile.ItemStatus, number> = { reconnect: 0, missing: 1, unavailable: 2, ok: 3 }

// oxlint-disable-next-line ren/no-comments -- The apps a new chat of the selected space reaches, as the web app's apps of a space; a sign-in finishes in the browser, everything else in the web app.
export const make = (options: Readonly<Record<string, unknown>>) =>
  Effect.gen(function* () {
    const ren = yield* RenApi.Service
    const bindings = yield* Binding.Service
    const app = Info.webApp(
      ren.server,
      Schema.decodeUnknownOption(Options)(options).pipe(
        Option.flatMapNullishOr((value) => value.appUrl),
        Option.getOrUndefined,
      ),
    )
    const failed = (message: string) => () => new ConnectError({ message })

    const reached = Effect.gen(function* () {
      const client = yield* ren.client
      const spaceId = yield* bindings.space
      const reach = yield* client["app-profile-reach"].space
        .profiles({ id: spaceId })
        .pipe(Effect.mapError(failed("Could not read the Ren space’s apps.")))
      return { spaceId, profiles: reach.profiles }
    })

    const list = Effect.gen(function* () {
      const space = yield* reached
      return {
        apps: space.profiles.map((profile) => {
          const required = profile.items.filter((item) => !item.optional)
          const nextSignIn = required
            .flatMap((item) =>
              item.status !== "ok" && (item.kind === "oauth" || item.kind === "provider") && "mcp" in item.item
                ? [item.item.mcp]
                : [],
            )
            .at(0)
          return {
            profileId: profile.id,
            appId: profile.appId,
            name: profile.name,
            status: required.reduce<AppProfile.ItemStatus>(
              (worst, item) => (severity[item.status] < severity[worst] ? item.status : worst),
              "ok",
            ),
            ...(nextSignIn && { nextSignIn }),
          }
        }),
        web: `${app}/spaces/${space.spaceId}/apps`,
      } satisfies RenRpc.AppList
    })

    const connect = Effect.fn("Connections.connect")(function* (profileId: string, mcp: string) {
      const client = yield* ren.client
      const id = yield* Schema.decodeUnknownEffect(AppProfile.ID)(profileId).pipe(
        Effect.mapError(failed(`${profileId} is not an app profile.`)),
      )
      const result = yield* client["credential-connect"].credential
        .connect({ profileId: id, item: { mcp }, reconnect: true })
        .pipe(
          Effect.mapError(
            (error) => new ConnectError({ message: `Ren could not start the sign-in: ${error.message}` }),
          ),
        )
      return { ...("redirectUrl" in result && { url: result.redirectUrl }) }
    })

    return { list, connect }
  })

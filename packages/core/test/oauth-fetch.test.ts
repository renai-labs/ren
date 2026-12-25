import { expect } from "bun:test"
import { ConfigProvider, Effect, Layer } from "effect"
import { createServer } from "node:net"
import { OAuthFetch } from "../src/oauth-fetch.js"
import { testEffect } from "./lib/effect.js"

const it = testEffect(Layer.empty)

const listening = Effect.acquireRelease(
  Effect.promise(async () => {
    const state = { connections: 0 }
    const server = createServer((socket) => {
      state.connections += 1
      socket.destroy()
    })
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
    const address = server.address()
    if (!address || typeof address === "string") throw new Error("expected a port")
    return { state, server, port: address.port }
  }),
  (found) => Effect.promise(() => new Promise((resolve) => found.server.close(resolve))),
)

const refusal = (url: string, integrationsUrl: string) =>
  OAuthFetch.Service.use((http) => Effect.tryPromise({ try: () => http.fetch(url), catch: String })).pipe(
    Effect.flip,
    Effect.provide(
      OAuthFetch.layerPublic.pipe(
        Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ REN_INTEGRATIONS_URL: integrationsUrl }))),
      ),
    ),
  )

it.live("a sign-in request reaches a private address only at the integrations service's own origin", () =>
  Effect.gen(function* () {
    const own = yield* listening
    const other = yield* listening
    const integrationsUrl = `https://127.0.0.1:${own.port}`
    expect(yield* refusal(`${integrationsUrl}/token`, integrationsUrl)).not.toContain("private or reserved address")
    expect(yield* refusal(`https://127.0.0.1:${other.port}/token`, integrationsUrl)).toContain(
      "private or reserved address",
    )
    expect(yield* refusal(`https://localhost:${own.port}/token`, integrationsUrl)).toContain(
      "private or reserved address",
    )
    expect([own.state.connections, other.state.connections]).toEqual([1, 0])
  }),
)

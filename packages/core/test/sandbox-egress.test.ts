import { afterAll, describe, expect } from "bun:test"
import { Testing } from "@ren/db/testing"
import { Brain } from "@ren/schema/brain"
import { Signature } from "@ren/schema/signature"
import { ConfigProvider, Context, Effect, Exit, Layer, Option, Schema } from "effect"
import { FetchHttpClient } from "effect/http"
import { CredentialCallers } from "../src/credential-callers.js"
import { EgressControl } from "../src/egress-control.js"
import { Envelope } from "../src/envelope.js"
import { SandboxEgress } from "../src/sandbox-egress.js"
import { Signer } from "../src/signer.js"
import { testEffect } from "./lib/effect.js"
import { Seed } from "./lib/seed.js"

const invalidations: Array<unknown> = []
const egress = Bun.serve({
  port: 0,
  fetch: async (request) => {
    invalidations.push(await request.json())
    return new Response(null, { status: 204 })
  },
})
afterAll(() => egress.stop(true))

const key = await Effect.runPromise(Signature.generate("brain"))

const config = (envelope: boolean) =>
  ConfigProvider.layer(
    ConfigProvider.fromUnknown({
      ...(envelope && {
        ENVELOPE_KEYS: JSON.stringify([
          { id: "local:test", key: Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url") },
        ]),
      }),
      BRAIN_KEYS: JSON.stringify([
        { id: key.privateKey.id, key: Schema.encodeSync(Schema.Uint8ArrayFromBase64Url)(key.privateKey.key) },
      ]),
      EGRESS_PROXY_ADDRESS: "egress.example.com:1080",
      EGRESS_CONTROL_URLS: `http://127.0.0.1:${egress.port}`,
    }),
  )

const layer = (options: { readonly envelope: boolean }) =>
  SandboxEgress.layer.pipe(
    Layer.provideMerge(CredentialCallers.layer),
    Layer.provideMerge(Layer.mergeAll(Signer.layerLocal, Envelope.layerLocal, EgressControl.layerHttp)),
    Layer.provideMerge(Testing.layer),
    Layer.provide(FetchHttpClient.layer),
    Layer.provide(config(options.envelope)),
  )

const it = testEffect(layer({ envelope: true }))

describe("SandboxEgress", () => {
  it.live("Ren does not start with an egress but no ENVELOPE_KEYS, so no brain waits forever in creating", () =>
    Effect.gen(function* () {
      const built = yield* Effect.promise(() =>
        Effect.runPromiseExit(Effect.scoped(Layer.build(layer({ envelope: false })))),
      )
      expect(Exit.isFailure(built)).toBe(true)
      expect(String(Exit.isFailure(built) ? built.cause : "")).toContain("ENVELOPE_KEYS")
    }),
  )

  it.live("retire revokes the brain's proxy login at once and tells the egress to close its connections", () =>
    Effect.gen(function* () {
      const sandboxEgress = yield* SandboxEgress.Service
      const callers = yield* CredentialCallers.Service
      const owner = yield* Seed.owner()
      const brainId = Brain.ID.create()
      yield* Seed.session({ ...owner, brainId })
      const route = yield* sandboxEgress.routeFor(
        { workload: { kind: "brain", id: brainId, generation: 1 }, organizationId: owner.organizationId },
        { canForward: true },
      )
      const proxy = Option.flatMap(route, (found) => found.proxy)
      if (Option.isNone(proxy)) return yield* Effect.die(new Error("expected a proxy"))
      invalidations.length = 0
      yield* sandboxEgress.retire({ kind: "brain", id: brainId })
      expect(
        yield* callers.verify({ kind: "ProxyLogin", username: proxy.value.username, password: proxy.value.password }),
      ).toEqual({ ok: false, reason: "generation_retired" })
      expect(invalidations).toEqual([{ login: proxy.value.username }])
    }),
  )

  it.live(
    "a generation keeps the mode it got first: EGRESS_MODE decides only for the next generation, and a split one without EGRESS_FORWARD_URL is replaced",
    () =>
      Effect.gen(function* () {
        const callers = yield* CredentialCallers.Service
        const owner = yield* Seed.owner()
        const brainId = Brain.ID.create()
        yield* Seed.session({ ...owner, brainId })
        const egressWith = (config: Readonly<Record<string, string>>) =>
          Layer.build(
            Layer.fresh(SandboxEgress.layer).pipe(
              Layer.provide(
                ConfigProvider.layer(
                  ConfigProvider.fromUnknown({ EGRESS_PROXY_ADDRESS: "egress.example.com:1080", ...config }),
                ),
              ),
            ),
          ).pipe(Effect.map((context) => Context.get(context, SandboxEgress.Service)))
        const forwardUrl = "https://egress.ren.test"
        const split = yield* egressWith({ EGRESS_MODE: "split", EGRESS_FORWARD_URL: forwardUrl })
        const proxy = yield* egressWith({ EGRESS_MODE: "proxy", EGRESS_FORWARD_URL: forwardUrl })
        const withoutUrl = yield* egressWith({})
        const machine = (generation: number) => ({
          workload: { kind: "brain" as const, id: brainId, generation },
          organizationId: owner.organizationId,
        })
        const kinds = (
          route: Option.Option<{ readonly proxy: Option.Option<unknown>; readonly forward: Option.Option<unknown> }>,
        ) =>
          Option.map(route, (found) => ({ proxy: Option.isSome(found.proxy), forward: Option.isSome(found.forward) }))
        const loginOf = (
          route: Option.Option<{
            readonly forward: Option.Option<{ readonly username: string; readonly url: string }>
          }>,
        ) => Option.getOrThrow(Option.flatMap(route, (found) => found.forward))

        const first = yield* split.routeFor(machine(1), { canForward: true })
        expect(kinds(first)).toEqual(Option.some({ proxy: false, forward: true }))
        expect(loginOf(first).url).toBe(forwardUrl)
        const switched = yield* proxy.routeFor(machine(1), { canForward: true })
        expect(loginOf(switched).username).toBe(loginOf(first).username)
        expect(yield* withoutUrl.routeFor(machine(1), { canForward: true })).toEqual(Option.none())

        const second = yield* proxy.routeFor(machine(2), { canForward: true })
        expect(kinds(second)).toEqual(Option.some({ proxy: true, forward: false }))
        expect(kinds(yield* split.routeFor(machine(2), { canForward: true }))).toEqual(
          Option.some({ proxy: true, forward: false }),
        )
        const retired = loginOf(first)
        expect(
          yield* callers.verify({
            kind: "ProxyLogin",
            username: retired.username,
            password: Option.getOrThrow(Option.flatMap(first, (found) => found.forward)).password,
          }),
        ).toEqual({ ok: false, reason: "generation_retired" })

        expect(kinds(yield* split.routeFor(machine(3), { canForward: false }))).toEqual(
          Option.some({ proxy: true, forward: false }),
        )
      }),
  )
})

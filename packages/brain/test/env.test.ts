import { describe, expect } from "bun:test"
import { Effect, Layer } from "effect"
import { CredentialEnv } from "../src/credential-env.js"
import { testEffect } from "@ren/executor/testing"

const it = testEffect(CredentialEnv.layer)

describe("CredentialEnv (HR18)", () => {
  it.effect("each pull's env vars apply at once, an addition and a removal alike", () =>
    Effect.gen(function* () {
      const env = yield* CredentialEnv.Service
      yield* env.apply({ variables: {}, placeholders: { STRIPE_API_KEY: "ren:STRIPE_API_KEY" } })
      const running = yield* env.current
      yield* env.apply({ variables: {}, placeholders: { LINEAR_API_KEY: "ren:LINEAR_API_KEY" } })
      expect(running.placeholders).toEqual({ STRIPE_API_KEY: "ren:STRIPE_API_KEY" })
      expect((yield* env.current).placeholders).toEqual({ LINEAR_API_KEY: "ren:LINEAR_API_KEY" })
    }),
  )

  it.effect("a pull's decrypt list reaches the machine's forwarder at once and goes to the hands with the env", () =>
    Effect.gen(function* () {
      const written: Array<unknown> = []
      const env = yield* CredentialEnv.Service.pipe(
        Effect.provide(
          Layer.fresh(CredentialEnv.layer).pipe(
            Layer.provide(
              Layer.succeed(CredentialEnv.DecryptListWriter, (list) => Effect.sync(() => void written.push(list))),
            ),
          ),
        ),
      )
      const decryptList = { hosts: ["api.github.com"], ports: [8443], includesAnyHost: false }
      yield* env.apply({ variables: {}, placeholders: {}, decryptList })
      expect(written).toEqual([decryptList])
      expect((yield* env.current).decryptList).toEqual(decryptList)
    }),
  )
})

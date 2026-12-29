import { expect, test } from "bun:test"
import { Brain } from "@ren/schema/brain"
import { Machine } from "@ren/schema/machine"
import { Effect, Option } from "effect"
import { TestClock } from "effect/testing"
import { HandToken } from "../src/hand-token.js"
import { Signature } from "@ren/schema/signature"

const pair = await Effect.runPromise(Signature.generate("active"))
const now = 1_800_000_000
const claims = { machine: Machine.ID.create(), brain: Brain.ID.create(), exp: now + 60 }
const verify = (token: string) =>
  Effect.runPromise(
    TestClock.setTime(now * 1000).pipe(
      Effect.andThen(HandToken.verify([pair.publicKey], token)),
      Effect.provide(TestClock.layer()),
    ),
  )

test("never accepts a token of another type", async () => {
  const token = await Effect.runPromise(
    Signature.sign(pair.privateKey, { ...HandToken.oldPayload(claims), typ: "brain" }),
  )
  expect(await verify(token)).toEqual(Option.none())
})

test("for a machine with an old id Ren signs the claims that an executor from before the machine ids reads", async () => {
  const wire = {
    typ: "environment",
    environment: HandToken.oldId(claims.machine),
    brain: claims.brain,
    exp: claims.exp,
  }
  expect<object>(HandToken.oldPayload(claims)).toEqual(wire)
  const token = await Effect.runPromise(Signature.sign(pair.privateKey, wire))
  expect(Option.map(await verify(token), HandToken.machineOf)).toEqual(Option.some(claims.machine))
})

test("reads the claims with a machine id, and only with all that a new token must say", async () => {
  const wire = HandToken.payload({ ...claims, generation: 1, brainGeneration: 1, iat: now })
  const sign = (payload: Parameters<typeof Signature.sign>[1]) =>
    Effect.runPromise(Signature.sign(pair.privateKey, payload))
  expect(Option.map(await verify(await sign(wire)), HandToken.machineOf)).toEqual(Option.some(claims.machine))
  expect(await verify(await sign({ typ: "hand", ...claims, generation: 1 }))).toEqual(Option.none())
})

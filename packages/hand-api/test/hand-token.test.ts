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
  const token = await Effect.runPromise(Signature.sign(pair.privateKey, { ...HandToken.payload(claims), typ: "brain" }))
  expect(await verify(token)).toEqual(Option.none())
})

test("the claims keep the names that a Ren and a machine of another version use", async () => {
  const wire = { typ: "environment", environment: claims.machine, brain: claims.brain, exp: claims.exp }
  expect<object>(HandToken.payload(claims)).toEqual(wire)
  const token = await Effect.runPromise(Signature.sign(pair.privateKey, wire))
  expect(Option.map(await verify(token), (found) => found.machine)).toEqual(Option.some(claims.machine))
})

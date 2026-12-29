import { expect, test } from "bun:test"
import { Machine } from "@ren/schema/machine"
import { Signature } from "@ren/schema/signature"
import { Config, ConfigProvider, Effect, Option, Schema } from "effect"
import { ExecutorVariables } from "../src/executor-variables.js"
import { HandToken } from "../src/hand-token.js"

const pair = await Effect.runPromise(Signature.generate("active"))
const machine = Machine.ID.create()
const encodedKeys = Schema.encodeSync(Signature.PublicKeys)([pair.publicKey])

const read = (variables: Readonly<Record<string, string>>) =>
  Effect.runPromise(
    Config.all(ExecutorVariables.config).pipe(
      Effect.provide(ConfigProvider.layer(ConfigProvider.fromUnknown(variables))),
    ),
  )

const expected = { machineId: machine, generation: Option.some(3), publicKeys: [pair.publicKey] as const }

test("a machine gets each variable under both names, so an executor of either version starts", async () => {
  const variables = ExecutorVariables.make(machine, [pair.publicKey], { generation: 3 })
  expect(variables).toEqual({
    EXECUTOR_MACHINE_ID: machine,
    EXECUTOR_ENVIRONMENT_ID: HandToken.oldId(machine),
    EXECUTOR_MACHINE_GENERATION: "3",
    EXECUTOR_ENVIRONMENT_GENERATION: "3",
    HAND_PUBLIC_KEYS: encodedKeys,
    ENVIRONMENT_PUBLIC_KEYS: encodedKeys,
  })
  expect(await read(variables)).toEqual(expected)
})

test("an executor starts on a machine that has only the old names", async () => {
  expect(
    await read({
      EXECUTOR_ENVIRONMENT_ID: HandToken.oldId(machine),
      EXECUTOR_ENVIRONMENT_GENERATION: "3",
      ENVIRONMENT_PUBLIC_KEYS: encodedKeys,
    }),
  ).toEqual(expected)
})

export * as ExecutorVariables from "./executor-variables.js"

import { Identifier } from "@ren/schema/identifier"
import { Machine } from "@ren/schema/machine"
import { Config, Schema } from "effect"
import { Signature } from "@ren/schema/signature"
import { HandToken } from "./hand-token.js"

export const machineId = "EXECUTOR_MACHINE_ID"

export const generation = "EXECUTOR_MACHINE_GENERATION"

export const publicKeys = "HAND_PUBLIC_KEYS"

// oxlint-disable-next-line ren/no-comments -- An executor that knows only these can start on a new machine, and a machine from before the new names has only these.
export const old = {
  machineId: "EXECUTOR_ENVIRONMENT_ID",
  generation: "EXECUTOR_ENVIRONMENT_GENERATION",
  publicKeys: "ENVIRONMENT_PUBLIC_KEYS",
} as const

export const config = {
  machineId: Config.schema(Machine.ID, machineId).pipe(
    Config.orElse(() =>
      Config.map(Config.String(old.machineId), (id) => Machine.ID.make(`mch_${Identifier.suffix(id)}`)),
    ),
  ),
  generation: Config.option(Config.Int(generation).pipe(Config.orElse(() => Config.Int(old.generation)))),
  publicKeys: Config.schema(Signature.PublicKeys, publicKeys).pipe(
    Config.orElse(() => Config.schema(Signature.PublicKeys, old.publicKeys)),
  ),
}

export const make = (
  machine: Machine.ID,
  keys: readonly [Signature.PublicKey, ...ReadonlyArray<Signature.PublicKey>],
  options: { readonly generation?: number } = {},
): Readonly<Record<string, string>> => {
  const encodedKeys = Schema.encodeSync(Signature.PublicKeys)(keys)
  return {
    [machineId]: machine,
    [old.machineId]: HandToken.oldId(machine),
    [publicKeys]: encodedKeys,
    [old.publicKeys]: encodedKeys,
    ...(options.generation && {
      [generation]: String(options.generation),
      [old.generation]: String(options.generation),
    }),
  }
}

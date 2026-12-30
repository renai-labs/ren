export * as HandToken from "./hand-token.js"

import { Brain } from "@ren/schema/brain"
import { Hand } from "@ren/schema/hand"
import { Machine } from "@ren/schema/machine"
import { type DateTime, Schema, Struct } from "effect"
import { Signature } from "@ren/schema/signature"

export interface Claims extends Schema.Schema.Type<typeof Claims> {}
export const Claims = Schema.Struct({
  typ: Schema.Literal("hand"),
  kid: Schema.NonEmptyString,
  machine: Machine.ID,
  generation: Schema.Int,
  brain: Brain.ID,
  brainGeneration: Schema.Int,
  iat: Schema.Int,
  exp: Schema.Int,
}).annotate({ identifier: "HandToken.Claims" })

export interface OldClaims extends Schema.Schema.Type<typeof OldClaims> {}
export const OldClaims = Schema.Struct({
  typ: Schema.Literal("environment"),
  kid: Schema.NonEmptyString,
  environment: Schema.String.check(Schema.isStartingWith("env_")),
  generation: Schema.optionalKey(Schema.Int),
  brain: Brain.ID,
  brainGeneration: Schema.optionalKey(Schema.Int),
  iat: Schema.optionalKey(Schema.Int),
  exp: Schema.Int,
}).annotate({ identifier: "HandToken.OldClaims" })

export const Accepted = Schema.Union([Claims, OldClaims])
export type Accepted = typeof Accepted.Type

export interface UpdateClaims extends Schema.Schema.Type<typeof UpdateClaims> {}
export const UpdateClaims = Schema.Struct({
  typ: Schema.Literal("executor-update"),
  kid: Schema.NonEmptyString,
  machine: Machine.ID,
  generation: Schema.Int,
  exp: Schema.Int,
}).annotate({ identifier: "HandToken.UpdateClaims" })

export interface RefuseClaims extends Schema.Schema.Type<typeof RefuseClaims> {}
export const RefuseClaims = Schema.Struct({
  ...UpdateClaims.fields,
  typ: Schema.Literal("executor-refuse"),
}).annotate({ identifier: "HandToken.RefuseClaims" })

export const lifetimeSeconds = {
  hand: 15 * 60,
  update: 5 * 60,
  refuse: 5 * 60,
} as const

export const oldId = (machine: Machine.ID) => Hand.ID.make(`env_${machine.slice("mch_".length)}`)

export const machineOf = (claims: Accepted) =>
  claims.typ === "hand" ? claims.machine : Machine.ofHand(Hand.ID.make(claims.environment))

export const payload = (claims: Omit<Claims, "typ" | "kid">) => ({ ...claims, typ: "hand" })

interface OldSubject extends Omit<OldClaims, "typ" | "kid" | "environment"> {
  readonly machine: Machine.ID
}

// oxlint-disable-next-line ren/no-comments -- For a machine that has an old id. Its executor can be from before the new form, which it refuses.
export const oldPayload = (subject: OldSubject) => ({
  ...Struct.omit(subject, ["machine"]),
  environment: oldId(subject.machine),
  typ: "environment",
})

export const sign = (key: Signature.PrivateKey, subject: OldSubject) => Signature.sign(key, oldPayload(subject))

export const verify = <E = never>(
  keys: ReadonlyArray<Signature.PublicKey>,
  token: string,
  options: { readonly onExpired?: (claims: Accepted, now: DateTime.Utc) => E | undefined } = {},
) => Signature.verify(keys, Accepted, token, options)

export const updatePayload = (claims: Omit<UpdateClaims, "typ" | "kid">) => ({ ...claims, typ: "executor-update" })

const RenClaims = Schema.Union([RefuseClaims, UpdateClaims])

// oxlint-disable-next-line ren/no-comments -- The token of a call that only Ren makes. Its type says for which call it is good.
export const verifyRen = (keys: ReadonlyArray<Signature.PublicKey>, token: string) =>
  Signature.verify(keys, RenClaims, token)

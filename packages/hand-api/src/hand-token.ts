export * as HandToken from "./hand-token.js"

import { Brain } from "@ren/schema/brain"
import { Machine } from "@ren/schema/machine"
import { Schema, Struct } from "effect"
import { Signature } from "@ren/schema/signature"

export interface Claims extends Schema.Schema.Type<typeof Claims> {}
export const Claims = Schema.Struct({
  typ: Schema.Literal("environment"),
  kid: Schema.NonEmptyString,
  machine: Machine.ID,
  brain: Brain.ID,
  generation: Schema.optionalKey(Schema.Int).annotate({
    description:
      "The generation of the machine the token is for. An executor that knows its generation refuses a token for another one, so a machine that a shutdown or a replace retired takes no calls from tokens Ren signs later.",
  }),
  exp: Schema.Int,
})
  .pipe(Schema.encodeKeys({ machine: "environment" }))
  .annotate({ identifier: "HandToken.Claims" })

export const payload = (claims: Omit<Claims, "typ" | "kid">) => ({
  ...Struct.omit(claims, ["machine"]),
  environment: claims.machine,
  typ: "environment",
})

export const sign = (key: Signature.PrivateKey, claims: Omit<Claims, "typ" | "kid">) =>
  Signature.sign(key, payload(claims))

export const verify = (keys: ReadonlyArray<Signature.PublicKey>, token: string) => Signature.verify(keys, Claims, token)

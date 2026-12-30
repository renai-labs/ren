export * as Signature from "./signature.js"

import { Clock, DateTime, Effect, Option, Predicate, Result, Schema } from "effect"
import { decodeProtectedHeader, errors, jwtVerify, SignJWT } from "jose"

const keyAlgorithm = "Ed25519"
const tokenAlgorithm = "EdDSA"
const publicKeyBytes = 32
const privateKeyBytes = 48

const bytes = (length: number) =>
  Schema.Uint8ArrayFromBase64Url.check(
    Schema.makeFilter((value) => value.length === length || `${length} bytes in base64url`),
  )

export interface PublicKey extends Schema.Schema.Type<typeof PublicKey> {}
export const PublicKey = Schema.Struct({
  id: Schema.NonEmptyString,
  key: bytes(publicKeyBytes),
}).annotate({ identifier: "Signature.PublicKey" })

export interface PrivateKey extends Schema.Schema.Type<typeof PrivateKey> {}
export const PrivateKey = Schema.Struct({
  id: Schema.NonEmptyString,
  key: bytes(privateKeyBytes),
}).annotate({ identifier: "Signature.PrivateKey" })

const hasUniqueIds = Schema.makeFilter(
  (keys: ReadonlyArray<{ readonly id: string }>) =>
    new Set(keys.map((key) => key.id)).size === keys.length || "key ids must be unique",
)

export const PublicKeys = Schema.fromJsonString(Schema.NonEmptyArray(PublicKey).check(hasUniqueIds)).annotate({
  identifier: "Signature.PublicKeys",
})

export const PrivateKeys = Schema.fromJsonString(Schema.NonEmptyArray(PrivateKey).check(hasUniqueIds)).annotate({
  identifier: "Signature.PrivateKeys",
})

export const generate = Effect.fn("Signature.generate")(function* (id: string) {
  const pair = yield* Effect.promise(() => crypto.subtle.generateKey(keyAlgorithm, true, ["sign", "verify"]))
  if (!("publicKey" in pair)) return yield* Effect.die(new Error("Ed25519 generated one key, not a key pair"))
  const publicKey = yield* Effect.promise(() => crypto.subtle.exportKey("raw", pair.publicKey))
  const privateKey = yield* Effect.promise(() => crypto.subtle.exportKey("pkcs8", pair.privateKey))
  if (!(publicKey instanceof ArrayBuffer) || !(privateKey instanceof ArrayBuffer))
    return yield* Effect.die(new Error("Ed25519 exported a key that is not raw bytes"))
  return {
    publicKey: { id, key: new Uint8Array(publicKey) } satisfies PublicKey,
    privateKey: { id, key: new Uint8Array(privateKey) } satisfies PrivateKey,
  }
})

export const publicKeyOf = Effect.fn("Signature.publicKeyOf")(function* (key: PrivateKey) {
  const subtle = yield* Effect.promise(() =>
    crypto.subtle.importKey("pkcs8", new Uint8Array(key.key), keyAlgorithm, true, ["sign"]),
  )
  const jwk = yield* Effect.promise(() => crypto.subtle.exportKey("jwk", subtle))
  return yield* Schema.decodeUnknownEffect(PublicKey)({
    id: key.id,
    ...(Predicate.hasProperty(jwk, "x") && { key: jwk.x }),
  }).pipe(Effect.orDie)
})

export const sign = Effect.fn("Signature.sign")(function* (
  key: PrivateKey,
  claims: { readonly exp: number; readonly [claim: string]: Schema.Json },
) {
  const subtle = yield* Effect.promise(() =>
    crypto.subtle.importKey("pkcs8", new Uint8Array(key.key), keyAlgorithm, false, ["sign"]),
  )
  return yield* Effect.promise(() =>
    new SignJWT(claims).setProtectedHeader({ alg: tokenAlgorithm, kid: key.id }).sign(subtle),
  )
})

// oxlint-disable-next-line ren/no-comments -- What the token says, without a check.
export const keyIdOf = (token: string) =>
  Effect.try(() => decodeProtectedHeader(token).kid).pipe(
    Effect.option,
    Effect.map(Option.flatMap(Option.fromUndefinedOr)),
  )

export const verify = Effect.fnUntraced(function* <C extends { readonly kid: string; readonly exp: number }, E = never>(
  keys: ReadonlyArray<PublicKey>,
  claims: Schema.Decoder<C>,
  token: string,
  options: {
    readonly toleranceSeconds?: number
    readonly onExpired?: (claims: C, now: DateTime.Utc) => E | undefined
  } = {},
): Effect.fn.Return<Option.Option<C>, E> {
  const id = yield* keyIdOf(token)
  const key = keys.find((candidate) => Option.contains(id, candidate.id))
  if (!key) return Option.none()
  const subtle = yield* Effect.promise(() =>
    crypto.subtle.importKey("raw", new Uint8Array(key.key), keyAlgorithm, false, ["verify"]),
  )
  const now = yield* Clock.currentTimeMillis
  const verified = yield* Effect.result(
    Effect.tryPromise({
      try: () =>
        jwtVerify(token, subtle, {
          algorithms: [tokenAlgorithm],
          requiredClaims: ["exp"],
          currentDate: new Date(now),
          clockTolerance: options.toleranceSeconds ?? 0,
        }),
      catch: (cause) => cause,
    }),
  )
  const decode = (payload: object) => Schema.decodeUnknownOption(claims)({ ...payload, kid: key.id })
  if (Result.isSuccess(verified)) return decode(verified.success.payload)
  if (options.onExpired && verified.failure instanceof errors.JWTExpired) {
    const expired = decode(verified.failure.payload)
    if (Option.isSome(expired)) {
      const error = options.onExpired(expired.value, DateTime.makeUnsafe(now))
      if (error) return yield* Effect.fail(error)
    }
  }
  return Option.none()
})

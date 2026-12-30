import { Effect, Option, Schema } from "effect"
import { Signature } from "../src/signature.js"

const keys = Schema.decodeUnknownOption(Signature.PrivateKeys)((await Bun.stdin.text()).trim())
if (Option.isNone(keys)) throw new Error("Give the signing keys on stdin: the value of ENVIRONMENT_KEYS")
const publicKeys = await Effect.runPromise(Effect.forEach(keys.value, Signature.publicKeyOf))
process.stdout.write(`${Schema.encodeSync(Signature.PublicKeys)(publicKeys)}\n`)

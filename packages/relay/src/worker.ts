import { Device } from "@ren/schema/device"
import { Signature } from "@ren/schema/signature"
import { Effect, Option, Schema } from "effect"
import { HttpServerResponse } from "effect/http"
import { afterBody, type RelayObject, type Vars } from "./relay-object.js"
import { Relay } from "./relay.js"

export { RelayObject } from "./relay-object.js"

interface Bindings extends Vars {
  readonly RELAY_OBJECT: DurableObjectNamespace<RelayObject>
}

const Signed = Schema.Struct({ kid: Schema.String, exp: Schema.Int })

const deviceIn = (request: Request) =>
  Schema.decodeUnknownOption(Device.ID)(/^\/devices\/([^/]+)\//u.exec(new URL(request.url).pathname)?.at(1))

// oxlint-disable-next-line ren/no-comments -- The object checks each token fully. This check comes first, so that a stranger cannot make objects.
const forward = Effect.fnUntraced(function* (request: Request, env: Bindings) {
  const device = deviceIn(request)
  if (Option.isNone(device)) return new Response(null, { status: 404 })
  const keys = yield* Schema.decodeUnknownEffect(Signature.PublicKeys)(env.HAND_PUBLIC_KEYS).pipe(Effect.orDie)
  const token = Relay.bearer(request.headers.get("authorization") ?? undefined)
  const signed = yield* Signature.verify(keys, Signed, token, { toleranceSeconds: Relay.toleranceSeconds })
  if (Option.isNone(signed))
    return yield* Effect.promise(() => afterBody(request, HttpServerResponse.toWeb(Relay.unauthorized)))
  return yield* Effect.promise(() => env.RELAY_OBJECT.getByName(device.value).fetch(request))
})

// oxlint-disable-next-line import/no-default-export -- workerd and Cloudflare load the worker's default export
export default {
  fetch: (request, env) => Effect.runPromise(forward(request, env)),
} satisfies ExportedHandler<Bindings>

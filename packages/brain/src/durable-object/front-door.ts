export * as FrontDoor from "./front-door.js"

import { Effect, Option, Schema } from "effect"
import { Chat } from "../chat.js"
import { Entry } from "../entry.js"
import { Env } from "../env.js"
import { PreviewAddress } from "../preview-address.js"
import type { BrainObject } from "./brain-object.js"
import { Caller } from "./caller.js"
import { Generations } from "./generations.js"

export interface Bindings {
  readonly BRAIN_OBJECT: DurableObjectNamespace<BrainObject>
}

const forward = (request: Request, env: Bindings) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const vars = yield* Schema.decodeUnknownEffect(Env.Vars)(env).pipe(Effect.orDie)
      const checked = yield* Entry.check(request, {
        keys: Effect.succeed(vars.BRAIN_PUBLIC_KEYS),
        brain: Option.none(),
        generation: Option.none(),
      })
      if (checked instanceof Response) return checked
      Caller.write(checked.request.headers, checked.claims)
      const send = () => env.BRAIN_OBJECT.getByName(checked.claims.brain).fetch(checked.request.clone())
      return yield* Effect.tryPromise({ try: send, catch: (error) => error }).pipe(
        Effect.retry({ times: 1, while: Generations.isChanged }),
        Effect.orDie,
      )
    }),
  )

const previewUrlOf = Schema.decodeUnknownOption(Schema.Struct({ REN_PREVIEW_URL: Env.Vars.fields.REN_PREVIEW_URL }))

export const fetch = async (request: Request, env: Bindings) => {
  const pattern = Option.getOrUndefined(previewUrlOf(env))?.REN_PREVIEW_URL
  const target = PreviewAddress.targetOf(pattern, new URL(request.url))
  if (Option.isSome(target)) return env.BRAIN_OBJECT.getByName(target.value.brain).fetch(Caller.writePreview(request))
  const isChat = Chat.owns(new URL(request.url).pathname)
  if (isChat && request.method === "OPTIONS") return new Response(null, { status: 204, headers: Entry.cors })
  const response = await forward(request, env)
  return isChat ? Entry.withCors(response) : response
}

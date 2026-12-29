import { Option, Effect, Schema } from "effect"
import { Chat } from "../chat.js"
import { Entry } from "../entry.js"
import { Env } from "../env.js"
import type { BrainObject } from "./brain-object.js"

export { BrainObject } from "./brain-object.js"

interface Bindings {
  readonly BRAIN_OBJECT: DurableObjectNamespace<BrainObject>
}

const forward = (request: Request, env: Bindings) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const vars = yield* Schema.decodeUnknownEffect(Env.Vars)(env).pipe(Effect.orDie)
      const checked = yield* Entry.check(request, {
        keys: Effect.succeed(vars.BRAIN_PUBLIC_KEYS),
        brain: Option.none(),
        generation: 1,
      })
      if (checked instanceof Response) return checked
      return yield* Effect.promise(() => env.BRAIN_OBJECT.getByName(checked.brain).fetch(checked.request))
    }),
  )

// oxlint-disable-next-line import/no-default-export -- workerd loads the worker's default export
export default {
  fetch: (request, env) => {
    const isChat = Chat.owns(new URL(request.url).pathname)
    if (isChat && request.method === "OPTIONS") return new Response(null, { status: 204, headers: Entry.cors })
    return forward(request, env).then((response) => (isChat ? Entry.withCors(response) : response))
  },
} satisfies ExportedHandler<Bindings>

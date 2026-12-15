export * as Preconnect from "./preconnect.js"

import { Clock, Effect, Option } from "effect"
import { Cell } from "./cell.js"
import { ModelCatalog } from "./model-catalog.js"

const every = 10_000
const opened = new Map<string, number>()

// oxlint-disable-next-line ren/no-comments -- A brain behind the egress pays a new TLS session through the egress for each connection, seconds on a slow tunnel. At its start, at a request from Ren and at a request from a chat, it opens its connections to Ren and to its model endpoints, with a request that nothing waits for, so the next turn finds them open. Ren gets three: a start's pull, restore and tool listing run side by side. A model endpoint gets two: a turn's call and its title.
export const run = Effect.gen(function* () {
  const info = yield* Cell.Info
  if (info.vars.REN_EGRESS !== "1") return
  const models = yield* Effect.serviceOption(ModelCatalog.Service)
  const catalog = Option.isSome(models) ? yield* models.value.current : Option.none()
  const now = yield* Clock.currentTimeMillis
  const targets = [
    ...(info.vars.REN_URL
      ? [{ origin: new URL(info.vars.REN_URL).origin, path: "/health", method: "GET", connections: 3 }]
      : []),
    ...Option.match(catalog, {
      onNone: () => [],
      onSome: (found) =>
        found.endpoints.flatMap((each) =>
          URL.canParse(each.baseUrl)
            ? [{ origin: new URL(each.baseUrl).origin, path: "/", method: "HEAD", connections: 2 }]
            : [],
        ),
    }),
  ]
  const due = [...new Map(targets.map((target) => [target.origin, target])).values()].filter(
    (target) => now - (opened.get(target.origin) ?? 0) >= every,
  )
  for (const target of due) opened.set(target.origin, now)
  yield* Effect.forEach(
    due.flatMap((target) => Array.from({ length: target.connections }, () => target)),
    (target) =>
      Effect.tryPromise(() =>
        fetch(target.origin + target.path, { method: target.method }).then((response) => response.body?.cancel()),
      ).pipe(Effect.ignore),
    { concurrency: "unbounded", discard: true },
  ).pipe(Effect.forkDetach)
})

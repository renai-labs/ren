import { afterAll, expect, test } from "bun:test"
import { Models } from "@ren/schema/models"
import { Effect, Layer, Option, Schema } from "effect"
import { Cell } from "../src/cell.js"
import { Env } from "../src/env.js"
import { ModelCatalog } from "../src/model-catalog.js"
import { Preconnect } from "../src/preconnect.js"
import { Shared } from "./lib/shared.js"
import { TestToken } from "./lib/token.js"

const seen: Array<string> = []
const arrivals: Array<{ readonly count: number; readonly resolve: () => void }> = []
const arrived = (line: string) => {
  seen.push(line)
  for (const waiting of arrivals.filter((each) => seen.length >= each.count)) waiting.resolve()
}

const ren = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch: (request) => {
    arrived(`ren ${request.method} ${new URL(request.url).pathname}`)
    return new Response("ok")
  },
})

const model = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch: (request) => {
    arrived(`model ${request.method} ${new URL(request.url).pathname}`)
    return new Response(null)
  },
})

afterAll(async () => {
  await ren.stop(true)
  await model.stop(true)
})

const info = (vars: Readonly<Record<string, string>>) =>
  Layer.succeed(
    Cell.Info,
    Cell.Info.of({
      brainId: TestToken.brain,
      generation: 1,
      version: "test",
      vars: Schema.decodeUnknownSync(Env.Vars)({ ...Shared.vars(), ...vars }),
      storage: { getAlarm: () => Promise.resolve(null), setAlarm: () => Promise.resolve() },
    }),
  )

const catalog = Layer.succeed(
  ModelCatalog.Service,
  ModelCatalog.Service.of({
    current: Effect.succeed(Option.some(Models.catalog(Shared.access(undefined, `${model.url.origin}/v1`)))),
    save: () => Effect.succeed(false),
    register: () => Effect.succeed(false),
  }),
)

const settled = (count: number) =>
  Effect.promise(
    () =>
      new Promise<void>((resolve) => {
        arrivals.push({ count, resolve })
        if (seen.length >= count) resolve()
      }),
  )

test("a brain behind the egress opens three connections to Ren and two to each model endpoint, and a second call within ten seconds opens none", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      yield* Preconnect.run
      yield* settled(5)
      expect(seen.toSorted()).toEqual([
        "model HEAD /",
        "model HEAD /",
        "ren GET /health",
        "ren GET /health",
        "ren GET /health",
      ])
      yield* Preconnect.run
      yield* Effect.promise(() => fetch(`${ren.url.origin}/after`).then((response) => response.text()))
      expect(seen.filter((line) => line !== "ren GET /after")).toHaveLength(5)
    }).pipe(Effect.provide(Layer.merge(info({ REN_EGRESS: "1", REN_URL: ren.url.origin }), catalog))),
  )
})

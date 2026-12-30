export * as RelayHost from "./host.js"

import { BunHttpServer } from "@effect/platform-bun"
import type { Device } from "@ren/schema/device"
import { Clock, ConfigProvider, Context, Effect, Exit, Layer, Option, Schema, Scope } from "effect"
import { FetchHttpClient, HttpRouter } from "effect/http"
import { TestClock } from "effect/testing"
import { Presence } from "../../src/presence.js"
import { Relay } from "../../src/relay.js"
import { RelayServer } from "../../src/server.js"
import { Recorder } from "./recorder.js"
import { TestRen } from "./ren.js"

export interface Host {
  readonly url: string
  readonly canWarn: boolean
  readonly aheadMs: () => number
  readonly advance: (device: Device.ID, ms: number) => Effect.Effect<void>
  readonly restart: (device: Device.ID) => Effect.Effect<void>
  readonly hibernate: (device: Device.ID) => Effect.Effect<void>
  readonly logs: Recorder.Lines
  readonly stored: (device: Device.ID) => Effect.Effect<string>
}

const freePort = Effect.sync(() => {
  const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response() })
  const port = server.port ?? 0
  void server.stop(true)
  return port
})

export const server = (renUrl: string) =>
  Effect.gen(function* () {
    const port = yield* freePort
    const recorder = Recorder.make()
    const outer = yield* Effect.scope
    const open = Effect.gen(function* () {
      const scope = yield* Scope.fork(outer)
      const clock = yield* Layer.build(TestClock.layer()).pipe(Scope.provide(scope))
      yield* TestClock.setTime(Date.now()).pipe(Effect.provide(clock))
      yield* Layer.build(
        RelayServer.reconnectBeforeStop.pipe(
          Layer.provide(HttpRouter.serve(RelayServer.layer, { disableListenLog: true, disableLogger: true })),
          Layer.provide(RelayServer.relay),
          Layer.provide([
            Presence.layerHttp.pipe(Layer.provide(FetchHttpClient.layer)),
            Layer.succeed(Relay.Keys)([TestRen.keys.publicKey, TestRen.newKeys.publicKey]),
            RelayServer.withoutHttpSpans,
            BunHttpServer.layer({ port, hostname: "127.0.0.1", websocket: RelayServer.websocket }),
          ]),
          Layer.provide([ConfigProvider.layer(ConfigProvider.fromUnknown({ REN_URL: renUrl })), recorder.layer]),
        ),
      ).pipe(Scope.provide(scope), Effect.provide(clock))
      return { scope, clock }
    }).pipe(Effect.orDie)
    const state = { current: yield* open }
    return {
      url: `http://127.0.0.1:${port}${RelayServer.prefix}`,
      canWarn: true,
      aheadMs: () => Context.get(state.current.clock, Clock.Clock).currentTimeMillisUnsafe() - Date.now(),
      advance: (_, ms) => Effect.suspend(() => TestClock.adjust(ms).pipe(Effect.provide(state.current.clock))),
      restart: () =>
        Effect.gen(function* () {
          yield* Scope.close(state.current.scope, Exit.void)
          state.current = yield* open
        }),
      hibernate: () => Effect.void,
      logs: recorder.lines,
      stored: () => Effect.succeed(""),
    } satisfies Host
  })

const Message = Schema.fromJsonString(
  Schema.Struct({
    url: Schema.optional(Schema.String),
    log: Schema.optional(Schema.String),
    hibernated: Schema.optional(Schema.String),
    error: Schema.optional(Schema.String),
  }),
)

export const durableObject = (renUrl: string) =>
  Effect.gen(function* () {
    const logs = new Recorder.Lines()
    const waiting = new Map<string, (message: typeof Message.Type) => void>()
    const next = (key: string) => new Promise<typeof Message.Type>((resolve) => waiting.set(key, resolve))
    const started = next("url")
    const child = yield* Effect.acquireRelease(
      Effect.sync(() =>
        Bun.spawn(["node", new URL("./wrangler-host.ts", import.meta.url).pathname], {
          env: {
            ...process.env,
            HAND_PUBLIC_KEYS: TestRen.publicKeys,
            REN_URL: renUrl,
            WRANGLER_SEND_METRICS: "false",
          },
          stdin: "pipe",
          stdout: "pipe",
          stderr: "inherit",
        }),
      ),
      (process) =>
        Effect.promise(async () => {
          await process.stdin.end()
          await process.exited
        }),
    )
    const read = async () => {
      const decoder = new TextDecoder()
      const rest = { text: "" }
      for await (const chunk of child.stdout) {
        const lines = (rest.text + decoder.decode(chunk, { stream: true })).split("\n")
        rest.text = lines.pop() ?? ""
        for (const line of lines) {
          const message = Option.getOrElse(Schema.decodeUnknownOption(Message)(line), (): typeof Message.Type => ({
            log: line,
          }))
          if (message.log !== undefined) logs.push(message.log)
          else waiting.get(message.url === undefined ? (message.hibernated ?? "") : "url")?.(message)
        }
      }
    }
    yield* Effect.promise(read).pipe(Effect.forkScoped)
    const url = yield* Effect.promise(() =>
      Promise.race([started.then((message) => message.url), child.exited.then(() => undefined)]),
    )
    if (url === undefined) return yield* Effect.die(new Error(`Wrangler did not start\n${logs.all.join("\n")}`))
    const gone = child.exited.then((code): never => {
      throw new Error(`Wrangler ended with ${code}`)
    })
    // oxlint-disable-next-line ren/no-comments -- The end of the tests ends it too, when nobody waits.
    void gone.catch(() => undefined)
    const orGone = <A>(answer: Promise<A>) => Promise.race([answer, gone])
    const ask = (device: Device.ID, action: string) =>
      Effect.promise(() => orGone(fetch(`${url}/test/${device}/${action}`, { method: "POST" })))
    return {
      url,
      canWarn: false,
      aheadMs: () => 0,
      advance: (device, ms) => Effect.asVoid(ask(device, `advance?ms=${ms}`)),
      restart: (device) => Effect.asVoid(ask(device, "restart")),
      hibernate: (device) =>
        Effect.gen(function* () {
          const hibernated = next(device)
          yield* Effect.promise(async () => {
            void child.stdin.write(`${device}\n`)
            await child.stdin.flush()
          })
          const answer = yield* Effect.promise(() => orGone(hibernated))
          if (answer.error !== undefined) yield* Effect.die(new Error(answer.error))
        }),
      logs,
      stored: (device) => Effect.flatMap(ask(device, "stored"), (response) => Effect.promise(() => response.text())),
    } satisfies Host
  })

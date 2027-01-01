import { Device } from "@ren/schema/device"
import { Effect, Layer, References, Schema } from "effect"
import { TestClock } from "effect/testing"
import { RelayObject } from "../../src/relay-object.js"
import worker from "../../src/worker.js"

const advancesKey = "test:advances"

const alarmKey = "test:alarm"

const Advances = Schema.Array(Schema.Struct({ atMs: Schema.Int, byMs: Schema.Int }))

class TestRelayObject extends RelayObject {
  private advancedMs(untilMs: number) {
    return Schema.decodeUnknownSync(Advances)(this.ctx.storage.kv.get(advancesKey) ?? []).reduce(
      (total, advance) => (advance.atMs <= untilMs ? total + advance.byMs : total),
      0,
    )
  }

  protected override clock() {
    return Layer.effectDiscard(Effect.suspend(() => TestClock.setTime(Date.now() + this.advancedMs(Date.now())))).pipe(
      Layer.provideMerge(TestClock.layer()),
      Layer.merge(Layer.succeed(References.MinimumLogLevel)("Debug")),
    )
  }

  protected override wakeAt(atMs: number) {
    this.ctx.storage.kv.put(alarmKey, atMs)
    return super.wakeAt(atMs - this.advancedMs(Date.now()))
  }

  protected override pingedAt(webSocket: WebSocket) {
    const atMs = super.pingedAt(webSocket)
    return atMs === undefined ? undefined : atMs + this.advancedMs(atMs)
  }

  private async advance(byMs: number) {
    const advances = Schema.decodeUnknownSync(Advances)(this.ctx.storage.kv.get(advancesKey) ?? [])
    this.ctx.storage.kv.put(advancesKey, [...advances, { atMs: Date.now(), byMs }])
    await this.runtime.runPromise(TestClock.adjust(byMs))
    const alarmAtMs = this.ctx.storage.kv.get(alarmKey)
    if (typeof alarmAtMs === "number") await this.wakeAt(alarmAtMs)
    return new Response(null, { status: 204 })
  }

  override fetch(request: Request) {
    const url = new URL(request.url)
    const action = /^\/test\/[^/]+\/(\w+)$/u.exec(url.pathname)?.at(1)
    if (action === "advance") return this.advance(Number(url.searchParams.get("ms")))
    if (action === "stored") return Promise.resolve(Response.json([...this.ctx.storage.kv.list()]))
    if (action === "restart") this.ctx.abort("The test restarts the relay")
    return super.fetch(request)
  }
}

export { TestRelayObject as RelayObject }

interface Bindings {
  readonly RELAY_OBJECT: DurableObjectNamespace<RelayObject>
  readonly HAND_PUBLIC_KEYS: string
  readonly REN_URL: string
}

// oxlint-disable-next-line import/no-default-export -- workerd loads the worker's default export
export default {
  fetch: (request, env) => {
    const device = /^\/test\/([^/]+)\//u.exec(new URL(request.url).pathname)?.at(1)
    return device ? env.RELAY_OBJECT.getByName(Device.ID.make(device)).fetch(request) : worker.fetch(request, env)
  },
} satisfies ExportedHandler<Bindings>

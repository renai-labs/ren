import { DurableObject } from "cloudflare:workers"
import { RelayApi } from "@ren/hand-api/relay-api"
import { RelayFrames } from "@ren/hand-api/relay-frames"
import { Device } from "@ren/schema/device"
import { Machine } from "@ren/schema/machine"
import { Signature } from "@ren/schema/signature"
import { Config, ConfigProvider, Effect, Layer, ManagedRuntime, Option, Schema } from "effect"
import { FetchHttpClient, HttpRouter, HttpServerResponse } from "effect/http"
import { Alarms } from "./alarms.js"
import { Lines } from "./lines.js"
import { Presence } from "./presence.js"
import { Records } from "./records.js"
import { Relay } from "./relay.js"
import { Routes } from "./routes.js"

export interface Vars {
  readonly HAND_PUBLIC_KEYS: string
  readonly REN_URL: string
}

const StoredLine = Schema.Struct({
  connection: Schema.String,
  machineId: Machine.ID,
  generation: Schema.Int,
  reportToken: Schema.String,
})

const lineKey = "line"

const recordKey = "record"

const socketOf = (webSocket: WebSocket): Lines.Socket => ({
  send: (frame) => Effect.ignore(Effect.try(() => webSocket.send(frame))),
  close: (code, reason) => Effect.ignore(Effect.try(() => webSocket.close(code, reason))),
})

const linesInObject = (state: DurableObjectState) => {
  const stored = () => Schema.decodeUnknownOption(StoredLine)(state.storage.kv.get(lineKey))
  return Layer.succeed(Lines.Service)({
    open: (_, line) =>
      Effect.sync(() =>
        state.storage.kv.put(lineKey, {
          connection: line.connection,
          machineId: line.machineId,
          generation: line.generation,
          reportToken: line.reportToken,
        }),
      ),
    current: () =>
      Effect.sync(() =>
        Option.flatMap(stored(), (line) =>
          Option.map(Option.fromNullishOr(state.getWebSockets(line.connection).at(0)), (webSocket) => ({
            ...line,
            socket: socketOf(webSocket),
          })),
        ),
      ),
    forget: (_, connection) =>
      Effect.sync(() => {
        if (Option.exists(stored(), (line) => line.connection === connection)) state.storage.kv.delete(lineKey)
      }),
  })
}

const recordsInObject = (storage: DurableObjectStorage) =>
  Layer.succeed(Records.Service)({
    modify: (_, change) =>
      Effect.sync(() => {
        const info = Option.getOrElse(
          Schema.decodeUnknownOption(Records.Info)(storage.kv.get(recordKey)),
          () => Records.empty,
        )
        const [result, next] = change(info)
        if (next === Records.empty) storage.kv.delete(recordKey)
        else if (next !== info) storage.kv.put(recordKey, next)
        return result
      }),
  })

// oxlint-disable-next-line ren/no-comments -- workerd closes the connection of a request whose body nobody read, also when the caller already sends its next request on it.
export const afterBody = async (request: Request, response: Response) => {
  if (request.body && !request.bodyUsed) await request.body.pipeTo(new WritableStream()).catch(() => undefined)
  return response
}

export class RelayObject extends DurableObject<Vars> {
  readonly device = Device.ID.make(this.ctx.id.name ?? "")
  readonly relay = Relay.layer.pipe(
    Layer.provide([
      linesInObject(this.ctx),
      recordsInObject(this.ctx.storage),
      Layer.succeed(Alarms.Service)({
        set: (_, at) =>
          Effect.promise(() =>
            Option.match(at, {
              onNone: () => this.ctx.storage.deleteAlarm(),
              onSome: (atMs) => this.wakeAt(atMs),
            }),
          ),
      }),
      Presence.layerHttp.pipe(Layer.provide(FetchHttpClient.layer)),
      Layer.effect(Relay.Keys, Config.schema(Signature.PublicKeys, "HAND_PUBLIC_KEYS")),
    ]),
    Layer.provide(
      ConfigProvider.layer(
        ConfigProvider.fromUnknown({ HAND_PUBLIC_KEYS: this.env.HAND_PUBLIC_KEYS, REN_URL: this.env.REN_URL }),
      ),
    ),
    Layer.provideMerge(this.clock()),
  )
  readonly runtime = ManagedRuntime.make(this.relay)
  private routes: ((request: Request) => Promise<Response>) | undefined

  constructor(state: DurableObjectState, env: Vars) {
    super(state, env)
    state.setWebSocketAutoResponse(new WebSocketRequestResponsePair(RelayFrames.ping, RelayFrames.pong))
    void state.blockConcurrencyWhile(() => this.runtime.context())
  }

  override async fetch(request: Request) {
    if (new URL(request.url).pathname === RelayApi.paths.connect(this.device)) return this.openLine(request)
    this.routes ??= HttpRouter.toWebHandler(HttpRouter.addAll(Routes.calls).pipe(Layer.provideMerge(this.relay)), {
      memoMap: this.runtime.memoMap,
      disableLogger: true,
    }).handler
    return afterBody(request, await this.routes(request))
  }

  override webSocketMessage(webSocket: WebSocket, message: string | ArrayBuffer) {
    const connection = this.ctx.getTags(webSocket).at(0) ?? ""
    const frame = typeof message === "string" ? message : new Uint8Array(message)
    return this.use((relay) => relay.received(this.device, connection, frame))
  }

  override webSocketClose(webSocket: WebSocket) {
    return this.use((relay) => relay.closed(this.device, this.ctx.getTags(webSocket).at(0) ?? ""))
  }

  override webSocketError(webSocket: WebSocket) {
    return this.webSocketClose(webSocket)
  }

  override alarm() {
    return this.use((relay) =>
      Effect.forEach(
        this.ctx.getWebSockets(),
        (webSocket) => relay.heard(this.device, this.ctx.getTags(webSocket).at(0) ?? "", this.pingedAt(webSocket) ?? 0),
        { discard: true },
      ).pipe(Effect.andThen(relay.tick(this.device))),
    )
  }

  private use<A>(run: (relay: Relay.Interface) => Effect.Effect<A>) {
    return this.runtime.runPromise(Effect.flatMap(Relay.Service, run))
  }

  private async openLine(request: Request) {
    if (request.headers.get("sec-websocket-protocol") !== RelayFrames.subprotocol)
      return new Response(null, { status: 400 })
    const admitted = await this.use((relay) =>
      relay.admit(this.device, {
        authorization: request.headers.get("authorization") ?? undefined,
        reportToken: request.headers.get(RelayFrames.reportTokenHeader) ?? undefined,
      }),
    )
    if (Option.isNone(admitted)) return HttpServerResponse.toWeb(Relay.unauthorized)
    const { 0: client, 1: server } = new WebSocketPair()
    this.ctx.acceptWebSocket(server, [admitted.value.connection])
    await this.use((relay) => relay.opened(this.device, { ...admitted.value, socket: socketOf(server) }))
    return new Response(null, {
      status: 101,
      webSocket: client,
      headers: { "sec-websocket-protocol": RelayFrames.subprotocol },
    })
  }

  protected clock(): Layer.Layer<never> {
    return Layer.empty
  }

  protected wakeAt(atMs: number) {
    return this.ctx.storage.setAlarm(atMs)
  }

  protected pingedAt(webSocket: WebSocket) {
    return this.ctx.getWebSocketAutoResponseTimestamp(webSocket)?.getTime()
  }
}

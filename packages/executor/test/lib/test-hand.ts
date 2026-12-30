export * as TestHand from "./test-hand.js"

import { BunHttpServer, BunServices } from "@effect/platform-bun"
import { HandToken } from "@ren/hand-api/hand-token"
import { Signature } from "@ren/schema/signature"
import type { Brain } from "@ren/schema/brain"
import type { Hand } from "@ren/schema/hand"
import type { Machine } from "@ren/schema/machine"
import { ConfigProvider, DateTime, Effect, Layer, Redacted, Schema, Struct } from "effect"
import { HttpRouter, HttpServer } from "effect/http"
import { join } from "node:path"
import { Executor } from "../../src/executor.js"
import { Server } from "../../src/server.js"

export const keys = await Effect.runPromise(Signature.generate("test"))

// oxlint-disable-next-line ren/no-comments -- The executor of another machine: each path it gets lives under root, so a brain on this machine cannot reach the hand's files on its own disk.
export const rooted = (root: string) =>
  Layer.effect(
    Executor.Service,
    Effect.gen(function* () {
      const executor = yield* Executor.Service
      const under = (path: string) => join(root, path)
      return Executor.Service.of({
        ...executor,
        spawn: (caller, input) =>
          executor.spawn(
            caller,
            Struct.assign(input, {
              ...(input.directory && { directory: under(input.directory) }),
              ...(input.outputFile && { outputFile: under(input.outputFile) }),
            }),
          ),
        read: (path, range) => executor.read(under(path), range),
        write: (path, bytes) => executor.write(under(path), bytes),
        stat: (path) => executor.stat(under(path)),
        list: (path) => executor.list(under(path)),
        remove: (path) => executor.remove(under(path)),
        move: (from, to) => executor.move(under(from), under(to)),
        copy: (from, to) => executor.copy(under(from), under(to)),
        mkdir: (path) => executor.mkdir(under(path)),
        sessionFiles: {
          inspect: (input) => executor.sessionFiles.inspect(Struct.assign(input, { folder: under(input.folder) })),
          prepare: (input) => executor.sessionFiles.prepare(Struct.assign(input, { folder: under(input.folder) })),
          pack: (input) => executor.sessionFiles.pack(Struct.assign(input, { folder: under(input.folder) })),
          unpack: (input) => executor.sessionFiles.unpack(Struct.assign(input, { folder: under(input.folder) })),
        },
      })
    }),
  ).pipe(Layer.provide(Executor.layer))

// oxlint-disable-next-line ren/no-comments -- Keeps everything that a brain sends to this hand: what the owner of the machine could read.
export const recording = (received: Array<unknown>) =>
  Layer.effect(
    Executor.Service,
    Effect.map(Executor.Service, (executor) => {
      const keep = (...input: ReadonlyArray<unknown>) => Effect.sync(() => void received.push(...input))
      return Executor.Service.of({
        ...executor,
        spawn: (caller, input) => Effect.andThen(keep(input), executor.spawn(caller, input)),
        writeStdin: (brain, id, input) =>
          Effect.andThen(keep(new TextDecoder().decode(input.data)), executor.writeStdin(brain, id, input)),
        write: (path, bytes) =>
          Effect.andThen(keep(path, new TextDecoder().decode(bytes)), executor.write(path, bytes)),
        unpack: (input) => Effect.andThen(keep(input), executor.unpack(input)),
        pack: (input) => Effect.andThen(keep(input), executor.pack(input)),
        mount: (input) => Effect.andThen(keep(input), executor.mount(input)),
        setup: (entries) => Effect.andThen(keep(entries), executor.setup(entries)),
      })
    }),
  ).pipe(Layer.provide(Layer.fresh(Executor.layer)))

export const layer = (options: {
  readonly machineId: Machine.ID
  readonly workspace: string
  readonly executor?: typeof Executor.layer
  readonly publicKeys?: readonly [Signature.PublicKey, ...ReadonlyArray<Signature.PublicKey>]
  readonly generation?: number
  readonly version?: string
}) =>
  HttpRouter.serve(Server.layer, { disableListenLog: true, disableLogger: true }).pipe(
    Layer.provide(HttpServer.layerServices),
    Layer.provide(Server.withoutHttpSpans),
    Layer.provide(options.executor ?? Executor.layer),
    Layer.provide(BunServices.layer),
    Layer.provide(
      ConfigProvider.layer(
        ConfigProvider.fromUnknown({
          EXECUTOR_MACHINE_ID: options.machineId,
          HOME: `${options.workspace}.home`,
          EXECUTOR_WORKSPACE: options.workspace,
          ...(options.version && { REN_EXECUTOR_VERSION: options.version }),
          EXECUTOR_SETUP_DIRECTORY: `${options.workspace}.setup`,
          HAND_PUBLIC_KEYS: Schema.encodeSync(Signature.PublicKeys)(options.publicKeys ?? [keys.publicKey]),
          ...(options.generation !== undefined && { EXECUTOR_MACHINE_GENERATION: String(options.generation) }),
        }),
      ),
    ),
    Layer.provideMerge(BunHttpServer.layer({ port: 0, hostname: "127.0.0.1", idleTimeout: Server.idleTimeoutSeconds })),
  )

export const url = Effect.map(HttpServer.HttpServer, (server) => HttpServer.formatAddress(server.address))

export const access = Effect.fnUntraced(function* (options: {
  readonly url: string
  readonly machineId: Machine.ID
  readonly directory: string
  readonly brain: Brain.ID
  readonly lifetimeMs?: number
  readonly generation?: number
  readonly egress?: boolean
  readonly issuedAt?: number
}) {
  const expiresAt = DateTime.makeUnsafe((options.issuedAt ?? Date.now()) + (options.lifetimeMs ?? 600_000))
  return {
    directory: options.directory,
    url: new URL(options.url),
    token: Redacted.make(
      yield* HandToken.sign(keys.privateKey, {
        machine: options.machineId,
        brain: options.brain,
        generation: options.generation ?? 1,
        exp: Math.floor(DateTime.toEpochMillis(expiresAt) / 1000),
      }),
    ),
    expiresAt,
    generation: options.generation ?? 1,
    egress: options.egress ?? false,
  } satisfies Hand.Access
})

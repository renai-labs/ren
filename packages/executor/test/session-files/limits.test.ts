import { expect, setDefaultTimeout } from "bun:test"
import { SessionFiles } from "@ren/schema/session-files"
import { Duration, Effect, Fiber, Layer } from "effect"
import { TestClock } from "effect/testing"
import { createServer } from "node:net"
import { chmod } from "node:fs/promises"
import { join } from "node:path"
import { testEffect } from "../lib/effect.js"
import { Chat } from "./chat.js"

const it = testEffect(Layer.empty)

setDefaultTimeout(30_000)

const moveId = SessionFiles.MoveID.make("smv_1")

const holding = (chat: Effect.Success<typeof Chat.make>) => {
  const arrived = Promise.withResolvers<void>()
  chat.storage.answer.with = () => {
    arrived.resolve()
    return new Promise<Response>(() => undefined)
  }
  return Effect.promise(() => arrived.promise)
}

it.effect("each call answers 10 seconds before its caller stops to wait, also with a longer limit", () =>
  Effect.gen(function* () {
    const chat = yield* Chat.make
    const program = join(chat.root, "slow/git")
    yield* Effect.promise(async () => {
      await Chat.put(join(chat.chat, "app/.git/HEAD"), "ref: refs/heads/main\n")
      await Chat.put(program, `#!/bin/sh\nexec '${process.execPath}' -e 'await fetch("${chat.storage.link.url}")'\n`)
      await chmod(program, 0o755)
    })
    const slow = chat.handWith({ PATH: `${chat.root}/slow:/usr/bin:/bin` })
    const repositories = [{ path: "app", url: "https://git.test/app.git", base: null, head: null, branch: null }]
    const loose = { ...chat.pack, folder: join(chat.root, "old/ses_2"), withinMs: 900_000 }
    yield* Effect.promise(() => Chat.put(join(loose.folder, "a.txt"), "one\n"))
    const messageAfter = <A, E extends { readonly message: string }>(
      limit: Duration.Input,
      call: Effect.Effect<A, E>,
    ) =>
      Effect.gen(function* () {
        const arrived = holding(chat)
        const calling = yield* Effect.forkChild(Effect.flip(call))
        yield* arrived
        yield* TestClock.adjust(limit)
        return (yield* Fiber.join(calling)).message
      })
    expect([
      yield* messageAfter("50 seconds", slow.inspect({ folder: chat.chat })),
      yield* messageAfter("590 seconds", slow.prepare({ folder: chat.arrived, moveId, repositories })),
      yield* messageAfter("290 seconds", chat.hand.pack(loose)),
      yield* messageAfter("290 seconds", chat.hand.unpack({ ...loose, moveId })),
      yield* messageAfter("60 seconds", chat.hand.unpack({ ...loose, moveId, withinMs: 60_000 })),
    ]).toEqual(["50s", "9m 50s", "4m 50s", "4m 50s", "1m"].map((limit) => `It took longer than ${limit}`))
  }),
)

it.live("a pack that is larger than the free disk is refused before it is written", () =>
  Effect.gen(function* () {
    const chat = yield* Chat.make
    const server = createServer((socket) =>
      socket.once("data", () => socket.write("HTTP/1.1 200 OK\r\nContent-Length: 1000000000000000\r\n\r\n")),
    )
    yield* Effect.addFinalizer(() => Effect.sync(() => server.close()))
    const address = yield* Effect.promise(
      () => new Promise<unknown>((resolve) => server.listen(0, "127.0.0.1", () => resolve(server.address()))),
    )
    const port = typeof address === "object" && address && "port" in address ? String(address.port) : ""
    const link = { url: `http://127.0.0.1:${port}/pack.tar.gz` }
    expect(
      yield* chat.hand.unpack({ folder: chat.arrived, moveId, link, withinMs: 20_000 }).pipe(Effect.flip),
    ).toMatchObject({ reason: "noSpace" })
  }),
)

it.live("an archive that is small but unpacks to more than the limit is refused", () =>
  Effect.gen(function* () {
    const chat = yield* Chat.make
    yield* Effect.promise(() => Chat.put(join(chat.chat, "zeros"), "0".repeat(3_000_000)))
    expect((yield* chat.hand.pack(chat.pack)).sizeBytes).toBeLessThan(100_000)
    const hand = chat.handWith({ maxUnpackedBytes: 2_000_000 })
    expect(
      yield* hand.unpack({ folder: chat.arrived, moveId, link: chat.storage.link, withinMs: 20_000 }).pipe(Effect.flip),
    ).toMatchObject({ reason: "failed", message: "The files are more than 2 MB" })
  }),
)

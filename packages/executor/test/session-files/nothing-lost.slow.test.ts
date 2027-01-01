import { expect } from "bun:test"
import { Effect, Layer } from "effect"
import { mkdir } from "node:fs/promises"
import { join } from "node:path"
import { testEffect } from "../lib/effect.js"
import { Chat } from "./chat.js"

const it = testEffect(Layer.empty)

it.live(
  "a repository with work among 100,000 installed files is found in the time of a search",
  () =>
    Effect.gen(function* () {
      const chat = yield* Chat.make
      const installed = join(chat.chat, "node_modules")
      yield* Effect.promise(async () => {
        for (let index = 0; index < 20_000; index += 1) {
          const folder = join(installed, `package-${index % 1000}`, `part-${index}`)
          // oxlint-disable-next-line no-await-in-loop -- 100,000 writes at once need more open files than a process gets.
          await mkdir(folder, { recursive: true })
          // oxlint-disable-next-line no-await-in-loop -- As above.
          await Promise.all(
            Array.from({ length: 5 }, (_, file) => Bun.write(join(folder, `${file}.js`), "installed\n")),
          )
        }
        await Chat.put(join(installed, "package-7/part-7/mine/a.txt"), "work\n")
        await chat.git(join(installed, "package-7/part-7/mine"), "init", "--quiet")
      })
      const packed = yield* chat.hand.pack(chat.pack)
      expect(packed.onlyHere).toEqual(["the repository node_modules/package-7/part-7/mine, which is ignored"])
    }),
  120_000,
)

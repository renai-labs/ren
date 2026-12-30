import { expect } from "bun:test"
import { BunServices } from "@effect/platform-bun"
import { Effect, Fiber, Schedule } from "effect"
import { TestClock } from "effect/testing"
import { chmod, mkdtemp } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { ConnectedBrowsers } from "../src/device/browsers.js"
import { testEffect } from "./lib/effect.js"
import { Processes } from "./lib/process.js"

const it = testEffect(BunServices.layer)

// oxlint-disable-next-line ren/no-comments -- A stand-in for the browse program. It never reaches the browse of the person who runs the tests.
const browse = (script: string) =>
  Effect.promise(async () => {
    const folder = await mkdtemp(join(tmpdir(), "ren-browse-"))
    const command = join(folder, "browse")
    await Bun.write(command, `#!/bin/sh\ncd "${folder}"\n${script}\n`)
    await chmod(command, 0o755)
    return { folder, command }
  })

const answering = (answer: unknown) =>
  browse(`[ "$*" = "status --json" ] && cat <<'EOF'\n${JSON.stringify(answer)}\nEOF`)

// oxlint-disable-next-line ren/no-comments -- The form of an answer of browse 0.5.3.
const status = {
  connected: true,
  pairingState: "connected",
  relay: { version: "0.5.3", endpoint: "http://127.0.0.1:19988" },
  extension: {
    connected: true,
    browsers: [
      { id: "chrome-mac", name: "Chrome on Mac", driver: "cdp-extension", default: true, connected: true, tabs: 3 },
      { id: "edge-mac", name: "Edge on Mac", driver: "cdp-extension", default: false, connected: false, tabs: 0 },
      { id: "firefox", name: "Firefox", driver: "webdriver-bidi", default: false, connected: true, tabs: 1 },
    ],
  },
  tabs: [{ tab: 1, url: "https://bank.example.com/account" }],
  setup: { installed: false, version: "0.5.3" },
}

it.live("names the browsers that are connected to browse now", () =>
  Effect.gen(function* () {
    expect(yield* ConnectedBrowsers.names([(yield* answering(status)).command])).toEqual(["Chrome on Mac", "Firefox"])
  }),
)

it.live("goes on without a name when browse is missing, fails, or answers something else", () =>
  Effect.gen(function* () {
    const missing = "/nowhere/browse"
    const answers = yield* Effect.forEach(
      [
        browse("exit 1"),
        browse("echo not json"),
        answering({ relay: { running: false } }),
        browse(
          "while :; do echo aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa; done",
        ),
      ],
      (made) => Effect.flatMap(made, (program) => ConnectedBrowsers.names([program.command])),
    )
    expect([yield* ConnectedBrowsers.names([missing]), ...answers]).toEqual([[], [], [], [], []])
    expect(yield* ConnectedBrowsers.names([missing, (yield* answering(status)).command])).toHaveLength(2)
  }),
)

it.effect("stops a browse that hangs after 3 seconds", () =>
  Effect.gen(function* () {
    const program = yield* browse("echo $$ > pid; exec sleep 600")
    const finding = yield* Effect.forkChild(ConnectedBrowsers.names([program.command]))
    const pid = yield* Effect.promise(() =>
      Bun.file(join(program.folder, "pid"))
        .text()
        .catch(() => ""),
    ).pipe(Effect.repeat({ until: (text) => text.endsWith("\n"), schedule: Schedule.recurs(100_000) }))
    yield* TestClock.adjust(ConnectedBrowsers.answersWithin)
    expect(yield* Fiber.join(finding)).toEqual([])
    expect(yield* Processes.exits(Number(pid))).toBe(true)
  }),
)

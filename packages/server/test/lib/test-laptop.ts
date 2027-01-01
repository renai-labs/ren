export * as TestLaptop from "./test-laptop.js"

import { PublishDevicePrograms, type TestBundles } from "@ren/core/testing"
import { DeviceProgramBuild } from "@ren/executor/testing"
import { Bundle } from "@ren/schema/bundle"
import { Device } from "@ren/schema/device"
import { ConfigProvider, Effect, Schema } from "effect"
import { mkdir, mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"

const root = join(import.meta.dir, "../../../..")

export const computer: { readonly os: Device.Os; readonly arch: Device.Arch } = {
  os: process.platform === "darwin" ? "macos" : "linux",
  arch: process.arch === "arm64" ? "arm64" : "x64",
}

export const programSource = join(root, "packages/executor/src/device/main.ts")

export const until = async <A>(
  read: () => Promise<A | undefined> | A | undefined,
  what: string | (() => string),
): Promise<A> => {
  const deadline = Date.now() + 120_000
  const poll = async (): Promise<A> => {
    const found = await read()
    if (found) return found
    if (Date.now() > deadline) throw new Error(`Waited two minutes for: ${typeof what === "string" ? what : what()}`)
    // ast-grep-ignore: no-test-sleep -- polls a real program in another process
    await Bun.sleep(100)
    return poll()
  }
  return poll()
}

const Found = Schema.Struct({ id: Device.PairingID })

// oxlint-disable-next-line ren/no-comments -- What the deploy does, with a real program for this computer and a text in place of the three others. `content` replaces the bytes of the real one.
export const publish = async (
  bucket: Pick<Effect.Success<typeof TestBundles.bucket>, "config">,
  options: { readonly run: number; readonly source?: string; readonly content?: string },
) => {
  const out = await mkdtemp(join(tmpdir(), "ren-device-programs-"))
  try {
    const entry = join(out, "entry.ts")
    await Bun.write(entry, options.source ?? `await import(${JSON.stringify(programSource)})`)
    const real = await DeviceProgramBuild.build(out, computer, { source: entry })
    if (options.content) {
      await Bun.write(join(out, Bundle.deviceKeyOf(real)), options.content)
      Object.assign(real, {
        sha256: new Bun.CryptoHasher("sha256").update(options.content).digest("hex"),
        sizeBytes: options.content.length,
      })
    }
    const others = (["macos", "linux"] as const)
      .flatMap((os) => (["arm64", "x64"] as const).map((arch) => ({ os, arch })))
      .filter((each) => each.os !== computer.os || each.arch !== computer.arch)
      .map((each) => ({
        os: each.os,
        arch: each.arch,
        version: real.version,
        sha256: new Bun.CryptoHasher("sha256").update("other").digest("hex"),
        sizeBytes: 5,
      }))
    await Promise.all(
      others.map(async (each) => {
        const file = join(out, Bundle.deviceKeyOf(each))
        await mkdir(dirname(file), { recursive: true })
        await Bun.write(file, "other")
      }),
    )
    await Promise.all(
      [real, ...others].map((each) =>
        Bun.write(join(out, `device-${each.os}-${each.arch}.json`), JSON.stringify(each)),
      ),
    )
    await Effect.runPromise(
      PublishDevicePrograms.publish(out).pipe(
        Effect.scoped,
        Effect.provide(
          ConfigProvider.layer(
            ConfigProvider.fromUnknown({ ...bucket.config, GITHUB_RUN_NUMBER: String(options.run) }),
          ),
        ),
      ),
    )
    return real
  } finally {
    await rm(out, { recursive: true, force: true })
  }
}

// oxlint-disable-next-line ren/no-comments -- `ren device connect` in a real terminal, on a computer whose home is `home`.
export const openTerminal = (options: {
  readonly url: string
  readonly home: string
  readonly env?: Readonly<Record<string, string>>
}) => {
  const terminal = { screen: "" }
  const child = Bun.spawn(
    [process.execPath, join(root, "packages/cli/src/index.ts"), "device", "connect", "--no-browser"],
    {
      env: {
        ...process.env,
        ...options.env,
        HOME: options.home,
        XDG_CONFIG_HOME: join(options.home, ".config"),
        REN_URL: options.url,
      },
      terminal: {
        cols: 200,
        rows: 50,
        data: (_terminal, data) => {
          terminal.screen += Buffer.from(data).toString()
        },
      },
    },
  )
  return {
    child,
    screen: () => terminal.screen,
    type: (keys: string) => child.terminal?.write(keys),
    // oxlint-disable-next-line ren/no-comments -- The position after the text, for the next search.
    sees: (text: string, after = 0) =>
      until(
        () => {
          const at = terminal.screen.indexOf(text, after)
          return at === -1 ? undefined : at + text.length
        },
        () => `${text}\n---\n${terminal.screen}`,
      ),
  }
}

export type Terminal = ReturnType<typeof openTerminal>

export const codeOf = async (terminal: Terminal) => {
  await terminal.sees("The code works for 10 minutes")
  const code = /[A-HJ-NP-Z]{4}-[2-9]{4}/u.exec(terminal.screen())?.[0]
  if (!code) throw new Error(`No code in the terminal:\n${terminal.screen()}`)
  return code
}

// oxlint-disable-next-line ren/no-comments -- What the person does on the approval page. `headers` are the ones of a page of Ren.
export const approve = async (options: {
  readonly url: string
  readonly code: string
  readonly headers: Readonly<Record<string, string>>
  readonly organizationId: string
  readonly change?: Readonly<Record<string, unknown>>
}) => {
  const post = (path: string, body: unknown) =>
    fetch(`${options.url}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", ...options.headers },
      body: JSON.stringify(body),
    })
  const found = await post("/device-pairings/find", { code: options.code })
  const waiting = Schema.decodeUnknownSync(Found)(await found.json())
  return post(`/device-pairings/${waiting.id}/approve`, {
    isOwnComputer: true,
    organizationId: options.organizationId,
    keepsCheckpoints: true,
    letsAgentsMove: true,
    ...options.change,
  })
}

// oxlint-disable-next-line ren/no-comments -- The person at the computer says yes to the organization that the terminal shows.
export const confirm = async (terminal: Terminal) => {
  await terminal.sees("Is this right?")
  terminal.type("y\r")
  return terminal.sees("● Connected")
}

export const programsOf = (home: string) => {
  const found = Bun.spawnSync(["pgrep", "-f", join(home, ".ren", "bin", "ren-device-")])
  return new TextDecoder().decode(found.stdout).trim().split("\n").filter(Boolean).map(Number)
}

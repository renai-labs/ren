import { expect, test } from "bun:test"
import { ConfigProvider, Effect } from "effect"
import { MachineProviders } from "../src/machine-providers.js"

const selected = (settings: Readonly<Record<string, string>>) =>
  MachineProviders.selected.pipe(Effect.provide(ConfigProvider.layer(ConfigProvider.fromUnknown(settings))))

test("a deployment names its machine providers in order, and keeps its old setting until it does", async () => {
  expect(await Effect.runPromise(selected({ MACHINE_PROVIDERS: "e2b, docker", SANDBOX_PROVIDER: "cell" }))).toEqual([
    "e2b",
    "docker",
  ])
  expect(await Effect.runPromise(selected({ MACHINE_PROVIDERS: "e2b,cloudflare" }))).toEqual(["e2b", "cloudflare"])
  expect(await Effect.runPromise(selected({ MACHINE_PROVIDERS: "e2b,boat" }))).toEqual(["e2b", "boat"])
  expect(await Effect.runPromise(selected({ SANDBOX_PROVIDER: "cell" }))).toEqual(["cloudflare", "docker"])
  expect(await Effect.runPromise(selected({ MACHINE_PROVIDERS: "", SANDBOX_PROVIDER: "e2b" }))).toEqual(["e2b"])
  expect(await Effect.runPromise(selected({}))).toEqual(["local", "docker"])
})

test("with a list, a wrong old setting that nothing reads does not stop the start", async () => {
  const settings = { MACHINE_PROVIDERS: "docker,e2b", SANDBOX_PROVIDER: "gone" }
  expect(await Effect.runPromise(selected(settings))).toEqual(["docker", "e2b"])
  await Effect.runPromise(
    MachineProviders.warnOfOld.pipe(Effect.provide(ConfigProvider.layer(ConfigProvider.fromUnknown(settings)))),
  )
  expect((await Effect.runPromise(selected({ SANDBOX_PROVIDER: "gone" }).pipe(Effect.flip)))._tag).toBe("ConfigError")
})

test.each(["e2b,unknown", "e2b,e2b", "docker", "docker,boat"])(
  "a list that Ren cannot run stops the start: %p",
  async (listed) => {
    const error = await Effect.runPromise(
      selected({ MACHINE_PROVIDERS: listed, SANDBOX_PROVIDER: "e2b" }).pipe(Effect.flip),
    )
    expect(error._tag).toBe("ConfigError")
  },
)

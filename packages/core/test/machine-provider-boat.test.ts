import { afterAll, beforeEach, describe, expect } from "bun:test"
import { Auth } from "@ren/schema/auth"
import { Hand } from "@ren/schema/hand"
import { MachineTemplate } from "@ren/schema/machine-template"
import { Space } from "@ren/schema/space"
import { ConfigProvider, Duration, Effect, Layer, Option } from "effect"
import { FetchHttpClient } from "effect/http"
import { join } from "node:path"
import { BoatImage } from "../script/boat-image.js"
import { Boat } from "../src/machine-provider/boat.js"
import { MachineProvider } from "../src/machine-provider.js"
import { BoatServer } from "./lib/boat-server.js"
import { testEffect } from "./lib/effect.js"

const boat = BoatServer.make({ key: "boat_test" })
afterAll(() => boat.stop())
beforeEach(() => boat.reset())

const it = testEffect(Layer.empty)

const providerWith = (settings: Readonly<Record<string, string>> = {}) =>
  Boat.provider.pipe(
    Effect.flatMap(MachineProvider.managed),
    Effect.provide(FetchHttpClient.layer),
    Effect.provide(
      ConfigProvider.layer(
        ConfigProvider.fromUnknown({
          BOAT_API_KEY: "boat_test",
          BOAT_API_URL: boat.url,
          BOAT_IMAGE: "ren-hand-1",
          BOAT_OWNER: "ren-test",
          ...settings,
        }),
      ),
    ),
  )

const handId = Hand.ID.make("env_01M5VZPQGNDCJ83K6SSKJMWH91")

const inputOf = (config: Record<string, string> = {}) => ({
  labels: {
    kind: "hand" as const,
    id: handId,
    generation: 3,
    organizationId: Auth.OrganizationID.make("org_01"),
    spaceId: Space.ID.make("spc_01"),
  },
  config,
  image: Option.none<string>(),
  variables: { REN_HAND: "1", REN_NOTE: "it's here" },
  network: MachineProvider.unrestricted,
})

const live = () => [...boat.sandboxes.values()].filter((sandbox) => !sandbox.isDeleted)

const creates = () => boat.seen.filter((request) => request.method === "POST" && request.path.endsWith("/sandboxes"))

describe("the life of a machine", () => {
  it.live("starts a hand from the image, with its variables, a public port and none of the account’s secrets", () =>
    Effect.gen(function* () {
      const provider = yield* providerWith()
      const created = yield* provider.life.create(inputOf({ size: "large" }))
      expect(created).toEqual({
        binding: { sandboxId: "bx_22222222", url: "https://calm-22222222-4100.on.boat.dev" },
        url: "https://calm-22222222-4100.on.boat.dev",
      })
      expect(creates().at(0)?.body).toMatchObject({
        type: "large",
        from: "ren-hand-1",
        noEnv: true,
        ttlSeconds: 600,
        hostedPorts: [{ port: 4100, public: true }],
        files: [{ path: "/home/user/.ren/brain.env", content: `REN_HAND='1'\nREN_NOTE='it'"'"'s here'\n` }],
      })
      expect(boat.sandboxes.get("bx_22222222")?.labels).toEqual({
        ren_owner: "ren-test",
        ren_machine: `ren-test/${handId}/3`,
        ren_kind: "hand",
        ren_id: handId,
        ren_generation: "3",
        ren_organization: "org_01",
        ren_space: "spc_01",
        ren_sandbox: "ren-test/bx_22222222",
      })
      expect(yield* provider.life.list).toEqual([{ kind: "hand", id: handId, generation: 3, binding: created.binding }])
    }),
  )

  it.live("sleeps and wakes with its files, and a delete is final", () =>
    Effect.gen(function* () {
      const provider = yield* providerWith()
      const { binding, url } = yield* provider.life.create(inputOf())
      const sandbox = boat.sandboxes.get("bx_22222222")
      if (!sandbox || !provider.keepAlive) return yield* Effect.die(new Error("no sandbox"))
      expect(yield* provider.life.status(binding)).toBe("running")
      yield* provider.keepAlive(binding, Duration.minutes(30))
      yield* provider.keepAlive(binding, Duration.minutes(10))
      expect(sandbox.ttlSeconds).toBe(1800)

      sandbox.state = "archiving"
      expect(yield* provider.life.status(binding)).toBe("paused")
      expect((yield* Effect.flip(provider.keepAlive(binding, Duration.minutes(10))))._tag).toBe(
        "MachineProvider.Failed",
      )
      expect(yield* provider.life.resume(binding, MachineProvider.unrestricted)).toEqual({ url })
      expect(yield* provider.life.status(binding)).toBe("running")
      yield* provider.life.resume(binding, MachineProvider.unrestricted)
      expect(boat.seen.filter((request) => request.path.endsWith("/resume"))).toHaveLength(2)

      yield* provider.life.destroy(binding)
      yield* provider.life.destroy(binding)
      expect(yield* provider.life.status(binding)).toBe("gone")
      expect((yield* Effect.flip(provider.life.resume(binding, MachineProvider.unrestricted)))._tag).toBe(
        "MachineProvider.Gone",
      )
    }),
  )

  it.live("a machine whose files Boat deleted is gone", () =>
    Effect.gen(function* () {
      const provider = yield* providerWith()
      const { binding } = yield* provider.life.create(inputOf())
      const sandbox = boat.sandboxes.get("bx_22222222")
      if (sandbox) Object.assign(sandbox, { state: "archived", dataExpiredAt: "2026-12-01T00:00:00Z" })
      expect(yield* provider.life.status(binding)).toBe("gone")
      expect((yield* Effect.flip(provider.life.resume(binding, MachineProvider.unrestricted)))._tag).toBe(
        "MachineProvider.Gone",
      )
    }),
  )

  it.live("runs hands only, and offers no egress and no host list", () =>
    Effect.gen(function* () {
      const provider = yield* providerWith()
      expect(provider.info).toMatchObject({ brain: null, isHand: true, canLimitHosts: false, life: "Managed" })
      expect(provider.egress).toEqual([])
      expect(provider.hand).toEqual({ root: "/home/user/workspace", hosts: ["*.on.boat.dev"] })
    }),
  )
})

describe("one create makes one machine", () => {
  it.live("a second create of the same generation gives the first machine", () =>
    Effect.gen(function* () {
      const provider = yield* providerWith()
      const first = yield* provider.life.create(inputOf())
      expect(yield* provider.life.create(inputOf())).toEqual(first)
      expect(creates()).toHaveLength(1)
    }),
  )

  it.live("a create whose answer was lost asks again with the same key", () =>
    Effect.gen(function* () {
      const provider = yield* providerWith()
      boat.faults.push({
        on: "POST /api/v1/sandboxes$",
        isAfter: true,
        answer: () => boat.refuse(502, "bad_gateway", "Bad gateway"),
      })
      yield* provider.life.create(inputOf())
      expect(live()).toHaveLength(1)
      expect(creates()).toHaveLength(2)
      expect(new Set(creates().map((request) => request.idempotencyKey)).size).toBe(1)
    }),
  )

  it.live("an earlier create that stopped before its last label is finished, not repeated", () =>
    Effect.gen(function* () {
      const provider = yield* providerWith()
      boat.add({
        id: "bx_33333333",
        state: "archived",
        labels: { ren_owner: "ren-test", ren_machine: `ren-test/${handId}/3` },
      })
      const created = yield* provider.life.create(inputOf())
      expect(created.binding).toMatchObject({ sandboxId: "bx_33333333" })
      expect(creates()).toHaveLength(0)
      expect(boat.sandboxes.get("bx_33333333")).toMatchObject({
        state: "provisioning",
        labels: { ren_sandbox: "ren-test/bx_33333333", ren_organization: "org_01" },
      })
    }),
  )
})

describe("a start that fails", () => {
  it.live("deletes the machine, and the next create makes a new one", () =>
    Effect.gen(function* () {
      const provider = yield* providerWith()
      boat.faults.push({ on: "PATCH", answer: () => boat.refuse(400, "invalid_labels", "Bad labels") })
      const error = yield* Effect.flip(provider.life.create(inputOf()))
      expect(error.message).toContain("invalid_labels")
      expect(live()).toHaveLength(0)
      yield* provider.life.create(inputOf())
      expect(live()).toHaveLength(1)
    }),
  )

  it.live("a machine that Boat could not provide is replaced, and Boat’s reason is shown", () =>
    Effect.gen(function* () {
      const provider = yield* providerWith()
      const { binding } = yield* provider.life.create(inputOf())
      const sandbox = boat.sandboxes.get("bx_22222222")
      if (!sandbox || !provider.bootError) return yield* Effect.die(new Error("no sandbox"))
      expect(yield* provider.bootError(binding)).toEqual(Option.none())
      sandbox.files.set("/home/user/.ren/boot.error", "downloads\n")
      expect(yield* provider.bootError(binding)).toMatchObject({ value: { isRelease: true } })
      Object.assign(sandbox, { state: "error", error: "no machine was ready" })
      expect(yield* provider.bootError(binding)).toEqual(
        Option.some({ reason: "Boat could not start the machine: no machine was ready", isRelease: false }),
      )
      yield* provider.life.create(inputOf())
      expect(live().map((each) => each.state)).toEqual(["provisioning"])
    }),
  )

  it.live("a refused key names its setting, and nothing starts", () =>
    Effect.gen(function* () {
      const provider = yield* providerWith({ BOAT_API_KEY: "boat_wrong" })
      const error = yield* Effect.flip(provider.life.create(inputOf()))
      expect(error).toMatchObject({
        _tag: "MachineProvider.Failed",
        message: "Boat list answered 401 unauthorized: Unauthorized Check BOAT_API_KEY.",
      })
      expect(creates()).toHaveLength(0)
    }),
  )

  it.live("a full account waits for as long as Boat says, and an unpaid one fails", () =>
    Effect.gen(function* () {
      const provider = yield* providerWith()
      boat.faults.push({
        on: "POST /api/v1/sandboxes$",
        answer: () => boat.refuse(429, "rate_limited", "A start limit is full.", { retryAfterSeconds: 40 }),
      })
      expect(yield* Effect.flip(provider.life.create(inputOf()))).toMatchObject({
        _tag: "MachineProvider.Capacity",
        retryAfter: Duration.seconds(40),
      })
      boat.faults.push({
        on: "POST /api/v1/sandboxes$",
        answer: () => boat.refuse(402, "billing_required", "Add money to the wallet."),
      })
      expect(yield* Effect.flip(provider.life.create(inputOf()))).toMatchObject({
        _tag: "MachineProvider.Failed",
        message: "Boat create answered 402 billing_required: Add money to the wallet.",
      })
    }),
  )

  it.live("a missing setting stops the start of Ren", () =>
    Effect.gen(function* () {
      expect((yield* Effect.flip(providerWith({ BOAT_API_KEY: "" })))._tag).toBe("ConfigError")
      expect((yield* Effect.flip(providerWith({ BOAT_IMAGE: "" })))._tag).toBe("ConfigError")
    }),
  )
})

describe("templates", () => {
  const machineTemplateId = MachineTemplate.ID.make("tpl_01JX4M2T9V8K3N6P5Q7R2S4W1Y")

  const imagesOf = Effect.gen(function* () {
    const provider = yield* providerWith()
    if (!provider.images) return yield* Effect.die(new Error("no images"))
    return { ...provider, images: provider.images }
  })

  it.live("an Android template builds one image with KVM, the SDK, an emulator and build tools", () =>
    Effect.gen(function* () {
      const { check, images } = yield* imagesOf
      const config = yield* check({ size: "large", toolset: "android", buildCommands: ["echo 'done'"] })
      const started = yield* images.start({ machineTemplateId, config })
      if (started._tag !== "Building") return yield* Effect.die(new Error(started._tag))
      expect(yield* images.start({ machineTemplateId, config })).toEqual(started)
      expect(creates()).toHaveLength(1)

      const builder = boat.sandboxes.get("bx_22222222")
      if (!builder) return yield* Effect.die(new Error("no builder"))
      const script = builder.files.get("/tmp/ren-build.sh") ?? ""
      expect(builder).toMatchObject({ type: "large", from: "ren-hand-1", setupScript: "bash /tmp/ren-build.sh" })
      for (const part of [
        "test -c /dev/kvm",
        "openjdk-17-jdk-headless",
        "platform-tools emulator",
        "build-tools;36.0.0",
        "system-images;android-34;google_apis;x86_64",
        "emulator -accel-check",
      ])
        expect(script).toContain(part)
      expect((yield* Effect.promise(() => Bun.$`bash -n < ${new Response(script)}`.nothrow().quiet())).exitCode).toBe(0)

      expect((yield* images.status(started.id))._tag).toBe("Building")
      builder.setupStatus = "done"
      expect((yield* images.status(started.id))._tag).toBe("Building")
      const [name, snapshot] = [...boat.snapshots].at(0) ?? []
      if (!name || !snapshot) return yield* Effect.die(new Error("no snapshot"))
      expect(name).toMatch(/^ren-01jx4m2t9v8k3n6p5q7r2s4w1y-[0-9a-f]{16}$/)
      expect(live()).toHaveLength(1)
      snapshot.status = "ready"
      expect(yield* images.status(started.id)).toEqual({ _tag: "Ready", image: name, system: "ren-hand-1" })
      expect(live()).toHaveLength(0)
      expect(yield* images.start({ machineTemplateId, config })).toMatchObject({ _tag: "Ready", image: name })
    }),
  )

  it.live("a build that fails gives Boat’s reason and leaves no machine", () =>
    Effect.gen(function* () {
      const { check, images } = yield* imagesOf
      const started = yield* images.start({
        machineTemplateId,
        config: yield* check({ packages: { apt: ["nope"] } }),
      })
      if (started._tag !== "Building") return yield* Effect.die(new Error(started._tag))
      const builder = boat.sandboxes.get("bx_22222222")
      if (builder) Object.assign(builder, { setupStatus: "failed", setupError: "exit 100: Unable to locate package" })
      expect(yield* images.status(started.id)).toEqual({
        _tag: "Failed",
        reason: "exit 100: Unable to locate package",
      })
      expect(live()).toHaveLength(0)
    }),
  )

  it.live("a template that installs nothing uses the image of Ren and costs no build", () =>
    Effect.gen(function* () {
      const { check, images } = yield* imagesOf
      expect(yield* images.start({ machineTemplateId, config: yield* check({ size: "small" }) })).toEqual({
        _tag: "Ready",
        image: "ren-hand-1",
        system: "ren-hand-1",
      })
      expect(boat.seen).toHaveLength(0)
    }),
  )

  it.live("a small machine cannot have the Android tools, and a new size or toolset needs a new machine", () =>
    Effect.gen(function* () {
      const { check, images } = yield* imagesOf
      expect((yield* Effect.flip(check({ size: "small", toolset: "android" }))).message).toContain("more memory")
      const base = yield* check({})
      expect(images.stepsBetween(base, yield* check({ size: "large" }))).toEqual(Option.none())
      expect(images.stepsBetween(base, yield* check({ toolset: "android" }))).toEqual(Option.none())
      expect(images.stepsBetween(base, yield* check({ buildCommands: ["true"] }))).toEqual(
        Option.some([{ command: "true", user: "user" }]),
      )
    }),
  )
})

it.live(
  "says what each size costs before a machine starts, and gives no price to customers that Ren does not know",
  () =>
    Effect.gen(function* () {
      const { info } = yield* providerWith()
      expect(info.prices?.map((offer) => [offer.config.size, offer.providerPrice.microUsdPerHour])).toEqual([
        ["small", 18_000],
        ["default", 36_000],
        ["large", 72_000],
        ["xlarge", 200_000],
      ])
      for (const offer of info.prices ?? []) {
        expect(offer.customerPrice).toBeNull()
        expect(offer.providerPrice).toMatchObject({
          billedEverySeconds: 1,
          minimumSeconds: 0,
          renewsEverySeconds: null,
        })
        expect(offer.notIncluded.join(" ")).toContain("renews until it is canceled")
      }
      expect(JSON.stringify(info.configSchema)).toContain("small $0.018, default $0.036, large $0.072, xlarge $0.200")
      expect(boat.seen).toHaveLength(0)
    }),
)

it.live("Ren’s own image has a name that follows its content, and a script that Bash and Boat accept", () =>
  Effect.gen(function* () {
    const { image, script } = yield* BoatImage.imageOf(join(import.meta.dir, "../../.."))
    expect(image).toMatch(/^ren-hand-[0-9a-f]{16}$/)
    expect(script.length).toBeLessThan(256_000)
    expect(script).toContain("systemctl enable ren.service")
    expect((yield* Effect.promise(() => Bun.$`bash -n < ${new Response(script)}`.nothrow().quiet())).exitCode).toBe(0)
  }),
)

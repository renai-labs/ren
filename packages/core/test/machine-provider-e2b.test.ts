import { afterAll, describe, expect } from "bun:test"
import { Machines } from "../src/machines.js"
import { Auth } from "@ren/schema/auth"
import { Brain } from "@ren/schema/brain"
import { MachineTemplate } from "@ren/schema/machine-template"
import { Space } from "@ren/schema/space"
import { ConfigProvider, DateTime, Duration, Effect, Layer, Option, Redacted } from "effect"
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http"
import { E2BSandbox } from "../src/machine-provider/e2b.js"
import { MachineProvider } from "../src/machine-provider.js"
import { testEffect } from "./lib/effect.js"

interface Seen {
  readonly method: string
  readonly host: string
  readonly path: string
  readonly query: URLSearchParams
  readonly body: string
}

const seen: Array<Seen> = []

// oxlint-disable-next-line ren/no-comments -- The tags of the E2B templates that the fake has built, and the status its next build ends with.
const built = new Map<string, Array<string>>()
const builds = { status: "ready" as "ready" | "error" }
// oxlint-disable-next-line ren/no-comments -- The next create answers 429, as E2B does when the team has no room.
const full = { next: false }
const bootError = { text: "" }
// oxlint-disable-next-line ren/no-comments -- As E2B answers: a failed status has the reason's message only, and its log's first page; the logs endpoint gives the last lines.
const buildLog = [
  "Building template e2b_tpl/bld_1",
  "CACHED [base] FROM TEMPLATE ren-brain:system",
  ...Array.from({ length: 20 }, (_, index) => `[builder 2/2] [stdout]: Get:${index} http://deb.debian.org`),
  "[builder 2/2] [stderr]: E: Unable to locate package nope",
  "Build failed: failed to run command: exit status 100",
].map((message) => ({ timestamp: "2026-11-09T19:00:00Z", level: "debug", message }))

const newest = Date.parse("2026-10-29T12:00:00Z")

const runs = Array.from({ length: 250 }, (_, index) => ({
  id: `event-${index}`,
  type: "sandbox.lifecycle.paused",
  timestamp: new Date(newest - index * 60_000).toISOString(),
  sandboxId: "sbx_1",
  eventData: {
    sandbox_metadata: {
      owner: "ren-test-a",
      brain: "brn_01",
      generation: "1",
      organization: "org_01",
      space: "spc_01",
    },
    execution: { started_at: "2026-10-29T11:00:00Z", vcpu_count: 2, memory_mb: 2048, execution_time: 60_000 },
    pause_mode: "full",
  },
}))

// oxlint-disable-next-line ren/no-comments -- Fixed answers by path: a resume, a network update, and the template build API (tags, a build request, its steps and its status).
const answers: Readonly<Record<string, () => Response>> = {
  "/sandboxes/sbx_asleep": () => Response.json({ sandboxID: "sbx_asleep", state: "paused" }),
  "/sandboxes/sbx_odd": () => Response.json({ sandboxID: "sbx_odd", state: "snapshotting" }),
  "/sandboxes/sbx_plain": () => Response.json({ sandboxID: "sbx_plain" }),
  "/sandboxes/sbx_asleep/metrics": () => new Response("not running", { status: 400 }),
  "/sandboxes/sbx_1/metrics": () => Response.json([]),
  "/sandboxes/sbx_1": () => Response.json({ sandboxID: "sbx_1", envdAccessToken: "envd", state: "running" }),
  "/sandboxes/sbx_1/connect": () => Response.json({ sandboxID: "sbx_1" }),
  "/sandboxes/sbx_1/network": () => new Response(null, { status: 204 }),
  "/v3/templates": () => {
    const requested = JSON.parse(seen.at(-1)?.body ?? "{}")
    if (builds.status === "ready") built.set(requested.name, [...(built.get(requested.name) ?? []), ...requested.tags])
    return Response.json({ templateID: "e2b_tpl", buildID: "bld_1" }, { status: 202 })
  },
  "/v2/templates/e2b_tpl/builds/bld_1": () => new Response(null, { status: 202 }),
  "/templates/e2b_tpl/builds/bld_1/status": () =>
    Response.json(
      builds.status === "ready"
        ? { status: "ready" }
        : {
            status: "error",
            reason: { message: "failed to run command: exit status 100", step: "2", logEntries: null },
            logEntries: buildLog.slice(0, 2),
          },
    ),
  "/templates/e2b_tpl/builds/bld_1/logs": () => {
    const query = seen.at(-1)?.query
    const newestFirst = query?.get("direction") === "backward" ? buildLog.toReversed() : buildLog
    return Response.json({ logs: newestFirst.slice(0, Number(query?.get("limit") ?? 100)) })
  },
}

const tagsOf = (name: string) => () =>
  built.has(name)
    ? Response.json((built.get(name) ?? []).map((tag) => ({ tag })))
    : new Response("not found", { status: 404 })

// oxlint-disable-next-line ren/no-comments -- `isLost`: the sandbox has no start variables.
const upload = { fails: false, isLost: false }

const envFile = (method: string, url: URL) => {
  if (method === "GET") return new Response(null, { status: upload.isLost ? 404 : 200 })
  return upload.fails
    ? new Response("upload interrupted", { status: 503 })
    : Response.json([{ path: url.searchParams.get("path") }])
}

const created = () => {
  if (!full.next) return Response.json({ sandboxID: "sbx_1", domain: "e2b.test", envdAccessToken: "envd" })
  full.next = false
  return new Response("rate limited", { status: 429, headers: { "retry-after": "20" } })
}

const answerOf = (url: URL) => {
  const name = url.pathname.match(/^\/templates\/([^/]+)\/tags$/)?.[1]
  return name ? tagsOf(name) : answers[url.pathname]
}

// oxlint-disable-next-line ren/no-comments -- E2B's sandbox list: a paused sandbox for brn_paused, none for any other brain, and two Rens' sandboxes without a filter.
const listed = (metadata: string) => {
  if (metadata.includes("brain=brn_replay")) {
    const earlier = seen.find((request) => request.path === "/sandboxes" && request.method === "POST")
    return earlier ? [{ sandboxID: "sbx_1", state: "running", metadata: JSON.parse(earlier.body).metadata }] : []
  }
  if (metadata.includes("brain=brn_paused"))
    return [
      {
        sandboxID: "sbx_1",
        templateID: "original-image",
        state: "paused",
        metadata: { owner: "ren-test-a", brain: "brn_paused", kind: "brain", generation: "1" },
      },
    ]
  if (metadata.includes("brain=")) return []
  return [
    { sandboxID: "sbx_mine", state: "running", metadata: { owner: "ren-test-a", brain: "brn_01", generation: "1" } },
    { sandboxID: "sbx_theirs", state: "running", metadata: { owner: "ren-v2-dev", brain: "brn_02", generation: "1" } },
  ]
}

const search = (metadata: string) =>
  metadata.includes("brain=brn_limited")
    ? new Response("rate limited", { status: 429, headers: { "retry-after": "3600" } })
    : Response.json(listed(metadata))

// oxlint-disable-next-line ren/no-comments -- A local server answers as the E2B API and as envd. The client below sends every request here and keeps the host it meant in x-target-host.
const e2b = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch: async (request) => {
    const url = new URL(request.url)
    seen.push({
      method: request.method,
      host: request.headers.get("x-target-host") ?? "",
      path: url.pathname,
      query: url.searchParams,
      body: await request.text(),
    })
    if (url.pathname === "/v2/sandboxes") return search(url.searchParams.get("metadata") ?? "")
    if (url.pathname === "/sandboxes" && request.method === "POST") return created()
    if (url.searchParams.get("path") === "/home/user/.ren/boot.error") {
      expect(request.method).toBe("GET")
      expect(request.headers.get("x-access-token")).toBe("envd")
      return new Response(bootError.text, { status: bootError.text ? 200 : 404 })
    }
    if (url.pathname === "/files") return envFile(request.method, url)
    const answer = answerOf(url)
    if (answer) return answer()
    if (url.pathname === "/events/sandboxes") {
      const offset = Number(url.searchParams.get("offset") ?? "0")
      return Response.json(runs.slice(offset, offset + Number(url.searchParams.get("limit"))))
    }
    return new Response("not found", { status: 404 })
  },
})
afterAll(() => e2b.stop(true))

const local = Layer.effect(
  HttpClient.HttpClient,
  Effect.gen(function* () {
    const client = yield* HttpClient.HttpClient
    return HttpClient.mapRequest(client, (request) => {
      const url = URL.parse(request.url)
      if (!url) return request
      return request.pipe(
        HttpClientRequest.setUrl(`http://127.0.0.1:${e2b.port}${url.pathname}${url.search}`),
        HttpClientRequest.setHeader("x-target-host", url.host),
      )
    })
  }),
).pipe(Layer.provide(FetchHttpClient.layer))

const it = testEffect(
  Machines.layer([E2BSandbox.provider]).pipe(
    Layer.provide(local),
    Layer.provide(
      ConfigProvider.layer(
        ConfigProvider.fromUnknown({
          E2B_API_KEY: "e2b_test",
          E2B_DOMAIN: "e2b.test",
          E2B_API_URL: `http://127.0.0.1:${e2b.port}`,
          E2B_OWNER: "ren-test-a",
          E2B_VCPU_SECOND_MICRO_USD: "14",
          E2B_GIB_SECOND_MICRO_USD: "4.5",
        }),
      ),
    ),
  ),
)

const proxy = {
  address: "egress.ren.dev:1080",
  username: "ren-login",
  password: Redacted.make("secret"),
  ca: Option.some("-----BEGIN CERTIFICATE-----\nCA\n-----END CERTIFICATE-----\n"),
}

const owner = { organizationId: Auth.OrganizationID.make("org_01"), spaceId: Space.ID.make("spc_01") }

const network = {
  allowOut: ["*"],
  denyOut: ["0.0.0.0/0"],
  egressProxy: { address: "egress.ren.dev:1080", username: "ren-login", password: "secret" },
}

describe("E2BSandbox with an egress", () => {
  it.live("a hand's first update uses the original configuration path with the sandbox's current access token", () =>
    Effect.gen(function* () {
      const provider = yield* Machines.defaultBrain.pipe(Effect.flatMap(MachineProvider.managed))
      if (!provider.bootstrapHand) return yield* Effect.die(new Error("No first update"))
      seen.length = 0
      yield* provider.bootstrapHand(
        { sandboxId: "sbx_1", domain: "e2b.test", port: 4100 },
        { REN_HAND: "1", REN_BUNDLES: "[]" },
      )
      const config = seen.find((request) => request.method === "POST" && request.path === "/files")
      expect(config?.query.get("path")).toBe("/home/user/.ren/brain.env")
      expect(config?.body).toContain("REN_BUNDLES='[]'")
    }),
  )
  it.live("a fatal startup report gives Ren a safe reason, never arbitrary text from the machine", () =>
    Effect.gen(function* () {
      const provider = yield* Machines.defaultBrain.pipe(Effect.flatMap(MachineProvider.managed))
      const binding = { sandboxId: "sbx_1", domain: "e2b.test", port: 4800 }
      if (!provider.bootError) return yield* Effect.die(new Error("No boot error reader"))
      expect(yield* provider.bootError(binding)).toEqual(Option.none())
      bootError.text = "starter\n"
      expect(Option.getOrThrow(yield* provider.bootError(binding))).toEqual({
        reason: expect.stringContaining("starter"),
        isRelease: false,
      })
      bootError.text = "downloads\n"
      expect(Option.getOrThrow(yield* provider.bootError(binding))).toMatchObject({ isRelease: true })
      bootError.text = "variables\n"
      expect(Option.getOrThrow(yield* provider.bootError(binding))).toMatchObject({ isRelease: false })
      bootError.text = "https://store.test/archive?signature=private"
      expect(Option.getOrThrow(yield* provider.bootError(binding)).reason).not.toContain("private")
      bootError.text = ""
    }),
  )
  it.live(
    "replaying a create after publication recovers the original image and versions without putting links in metadata",
    () =>
      Effect.gen(function* () {
        const provider = yield* Machines.defaultBrain.pipe(Effect.flatMap(MachineProvider.managed))
        seen.length = 0
        const create = (image: string, version: string) =>
          provider.life.create({
            labels: { kind: "brain", id: Brain.ID.make("brn_replay"), generation: 1, ...owner },
            config: {},
            image: Option.some(image),
            network: MachineProvider.unrestricted,
            variables: {
              REN_BUNDLES: JSON.stringify(
                ["starter", "brain", "dependencies", "executor", "claude"].map((kind) => ({
                  kind,
                  version,
                  sha256: "0".repeat(64),
                  tree: version,
                  url: "https://storage.test/check?signature=private",
                })),
              ),
            },
          })
        const first = yield* create("base:a", "a".repeat(16))
        const replay = yield* create("base:b", "b".repeat(16))
        expect(replay.binding).toEqual(first.binding)
        expect(replay.binding).toMatchObject({ launch: { image: "base:a", versions: { starter: "a".repeat(16) } } })
        const posts = seen.filter((request) => request.path === "/sandboxes" && request.method === "POST")
        expect(posts).toHaveLength(1)
        expect(posts.at(0)?.body).not.toContain("signature")
      }),
  )

  it.live("a create that finds its sandbox without the start variables makes another in its place", () =>
    Effect.gen(function* () {
      const provider = yield* Machines.defaultBrain.pipe(Effect.flatMap(MachineProvider.managed))
      seen.length = 0
      const create = provider.life.create({
        labels: { kind: "brain", id: Brain.ID.make("brn_replay"), generation: 1, ...owner },
        config: {},
        image: Option.none(),
        network: MachineProvider.unrestricted,
        variables: { REN_URL: "http://ren.test" },
      })
      Object.assign(upload, { fails: true, isLost: true })
      yield* create.pipe(Effect.flip)
      upload.fails = false
      yield* create.pipe(Effect.ensuring(Effect.sync(() => (upload.isLost = false))))
      expect(
        seen.flatMap((request) =>
          request.method === "DELETE" || request.method === "POST" ? [`${request.method} ${request.path}`] : [],
        ),
      ).toEqual(["POST /sandboxes", "POST /files", "DELETE /sandboxes/sbx_1", "POST /sandboxes", "POST /files"])
    }),
  )

  it.live("create, resume and every network update carry the proxy login (C38), and the CA reaches the sandbox", () =>
    Effect.gen(function* () {
      const provider = yield* Machines.defaultBrain.pipe(Effect.flatMap(MachineProvider.managed))
      seen.length = 0
      const created = yield* provider.life.create({
        labels: { kind: "brain", id: Brain.ID.make("brn_01"), generation: 1, ...owner },
        config: {},
        variables: { REN_BRAIN_ID: "brn_01" },
        image: Option.none(),
        network: { egressTraffic: { _tag: "All", proxy }, hosts: Option.none() },
      })
      const create = seen.find((request) => request.path === "/sandboxes" && request.method === "POST")
      expect(JSON.parse(create?.body ?? "{}")).toMatchObject({ network })
      const files = seen.filter((request) => request.path === "/files").map((request) => request.host)
      expect(files).toEqual(["49983-sbx_1.e2b.test", "49983-sbx_1.e2b.test"])
      expect(seen.some((request) => request.body.includes("BEGIN CERTIFICATE"))).toBe(true)

      seen.length = 0
      yield* provider.life.resume(created.binding, {
        egressTraffic: { _tag: "All", proxy },
        hosts: Option.none(),
      })
      const update = seen.find((request) => request.path === "/sandboxes/sbx_1/network")
      expect(update?.method).toBe("PUT")
      expect(JSON.parse(update?.body ?? "{}")).toEqual(network)
    }),
  )

  it.live(
    "this Ren sees only the sandboxes of its E2B_OWNER, so its cleanup never destroys another Ren's, and without an egress a create sends no network config",
    () =>
      Effect.gen(function* () {
        const provider = yield* Machines.defaultBrain.pipe(Effect.flatMap(MachineProvider.managed))
        seen.length = 0
        expect((yield* provider.life.list).map((each) => each.binding)).toEqual([
          { sandboxId: "sbx_mine", domain: "e2b.test", port: 4800 },
        ])
        yield* provider.life.create({
          labels: { kind: "brain", id: Brain.ID.make("brn_03"), generation: 1, ...owner },
          config: {},
          variables: {},
          image: Option.none(),
          network: MachineProvider.unrestricted,
        })
        const create = seen.find((request) => request.path === "/sandboxes" && request.method === "POST")
        expect(JSON.parse(create?.body ?? "{}").metadata).toEqual({
          owner: "ren-test-a",
          brain: "brn_03",
          generation: "1",
          kind: "brain",
          organization: "org_01",
          space: "spc_01",
        })
        expect(JSON.parse(create?.body ?? "{}").network).toBeUndefined()
      }),
  )

  it.live("a create that finds its sandbox paused resumes it before the network update, and makes no other", () =>
    Effect.gen(function* () {
      const provider = yield* Machines.defaultBrain.pipe(Effect.flatMap(MachineProvider.managed))
      seen.length = 0
      const recovered = yield* provider.life.create({
        labels: { kind: "brain", id: Brain.ID.make("brn_paused"), generation: 1, ...owner },
        config: {},
        variables: { REN_BUNDLES: "[]" },
        image: Option.none(),
        network: { egressTraffic: { _tag: "All", proxy }, hosts: Option.none() },
      })
      expect(MachineProvider.launchOf(recovered.binding)).toEqual({
        image: "original-image",
        format: "legacy",
        versions: {},
      })
      expect(
        seen
          .filter((request) => request.path.startsWith("/sandboxes"))
          .map((request) => `${request.method} ${request.path}`),
      ).toEqual(["POST /sandboxes/sbx_1/connect", "GET /sandboxes/sbx_1", "PUT /sandboxes/sbx_1/network"])
    }),
  )
})

describe("E2BSandbox capacity", () => {
  it.live("a create whose search for an earlier sandbox E2B answers 429 is Capacity with its Retry-After too", () =>
    Effect.gen(function* () {
      const provider = yield* Machines.defaultBrain.pipe(Effect.flatMap(MachineProvider.managed))
      const failure = yield* provider.life
        .create({
          labels: { kind: "brain", id: Brain.ID.make("brn_limited"), generation: 1, ...owner },
          config: {},
          variables: {},
          image: Option.none(),
          network: MachineProvider.unrestricted,
        })
        .pipe(Effect.flip)
      expect(failure).toMatchObject({ _tag: "MachineProvider.Capacity", retryAfter: Duration.hours(1) })
    }),
  )

  it.live(
    "a create that E2B answers 429 is Capacity with E2B's Retry-After, so the machine waits instead of failing",
    () =>
      Effect.gen(function* () {
        const provider = yield* Machines.defaultBrain.pipe(Effect.flatMap(MachineProvider.managed))
        full.next = true
        const error = yield* provider.life
          .create({
            labels: { kind: "brain", id: Brain.ID.make("brn_03"), generation: 1, ...owner },
            config: {},
            variables: {},
            image: Option.none(),
            network: MachineProvider.unrestricted,
          })
          .pipe(Effect.flip)
        expect(error._tag).toBe("MachineProvider.Capacity")
        expect(error._tag === "MachineProvider.Capacity" && Duration.toSeconds(error.retryAfter)).toBe(20)
      }),
  )
})

describe("E2BSandbox template builds", () => {
  const buildOf = Effect.map(Machines.defaultBrain, (provider) =>
    Option.getOrThrow(Option.fromUndefinedOr(provider.images)),
  )

  it.live(
    "a build starts from the system image with one RUN per package manager and per build command and returns at once; its status gives the image; the same config again is ready at once",
    () =>
      Effect.gen(function* () {
        const build = yield* buildOf
        const machineTemplateId = MachineTemplate.ID.make("tpl_01ABCDEFGHJKMNPQRSTVWXYZ00")
        const config = {
          cpuCount: 4,
          memoryMiB: 4096,
          packages: { apt: ["ffmpeg"], pip: ["requests"] },
          buildCommands: ["echo ready > ~/ready"],
        }
        seen.length = 0
        builds.status = "ready"
        const started = yield* build.start({ machineTemplateId, config })
        if (started._tag !== "Building") return yield* Effect.die(new Error(`started as ${started._tag}`))
        expect(seen.some((request) => request.path.endsWith("/status"))).toBe(false)
        const requested = seen.find((request) => request.path === "/v3/templates")
        expect(JSON.parse(requested?.body ?? "{}")).toMatchObject({ cpuCount: 4, memoryMB: 4096 })
        const steps = JSON.parse(
          seen.find((request) => request.path === "/v2/templates/e2b_tpl/builds/bld_1")?.body ?? "{}",
        )
        expect(steps).toMatchObject({ fromTemplate: "ren-brain-dev", startCmd: "/opt/ren/start.sh" })
        expect(steps.steps.map((step: { readonly args: ReadonlyArray<string> }) => step.args)).toEqual([
          ["apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y 'ffmpeg'", "root"],
          [
            "(command -v pip3 || (apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y python3-pip)) && pip3 install --break-system-packages 'requests'",
            "root",
          ],
          ["echo ready > ~/ready", "user"],
        ])
        const ready = yield* build.status(started.id)
        expect(ready).toMatchObject({
          _tag: "Ready",
          system: "ren-brain-dev",
          image: expect.stringMatching(/^ren-template-01abcdefghjkmnpqrstvwxyz00:[0-9a-f]{16}$/),
        })
        expect(
          yield* build.status(JSON.stringify({ templateID: "e2b_tpl", buildID: "bld_1", image: "old" })),
        ).toMatchObject({ system: null })
        seen.length = 0
        expect(yield* build.start({ machineTemplateId, config })).toEqual(ready)
        expect(seen.some((request) => request.path === "/v3/templates")).toBe(false)
      }),
  )

  it.live("a failed build's status gives E2B's reason and the last lines of its log", () =>
    Effect.gen(function* () {
      const build = yield* buildOf
      builds.status = "error"
      const started = yield* build.start({
        machineTemplateId: MachineTemplate.ID.make("tpl_01ABCDEFGHJKMNPQRSTVWXYZ01"),
        config: { packages: { apt: ["nope"] } },
      })
      const failed = started._tag === "Building" ? yield* build.status(started.id) : started
      builds.status = "ready"
      expect(failed).toEqual({
        _tag: "Failed",
        reason: ["failed to run command: exit status 100", ...buildLog.slice(-8).map((entry) => entry.message)].join(
          "\n",
        ),
      })
    }),
  )
})

describe("E2BSandbox with the forward entry", () => {
  it.live(
    "create and each network update add the sandbox's login to requests to the egress host; without a host list the sandbox reaches any host directly",
    () =>
      Effect.gen(function* () {
        const provider = yield* Machines.defaultBrain.pipe(Effect.flatMap(MachineProvider.managed))
        seen.length = 0
        const forward = { url: "https://egress.ren.dev", username: "ren-login", password: Redacted.make("secret") }
        const created = yield* provider.life.create({
          labels: { kind: "brain", id: Brain.ID.make("brn_split"), generation: 1, ...owner },
          config: {},
          variables: { REN_BRAIN_ID: "brn_split" },
          image: Option.none(),
          network: { egressTraffic: { _tag: "CredentialRequests", entry: forward }, hosts: Option.none() },
        })
        const rules = { "egress.ren.dev": [{ transform: { headers: { "X-Ren-Login": "ren-login:secret" } } }] }
        const create = JSON.parse(
          seen.find((request) => request.path === "/sandboxes" && request.method === "POST")?.body ?? "{}",
        )
        expect(create.network).toEqual({ rules })
        expect(seen.some((request) => request.body.includes("BEGIN CERTIFICATE"))).toBe(false)

        seen.length = 0
        yield* provider.life.resume(created.binding, {
          egressTraffic: { _tag: "CredentialRequests", entry: forward },
          hosts: Option.some(["api.example.com"]),
        })
        const update = seen.find((request) => request.path === "/sandboxes/sbx_1/network")
        expect(JSON.parse(update?.body ?? "{}")).toEqual({
          allowOut: ["api.example.com", "egress.ren.dev"],
          denyOut: ["0.0.0.0/0"],
          rules,
        })
      }),
  )
})

describe("E2BSandbox templates on a machine", () => {
  it.live("a machine of a template starts from its image and gets its host list, with the apex of each wildcard", () =>
    Effect.gen(function* () {
      const provider = yield* Machines.defaultBrain.pipe(Effect.flatMap(MachineProvider.managed))
      seen.length = 0
      const created = yield* provider.life.create({
        labels: { kind: "brain", id: Brain.ID.make("brn_04"), generation: 1, ...owner },
        config: {},
        image: Option.some("ren-template-x:abc"),
        variables: {},
        network: {
          egressTraffic: { _tag: "All", proxy },
          hosts: Option.some(["api.example.com", "*.example.org"]),
        },
      })
      const create = JSON.parse(
        seen.find((request) => request.path === "/sandboxes" && request.method === "POST")?.body ?? "{}",
      )
      const limited = { ...network, allowOut: ["api.example.com", "*.example.org", "example.org"] }
      expect(create).toMatchObject({ templateID: "ren-template-x:abc", network: limited })
      seen.length = 0
      yield* provider.life.resume(created.binding, {
        egressTraffic: { _tag: "All", proxy },
        hosts: Option.some(["api.example.com"]),
      })
      const update = seen.find((request) => request.path === "/sandboxes/sbx_1/network")
      expect(JSON.parse(update?.body ?? "{}")).toEqual({ ...network, allowOut: ["api.example.com"] })
    }),
  )

  it.effect(
    "a config that only adds packages or build commands gives their steps; a removed package, a changed command or a new size gives none",
    () =>
      Effect.gen(function* () {
        const provider = yield* Machines.defaultBrain.pipe(Effect.flatMap(MachineProvider.managed))
        const from = { packages: { apt: ["ffmpeg"] }, buildCommands: ["make"] }
        expect(
          provider.images?.stepsBetween(from, {
            packages: { apt: ["ffmpeg"], pip: ["requests"] },
            buildCommands: ["make", "make test"],
          }),
        ).toEqual(
          Option.some([
            {
              command:
                "(command -v pip3 || (apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y python3-pip)) && pip3 install --break-system-packages 'requests'",
              user: "root",
            },
            { command: "make test", user: "user" },
          ]),
        )
        expect(provider.images?.stepsBetween(from, { packages: {}, buildCommands: ["make"] })).toEqual(Option.none())
        expect(provider.images?.stepsBetween(from, { ...from, buildCommands: ["make all"] })).toEqual(Option.none())
        expect(provider.images?.stepsBetween(from, { ...from, cpuCount: 4, memoryMiB: 4096 })).toEqual(Option.none())
      }),
  )
})

describe("E2BSandbox that does not run", () => {
  it.live("a paused sandbox is not gone, although E2B answers 404 to its timeout and to its network", () =>
    Effect.gen(function* () {
      const provider = yield* Machines.defaultBrain.pipe(Effect.flatMap(MachineProvider.managed))
      const bindingOf = (sandboxId: string) => ({ sandboxId, domain: "e2b.test", port: 4800 })
      const network = {
        egressTraffic: MachineProvider.noEgressTraffic,
        hosts: Option.some(["example.com"]),
      }
      const failures = (sandboxId: string) =>
        Effect.all([
          Effect.fromNullishOr(provider.keepAlive?.(bindingOf(sandboxId), Duration.minutes(5))),
          Effect.fromNullishOr(provider.updateNetwork?.(bindingOf(sandboxId), network)),
        ]).pipe(
          Effect.flatMap((calls) =>
            Effect.forEach(calls, (call) => Effect.map(Effect.flip(call), (error) => error._tag)),
          ),
        )
      expect(yield* failures("sbx_asleep")).toEqual(["MachineProvider.Paused", "MachineProvider.Paused"])
      expect(yield* failures("sbx_killed")).toEqual(["MachineProvider.Gone", "MachineProvider.Gone"])
    }),
  )

  it.live("a connect that E2B answers 404 loses the sandbox only when E2B does not know it", () =>
    Effect.gen(function* () {
      const provider = yield* Machines.defaultBrain.pipe(Effect.flatMap(MachineProvider.managed))
      const resume = (sandboxId: string) =>
        provider.life
          .resume({ sandboxId, domain: "e2b.test", port: 4800 }, MachineProvider.unrestricted)
          .pipe(Effect.flip)
      expect((yield* resume("sbx_asleep"))._tag).toBe("MachineProvider.Paused")
      expect((yield* resume("sbx_odd"))._tag).toBe("MachineProvider.Failed")
      expect((yield* resume("sbx_killed"))._tag).toBe("MachineProvider.Gone")
    }),
  )

  it.live("a status that Ren does not know is no answer, and neither are missing metrics", () =>
    Effect.gen(function* () {
      const provider = yield* Machines.defaultBrain.pipe(Effect.flatMap(MachineProvider.managed))
      const bindingOf = (sandboxId: string) => ({ sandboxId, domain: "e2b.test", port: 4800 })
      expect(yield* provider.life.status(bindingOf("sbx_1"))).toBe("running")
      expect(yield* provider.life.status(bindingOf("sbx_asleep"))).toBe("paused")
      expect(yield* provider.life.status(bindingOf("sbx_killed"))).toBe("gone")
      for (const unknown of ["sbx_odd", "sbx_plain"])
        expect((yield* provider.life.status(bindingOf(unknown)).pipe(Effect.flip))._tag).toBe("MachineProvider.Failed")
      const samples = yield* Effect.fromNullishOr(provider.samples)
      for (const silent of ["sbx_1", "sbx_asleep", "sbx_killed"])
        expect((yield* samples(bindingOf(silent)).pipe(Effect.flip))._tag).toBe("MachineProvider.Failed")
    }),
  )
})

describe("E2BSandbox metering", () => {
  it.live("reads E2B's run events page by page, newest first, and stops at the page that reaches since", () =>
    Effect.gen(function* () {
      const provider = yield* Machines.defaultBrain.pipe(Effect.flatMap(MachineProvider.managed))
      const reads = () => seen.filter((request) => request.path === "/events/sandboxes").map((request) => request.query)
      seen.length = 0
      const meter = provider.usage[0]
      if (meter._tag === "Unmetered") return yield* Effect.die(new Error("E2B has no usage"))
      expect(yield* meter.read(Option.none())).toHaveLength(250)
      expect(reads().map((query) => query.get("offset"))).toEqual(["0", "100", "200"])
      expect(reads()[0]?.getAll("types")).toEqual(["sandbox.lifecycle.paused", "sandbox.lifecycle.killed"])

      seen.length = 0
      const metered = yield* meter.read(Option.some(DateTime.makeUnsafe(newest - 150 * 60_000)))
      expect(metered.map((span) => span.id)).toEqual(runs.slice(0, 151).map((run) => run.id))
      expect(reads().map((query) => query.get("offset"))).toEqual(["0", "100"])
    }),
  )
})

describe("E2BSandbox hands", () => {
  it.live("E2B's 502 for a sandbox that is not there is not an executor's answer; the executor's own 401 is", () =>
    Effect.gen(function* () {
      const edge = Bun.serve({
        hostname: "127.0.0.1",
        port: 0,
        fetch: (request) => {
          const status = Number(new URL(request.url).pathname.split("/").at(1))
          if (status) return new Response(null, { status })
          return Response.json({ _tag: "UnauthorizedError", message: "Authentication required" }, { status: 401 })
        },
      })
      yield* Effect.addFinalizer(() => Effect.promise(() => edge.stop(true)))
      const http = yield* HttpClient.HttpClient
      const answers = (path: string) =>
        MachineProvider.executorAnswers(http, new URL(path, edge.url)).pipe(
          Effect.as(true),
          Effect.orElseSucceed(() => false),
        )
      expect(yield* Effect.forEach(["/502/", "/404/", "/200/", "/401/", "/"], answers)).toEqual([
        false,
        false,
        false,
        false,
        true,
      ])
    }).pipe(Effect.scoped, Effect.provide(FetchHttpClient.layer)),
  )
})

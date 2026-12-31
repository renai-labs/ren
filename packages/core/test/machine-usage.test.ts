import { expect } from "bun:test"
import { Machines } from "../src/machines.js"
import { Database } from "@ren/db/database"
import { Testing } from "@ren/db/testing"
import { asc, sql } from "drizzle-orm"
import { Array, ConfigProvider, DateTime, Duration, Effect, Fiber, Latch, Layer, Logger, Option, Schema } from "effect"
import { HttpClient, HttpClientResponse, UrlParams } from "effect/http"
import { DurableRunner } from "../src/durable-runner.js"
import { MachineProvider } from "../src/machine-provider.js"
import { MachineUsage } from "../src/machine-usage.js"
import { E2BSandbox } from "../src/machine-provider/e2b.js"
import { Usage } from "../src/usage.js"
import { testEffect } from "./lib/effect.js"

const day = DateTime.formatIsoDateUtc(DateTime.subtractDuration(DateTime.nowUnsafe(), Duration.days(1)))

const tags = {
  owner: "ren-test-a",
  brain: "brn_01M5VZPQGNDCJ83K6SSKJMWH90",
  generation: "7",
  organization: "org_01",
  space: "spc_01",
}

const execution = (vcpu_count: number, memory_mb: number, execution_time: number) => ({
  started_at: `${day}T06:30:00Z`,
  vcpu_count,
  memory_mb,
  execution_time,
})

const tenMinutes = execution(2, 2048, 600_000)

const run = (id: string, type: "paused" | "killed", timestamp: string, eventData: object) => ({
  id,
  type: `sandbox.lifecycle.${type}`,
  timestamp,
  sandboxId: "ica9vjpuqmbimf0pqcae4",
  eventData,
})

const events = [
  run("e-killed", "killed", `${day}T07:20:00.123456789Z`, {
    sandbox_metadata: tags,
    execution: execution(2, 2048, 1_333_545),
    kill_reason: "request",
  }),
  run("e-other-ren", "paused", `${day}T07:10:00Z`, {
    sandbox_metadata: { ...tags, owner: "ren-v2-dev" },
    execution: tenMinutes,
  }),
  run("e-other", "paused", `${day}T07:09:00Z`, { execution: tenMinutes }),
  run("e-smoke", "killed", `${day}T07:08:00Z`, {
    sandbox_metadata: { owner: tags.owner, smoke: "true" },
    execution: tenMinutes,
    kill_reason: "request",
  }),
  run("e-untagged", "paused", `${day}T07:05:00Z`, {
    sandbox_metadata: { owner: tags.owner, brain: tags.brain, generation: "6" },
    execution: tenMinutes,
  }),
  run("e-paused", "paused", `${day}T07:03:06Z`, {
    sandbox_metadata: tags,
    execution: execution(8, 8192, 1_818_000),
    pause_mode: "full",
  }),
]

const listed = [...events]

const asked = Latch.makeUnsafe(false)
const answer = Latch.makeUnsafe(true)

const e2b = Layer.succeed(
  HttpClient.HttpClient,
  HttpClient.make((request) =>
    Effect.gen(function* () {
      yield* asked.open
      yield* answer.await
      const first =
        new URL(request.url).pathname === "/events/sandboxes" &&
        Option.contains(UrlParams.getFirst(request.urlParams, "offset"), "0")
      return HttpClientResponse.fromWeb(request, Response.json(first ? listed : []))
    }),
  ),
)

const usageOf = (providers: ReadonlyArray<typeof E2BSandbox.provider>) =>
  MachineUsage.layer.pipe(
    Layer.provideMerge(Usage.layer),
    Layer.provide(Machines.layer(providers)),
    Layer.provide(e2b),
    Layer.provide(
      ConfigProvider.layer(
        ConfigProvider.fromUnknown({
          E2B_API_KEY: "e2b_test",
          E2B_OWNER: "ren-test-a",
          E2B_VCPU_SECOND_MICRO_USD: "14",
          E2B_GIB_SECOND_MICRO_USD: "4.5",
        }),
      ),
    ),
    Layer.provideMerge(DurableRunner.layerMemory),
  )

const it = testEffect(usageOf([E2BSandbox.provider]).pipe(Layer.provideMerge(Testing.layer)))

const stored = Effect.flatMap(Database.Service, (database) =>
  database.db
    .select()
    .from(Database.Schema.usage_event)
    .orderBy(asc(Database.Schema.usage_event.time))
    .pipe(Effect.orDie),
)

it.live("records each run of this Ren's brains that E2B measured, one time, at the rates in its config", () =>
  Effect.gen(function* () {
    const usage = yield* MachineUsage.Service
    yield* usage.sweep
    yield* usage.sweep
    const shared = {
      source: "e2b",
      type: "machine.compute",
      workload: `brain:${tags.brain}:7`,
      organization: "org_01",
      brain: tags.brain,
      space: "spc_01",
      payer: "ren",
      provider: "e2b",
    }
    expect(yield* stored).toMatchObject([
      {
        ...shared,
        id: "e-paused",
        time: new Date(`${day}T07:03:06Z`),
        cost_micro_usd: 269_064,
        data: {
          machine_id: "mch_01M5VZPQGNDCJ83K6SSKJMWH90",
          instance_id: "ica9vjpuqmbimf0pqcae4",
          part: "machine",
          duration_ms: 1_818_000,
          vcpu_ms: 14_544_000,
          memory_mib_ms: 14_893_056_000,
        },
      },
      {
        ...shared,
        id: "e-killed",
        time: new Date(`${day}T07:20:00.123Z`),
        cost_micro_usd: 49_341,
        data: {
          machine_id: "mch_01M5VZPQGNDCJ83K6SSKJMWH90",
          instance_id: "ica9vjpuqmbimf0pqcae4",
          part: "machine",
          duration_ms: 1_333_545,
          vcpu_ms: 2_667_090,
          memory_mib_ms: 2_731_100_160,
        },
      },
    ])
  }),
)

it.live(
  "the next sweep reads again from 10 minutes before the newest stored run, so a run that E2B lists late is recorded",
  () =>
    Effect.gen(function* () {
      const usage = yield* MachineUsage.Service
      yield* usage.sweep
      listed.push(
        run("e-late", "paused", `${day}T07:12:00Z`, { sandbox_metadata: tags, execution: tenMinutes }),
        run("e-too-late", "paused", `${day}T07:05:00Z`, { sandbox_metadata: tags, execution: tenMinutes }),
      )
      yield* usage.sweep
      expect((yield* stored).map((row) => row.id)).toEqual(["e-paused", "e-late", "e-killed"])
    }).pipe(Effect.ensuring(Effect.sync(() => listed.splice(events.length)))),
)

it.live("a run that ended before the kept usage days is not recorded, also when no run is stored", () =>
  Effect.gen(function* () {
    const usage = yield* MachineUsage.Service
    listed.splice(
      0,
      listed.length,
      run(
        "e-archived",
        "paused",
        DateTime.formatIso(DateTime.subtractDuration(Usage.keptFrom(DateTime.nowUnsafe()), Duration.hours(1))),
        { sandbox_metadata: tags, execution: tenMinutes },
      ),
    )
    yield* usage.sweep
    expect(yield* stored).toEqual([])
  }).pipe(Effect.ensuring(Effect.sync(() => listed.splice(0, listed.length, ...events)))),
)

it.live("a sweep that stops between two writes leaves no older run behind, also after a restart", () =>
  Effect.gen(function* () {
    const usage = yield* MachineUsage.Service
    const database = yield* Database.Service
    const last = DateTime.makeUnsafe(`${day}T12:00:00Z`)
    const runs = Array.makeBy(501, (minute) =>
      run(`e-${minute}`, "paused", DateTime.formatIso(DateTime.subtractDuration(last, Duration.minutes(minute))), {
        sandbox_metadata: tags,
        execution: tenMinutes,
      }),
    )
    listed.splice(0, listed.length, ...runs)
    const refused = (id: string) =>
      sql.raw(`alter table usage_event add constraint refuses check (id <> '${id}') not valid`)
    const allow = sql`alter table usage_event drop constraint refuses`
    for (const id of ["e-0", "e-500"]) {
      yield* database.db.execute(refused(id))
      yield* usage.sweep
      yield* database.db.execute(allow)
    }
    yield* usage.sweep.pipe(Effect.provide(Layer.fresh(usageOf([E2BSandbox.provider]))), Effect.scoped)
    expect(yield* stored).toHaveLength(501)
  }).pipe(Effect.ensuring(Effect.sync(() => listed.splice(0, listed.length, ...events)))),
)

it.live("a deployment that left E2B still records the last runs of its machines", () =>
  Effect.gen(function* () {
    yield* Effect.flatMap(MachineUsage.Service, (usage) => usage.sweep).pipe(
      Effect.provide(Layer.fresh(usageOf([]))),
      Effect.scoped,
    )
    expect((yield* stored).map((row) => [row.id, row.provider])).toEqual([
      ["e-paused", "e2b"],
      ["e-killed", "e2b"],
    ])
  }),
)

it.live("records a remote hand's runs as the hand's workload, with no brain", () =>
  Effect.gen(function* () {
    const usage = yield* MachineUsage.Service
    listed.push(
      run("e-hand", "paused", `${day}T07:15:00Z`, {
        sandbox_metadata: { ...tags, brain: "env_01M5VZPQGNDCJ83K6SSKJMWH91", generation: "2", kind: "hand" },
        execution: tenMinutes,
      }),
    )
    yield* usage.sweep
    const hand = (yield* stored).find((row) => row.id === "e-hand")
    expect(hand).toMatchObject({
      workload: "hand:env_01M5VZPQGNDCJ83K6SSKJMWH91:2",
      brain: null,
      space: "spc_01",
      data: { machine_id: "mch_01M5VZPQGNDCJ83K6SSKJMWH91" },
    })
  }).pipe(Effect.ensuring(Effect.sync(() => listed.splice(events.length)))),
)

it.live("a sweep that starts while another reads E2B does nothing", () =>
  Effect.gen(function* () {
    const usage = yield* MachineUsage.Service
    yield* answer.close
    yield* asked.close
    const reading = yield* Effect.forkChild(usage.sweep)
    yield* asked.await
    yield* asked.close
    yield* usage.sweep
    yield* answer.open
    yield* Fiber.join(reading)
    expect(yield* stored).toHaveLength(2)
  }),
)

it.live("a part without a cost is named in the log at the start, with its reason", () =>
  Effect.gen(function* () {
    const messages: Array<string> = []
    const free = MachineProvider.make({
      id: MachineProvider.ID.make("free"),
      title: "Free",
      description: "Machines that cost nothing.",
      config: Schema.Struct({}),
      binding: Schema.Struct({}),
      life: { _tag: "Connected" },
      egress: [],
      canMount: false,
      usage: [{ _tag: "Unmetered", part: "Free", reason: "Nobody pays for it" }],
    })
    yield* Layer.build(
      Layer.fresh(MachineUsage.layer).pipe(
        Layer.provide([Usage.layer, Machines.layer([Effect.succeed(free)]), e2b]),
        Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ DEVICE_RELAY: "server" }))),
      ),
    ).pipe(Effect.provide(Logger.layer([Logger.make((options) => void messages.push(String(options.message)))])))
    expect(messages).toEqual([
      "Ren records no machine cost for Free: Nobody pays for it",
      "Ren records no machine cost for the relay of computers: It runs in Ren’s server",
    ])
  }),
)

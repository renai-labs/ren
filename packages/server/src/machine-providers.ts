export * as MachineProviders from "./machine-providers.js"

import { Config, Effect, Option, Schema } from "effect"

const IDs = Schema.NonEmptyArray(Schema.Literals(["local", "docker", "e2b", "self-host-docker", "cloudflare"])).check(
  Schema.isUnique(),
  Schema.makeFilter(
    (ids) =>
      !ids.includes("cloudflare") ||
      !ids.some((id) => id === "local" || id === "e2b" || id === "self-host-docker") ||
      "cloudflare cannot run beside another provider for brains",
  ),
  Schema.makeFilter((ids) => ids.some((id) => id !== "docker") || "docker runs only hands; add a provider for brains"),
)

type ID = (typeof IDs.Type)[number]

const ofOld = {
  local: ["local", "docker"],
  e2b: ["e2b"],
  "self-host": ["self-host-docker", "docker"],
  cell: ["cloudflare", "docker"],
} as const satisfies Readonly<Record<string, ReadonlyArray<ID>>>

const old = Config.option(Config.Literals(["local", "e2b", "self-host", "cell"], "SANDBOX_PROVIDER"))

export const selected: Effect.Effect<ReadonlyArray<ID>, Config.ConfigError> = Effect.gen(function* () {
  const listed = yield* Config.option(Config.String("MACHINE_PROVIDERS"))
  if (Option.isNone(listed)) return ofOld[Option.getOrElse(yield* old, () => "local" as const)]
  return yield* Schema.decodeUnknownEffect(IDs)(listed.value.split(",").map((id) => id.trim())).pipe(
    Effect.mapError((error) => new Config.ConfigError(error)),
  )
})

export const warnOfOld = Effect.gen(function* () {
  if (Option.isSome(yield* Config.option(Config.String("MACHINE_PROVIDERS")))) return
  const found = yield* old
  if (Option.isSome(found))
    yield* Effect.logWarning(
      `Set MACHINE_PROVIDERS=${ofOld[found.value].join(",")}: SANDBOX_PROVIDER is its old name. Keep SANDBOX_PROVIDER and ENVIRONMENT_KEYS too while you may go back to an older Ren, which reads only those.`,
    )
})

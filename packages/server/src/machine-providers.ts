export * as MachineProviders from "./machine-providers.js"

import { Config, Effect, Option, Schema } from "effect"

const handsOnly: ReadonlySet<string> = new Set(["docker", "boat"])

const IDs = Schema.NonEmptyArray(
  Schema.Literals(["local", "docker", "e2b", "boat", "self-host-docker", "cloudflare"]),
).check(
  Schema.isUnique(),
  Schema.makeFilter(
    (ids) => ids.some((id) => !handsOnly.has(id)) || "docker and boat run only hands; add a provider for brains",
  ),
)

type ID = (typeof IDs.Type)[number]

// oxlint-disable-next-line ren/no-comments -- What the old setting, which named the one place for brains, means as a list.
const ofOld = {
  local: ["local", "docker"],
  e2b: ["e2b"],
  "self-host": ["self-host-docker", "docker"],
  cell: ["cloudflare", "docker"],
} as const satisfies Readonly<Record<string, ReadonlyArray<ID>>>

const old = Config.option(Config.Literals(["local", "e2b", "self-host", "cell"], "SANDBOX_PROVIDER"))

// oxlint-disable-next-line ren/no-comments -- The machine providers of this deployment, in order: the first one that can run a brain is the default for new brains. An unknown id stops the start.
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

// oxlint-disable-next-line ren/no-comments -- Which of the providers run brains on machines that Ren makes.
export const makesBrains = (providers: ReadonlyArray<ID>) =>
  providers.some((id) => id === "local" || id === "e2b" || id === "self-host-docker")

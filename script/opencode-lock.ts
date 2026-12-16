import { Schema } from "effect"

const root = new URL("..", import.meta.url).pathname
const lock = Schema.decodeUnknownSync(
  Schema.Struct({ packages: Schema.Record(Schema.String, Schema.Array(Schema.Unknown)) }),
)(Bun.JSONC.parse(await Bun.file(`${root}/bun.lock`).text()))
const manifest = Schema.decodeUnknownSync(
  Schema.Struct({ patchedDependencies: Schema.optional(Schema.Record(Schema.String, Schema.String)) }),
)(await Bun.file(`${root}/package.json`).json())
const specs = new Set(
  Object.values(lock.packages).flatMap((entry) => entry.slice(0, 1).filter((spec) => typeof spec === "string")),
)
const versions = new Map<string, Set<string>>()
for (const spec of specs) {
  const at = spec.lastIndexOf("@")
  const name = spec.slice(0, at)
  if (name === "effect" || name.startsWith("@effect/") || name.startsWith("@opencode/"))
    versions.set(name, (versions.get(name) ?? new Set()).add(spec.slice(at + 1)))
}
const doubled = [...versions].filter((entry) => entry[1].size > 1)
const orphaned = Object.keys(manifest.patchedDependencies ?? {}).filter((spec) => !specs.has(spec))
for (const entry of doubled)
  console.error(`Shared package ${entry[0]} has multiple versions: ${[...entry[1]].join(", ")}`)
for (const spec of orphaned)
  console.error(
    `Patch for ${spec} applies to nothing: no installed package has that version. Move the patch to the installed version.`,
  )
if (doubled.length > 0 || orphaned.length > 0) process.exit(1)

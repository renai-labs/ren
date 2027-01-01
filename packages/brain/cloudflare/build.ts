export * as WorkerBuild from "./build.js"

import { mkdir, rm } from "node:fs/promises"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { Record, Schema, Struct } from "effect"

const Config = Schema.StructWithRest(
  Schema.Struct({
    containers: Schema.Array(
      Schema.StructWithRest(
        Schema.Struct({ images: Schema.Record(Schema.String, Schema.Struct({ dockerfile: Schema.String })) }),
        [Schema.Record(Schema.String, Schema.Unknown)],
      ),
    ),
  }),
  [Schema.Record(Schema.String, Schema.Unknown)],
)

export const root = join(import.meta.dir, "..")

export const wrangler = ["node", fileURLToPath(import.meta.resolve("wrangler"))] as const

// oxlint-disable-next-line ren/no-comments -- One character outside Latin-1 makes V8 keep the whole source with two bytes for each character, twice its size. After minifying, such characters are left only in regular expressions, where an escape means the same.
const escaped = (source: string) =>
  source.replaceAll(/[\u0080-￿]/gu, (character) =>
    character
      .split("")
      .map((unit) => `\\u${unit.charCodeAt(0).toString(16).padStart(4, "0")}`)
      .join(""),
  )

// oxlint-disable-next-line ren/no-comments -- The brain on Cloudflare has 128 MB for its code, its data and all its chats' work, so the deployed worker is smaller than what `wrangler dev` builds.
export const build = async (out: string) => {
  await rm(out, { recursive: true, force: true })
  await mkdir(out, { recursive: true })
  await Bun.$`${wrangler} deploy --dry-run --containers-rollout none --minify --outdir ${out}`
    .cwd(root)
    .env({ ...process.env, WRANGLER_SEND_METRICS: "false" })
    .quiet()
  const main = join(out, "worker.js")
  const source = escaped(await Bun.file(main).text())
  await Bun.write(main, source)
  const config = Schema.decodeUnknownSync(Config)(Bun.JSONC.parse(await Bun.file(join(root, "wrangler.jsonc")).text()))
  await Bun.write(
    join(out, "wrangler.json"),
    JSON.stringify({
      ...Struct.omit(config, ["alias"]),
      main: "worker.js",
      no_bundle: true,
      containers: config.containers.map((container) =>
        Struct.assign(container, {
          images: Record.map(container.images, (image) => ({ dockerfile: join(root, image.dockerfile) })),
        }),
      ),
    }),
  )
  return { main, config: join(out, "wrangler.json"), bytes: Buffer.byteLength(source) }
}

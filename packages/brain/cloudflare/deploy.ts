import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { parseArgs } from "node:util"
import { WorkerDeploy } from "./worker-deploy.js"
import { WorkerBuild } from "./build.js"

const input = parseArgs({
  options: { settings: { type: "string" }, immediate: { type: "boolean", default: false } },
})
if (!input.values.settings)
  throw new Error("Usage: bun cloudflare/deploy.ts --settings <file with the worker's variables as JSON> [--immediate]")

const out = await mkdtemp(join(tmpdir(), "ren-brain-worker-"))
const built = await WorkerBuild.build(out)
process.stdout.write(`The worker has ${(built.bytes / 1_000_000).toFixed(1)} MB\n`)
const ended = await WorkerDeploy.deploy({
  command: [
    ...WorkerBuild.wrangler,
    ...WorkerDeploy.args({
      config: built.config,
      settings: input.values.settings,
      isImmediate: input.values.immediate,
    }),
  ],
  wait: Bun.sleep,
})
await rm(out, { recursive: true, force: true })
process.exitCode = ended

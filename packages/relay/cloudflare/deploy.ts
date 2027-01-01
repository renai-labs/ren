import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { RelayDeploy } from "./relay-deploy.js"

const url = RelayDeploy.urlIn(process.env, "DEVICE_RELAY_URL")
const variables = await RelayDeploy.variables(RelayDeploy.urlIn(process.env, "REN_URL"))
const out = await mkdtemp(join(tmpdir(), "ren-relay-worker-"))
const built = await RelayDeploy.build(out, variables)
const outcome = await RelayDeploy.publish(built)
await rm(out, { recursive: true, force: true })
process.stdout.write(
  outcome === "deployed"
    ? `Deployed version ${built.version} of the relay\n`
    : `The relay already runs version ${built.version}, so no computer loses its connection\n`,
)
if (!(await RelayDeploy.refusesStrangers(url)))
  throw new Error("No relay answers at DEVICE_RELAY_URL. Is it the address of this worker?")

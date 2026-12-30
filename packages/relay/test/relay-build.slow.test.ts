import { afterAll, expect, setDefaultTimeout, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { RelayDeploy } from "../cloudflare/relay-deploy.js"
import { TestRen } from "./lib/ren.js"

setDefaultTimeout(120_000)

const out = await mkdtemp(join(tmpdir(), "ren-relay-build-"))
afterAll(() => rm(out, { recursive: true }))

const variables = { HAND_PUBLIC_KEYS: TestRen.publicKeys, REN_URL: "https://ren.example" }

test("the version changes with the settings, and not with the place of the build", async () => {
  const first = await RelayDeploy.build(join(out, "first"), variables)
  const again = await RelayDeploy.build(join(out, "again"), variables)
  const other = await RelayDeploy.build(join(out, "other"), { ...variables, REN_URL: "https://other.example" })
  expect(again.version).toBe(first.version)
  expect(other.version).not.toBe(first.version)
})

test("the built worker starts, and refuses a stranger", async () => {
  const built = await RelayDeploy.build(join(out, "started"), variables)
  const child = Bun.spawn(
    [...RelayDeploy.wrangler, "dev", "--config", built.config, "--port", "0", "--ip", "127.0.0.1"],
    { cwd: join(out, "started"), env: { ...process.env, WRANGLER_SEND_METRICS: "false" }, stdin: "ignore" },
  )
  const urlIn = async () => {
    const decoder = new TextDecoder()
    const seen = { text: "" }
    for await (const chunk of child.stdout) {
      seen.text += decoder.decode(chunk, { stream: true })
      const url = /Ready on (http:\S+)/u.exec(seen.text)?.at(1)
      if (url) return url
    }
    throw new Error(`Wrangler did not start\n${seen.text}`)
  }
  const isRelay = await RelayDeploy.refusesStrangers(await urlIn(), () => Promise.reject(new Error("No relay answers")))
  child.kill()
  await child.exited
  expect(isRelay).toBe(true)
})

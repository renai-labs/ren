import { Signature } from "@ren/schema/signature"
import { afterAll, expect, test } from "bun:test"
import { Effect, Schema } from "effect"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { RelayDeploy } from "../cloudflare/relay-deploy.js"

const out = await mkdtemp(join(tmpdir(), "ren-relay-deploy-"))
afterAll(() => rm(out, { recursive: true }))

const pair = await Effect.runPromise(Signature.generate("hands"))

const address = { DEVICE_RELAY_URL: "https://relay.example/", REN_URL: "https://ren.example" }

test("signing keys in the place of the public keys are refused, and not shown", () => {
  const signing = Schema.encodeSync(Signature.PrivateKeys)([pair.privateKey])
  const attempt = () => RelayDeploy.settings({ ...address, HAND_PUBLIC_KEYS: signing })
  expect(attempt).toThrow("HAND_PUBLIC_KEYS is not")
  expect(attempt).not.toThrow(new RegExp(signing.slice(20, 40), "u"))
})

test("the public keys of the signing keys come from the script that makes them", async () => {
  const signing = Schema.encodeSync(Signature.PrivateKeys)([pair.privateKey])
  const script = join(import.meta.dir, "../../schema/script/public-keys.ts")
  const made = await Bun.$`bun ${script} < ${new Response(signing)}`.text()
  expect(RelayDeploy.settings({ ...address, HAND_PUBLIC_KEYS: made })).toEqual({
    url: "https://relay.example",
    variables: {
      HAND_PUBLIC_KEYS: Schema.encodeSync(Signature.PublicKeys)([pair.publicKey]),
      REN_URL: "https://ren.example",
    },
  })
})

const publishWhen = async (live: { readonly status: string; readonly view: string }) => {
  const asked = join(out, `${crypto.randomUUID()}.txt`)
  const script = `echo "$1 $2" >> ${asked}
case "$1" in
  deployments) echo '${live.status}';;
  versions) echo '${live.view}';;
esac`
  const outcome = await RelayDeploy.publish({ config: join(out, "wrangler.json"), version: "abc" }, [
    "sh",
    "-c",
    script,
    "wrangler",
  ])
  return { outcome, asked: (await Bun.file(asked).text()).trim().split("\n") }
}

test("only a worker that differs from the live one is deployed", async () => {
  const status = JSON.stringify({ versions: [{ version_id: "v1", percentage: 100 }] })
  const view = (tag: string) => JSON.stringify({ id: "v1", annotations: { "workers/tag": tag } })
  const reads = ["deployments status", "versions view"]
  expect(await publishWhen({ status, view: view("abc") })).toEqual({ outcome: "unchanged", asked: reads })
  expect(await publishWhen({ status, view: view("old") })).toEqual({
    outcome: "deployed",
    asked: [...reads, "deploy --config"],
  })
  expect(await publishWhen({ status: "This Worker does not exist", view: "" })).toEqual({
    outcome: "deployed",
    asked: ["deployments status", "deploy --config"],
  })
})

test("a deploy ends well only when a relay refuses a stranger at the address", async () => {
  const answers = [new Response(null, { status: 404 }), Response.json({ _tag: "UnauthorizedError" }, { status: 401 })]
  const relay = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: () => answers.shift() ?? new Response(null, { status: 401 }),
  })
  const waits: Array<number> = []
  const wait = (ms: number) => Promise.resolve(waits.push(ms))
  expect(await RelayDeploy.refusesStrangers(relay.url.origin, wait)).toBe(true)
  expect(waits).toHaveLength(1)
  expect(await RelayDeploy.refusesStrangers(relay.url.origin, wait)).toBe(false)
  await relay.stop(true)
})

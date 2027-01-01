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

const renThatSays = (body: unknown, status = 200) =>
  Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    routes: { "/device/public-keys": Response.json(body, { status }) },
    fetch: () => new Response(null, { status: 404 }),
  })

test("the relay gets the keys that Ren signs with, and nothing that is no public key", async () => {
  const keys = Schema.encodeSync(Signature.PublicKeys)([pair.publicKey])
  const ren = renThatSays(JSON.parse(keys))
  expect(await RelayDeploy.variables(ren.url.origin)).toEqual({ HAND_PUBLIC_KEYS: keys, REN_URL: ren.url.origin })
  const wrong = renThatSays(JSON.parse(Schema.encodeSync(Signature.PrivateKeys)([pair.privateKey])))
  expect(await RelayDeploy.variables(wrong.url.origin).catch(String)).toBe(
    "Error: Ren did not give its public keys: status 200",
  )
  const older = renThatSays("", 404)
  expect(await RelayDeploy.variables(older.url.origin).catch(String)).toContain("status 404")
  await Promise.all([ren, wrong, older].map((each) => each.stop(true)))
})

const publishWhen = async (live: { readonly status: string; readonly view?: string }) => {
  const asked = join(out, `${crypto.randomUUID()}.txt`)
  const script = `echo "$1 $2" >> ${asked}
case "$1" in
  deployments) ${live.status};;
  versions) ${live.view ?? "exit 1"};;
esac`
  const command = ["sh", "-c", script, "wrangler"]
  const outcome = await RelayDeploy.publish({ config: join(out, "wrangler.json"), version: "abc" }, command).catch(
    () => "failed",
  )
  return { outcome, asked: (await Bun.file(asked).text()).trim().split("\n") }
}

test("only a worker that differs from the live one is deployed, and none when Cloudflare does not say what is live", async () => {
  const status = `echo '${JSON.stringify({ versions: [{ version_id: "v1", percentage: 100 }] })}'`
  const view = (annotations: object) => `echo '${JSON.stringify({ id: "v1", annotations })}'`
  const reads = ["deployments status", "versions view"]
  const deployed = { outcome: "deployed", asked: [...reads, "deploy --config"] }
  expect(await publishWhen({ status, view: view({ "workers/tag": "abc" }) })).toEqual({
    outcome: "unchanged",
    asked: reads,
  })
  expect(await publishWhen({ status, view: view({ "workers/tag": "old" }) })).toEqual(deployed)
  expect(await publishWhen({ status, view: view({}) })).toEqual(deployed)
  expect(
    await publishWhen({ status: "echo 'This Worker does not exist on your account. [code: 10007]' >&2; exit 1" }),
  ).toEqual({ outcome: "deployed", asked: ["deployments status", "deploy --config"] })
  expect(await publishWhen({ status: "echo 'Authentication error [code: 10000]' >&2; exit 1" })).toEqual({
    outcome: "failed",
    asked: ["deployments status"],
  })
  expect(await publishWhen({ status })).toEqual({ outcome: "failed", asked: reads })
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

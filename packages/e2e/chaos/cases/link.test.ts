import { afterAll, expect, test } from "bun:test"
import { EgressHarness } from "@ren/server/testing"
import { FaultProxy } from "../lib/faults/proxy.js"
import { Link } from "../lib/faults/link.js"

const payload = (bytes: number) => "abcdefghijklmnopq".repeat(Math.ceil(bytes / 17)).slice(0, bytes)

const upstream = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch: (request) => new Response(payload(Number(new URL(request.url).searchParams.get("bytes") ?? 1))),
})

const link = await Link.make(upstream.url.origin)

const proxy = await FaultProxy.make(link.url)

afterAll(async () => {
  await proxy.stop()
  await link.stop()
  await upstream.stop(true)
})

const timed = async (bytes: number) => {
  const started = performance.now()
  const response = await fetch(`${link.url}/?bytes=${bytes}`, { headers: { connection: "close" } })
  const received = (await response.text()).length
  return { ms: performance.now() - started, received }
}

test("a link whose other end is gone counts the calls that did not reach it", async () => {
  const unreached = link.watch("unreached")
  link.target(`http://127.0.0.1:${EgressHarness.freePort()}`)
  await expect(timed(1)).rejects.toThrow()
  await unreached(1_000)
  link.target(upstream.url.origin)
})

test("latency holds back both directions, and a healed link is fast again", async () => {
  const delayed = link.watch("delayed")
  link.shape({ latencyMs: 150 })
  const slow = await timed(1)
  await delayed(1_000)
  link.shape({})
  const fast = await timed(1)
  expect(slow.received).toBe(1)
  expect(slow.ms).toBeGreaterThanOrEqual(300)
  expect(fast.ms).toBeLessThan(150)
})

test("jitter changes the delay of each chunk, never its order, and a seed repeats it", () => {
  const delays = (seed: number) => {
    const next = Link.delays({ latencyMs: 20, jitterMs: 200 }, seed)
    return Array.from({ length: 20 }, next)
  }
  expect(delays(7)).toEqual(delays(7))
  expect(delays(7)).not.toEqual(delays(8))
  expect(Math.min(...delays(7))).toBeGreaterThanOrEqual(20)
  expect(Math.max(...delays(7))).toBeLessThanOrEqual(220)
})

test("a jittery link delivers the bytes of a large reply in order", async () => {
  link.shape({ jitterMs: 30 })
  const response = await fetch(`${link.url}/?bytes=300000`, { headers: { connection: "close" } })
  expect(await response.text()).toBe(payload(300_000))
  link.shape({})
})

test("a bandwidth limit spreads a reply over time", async () => {
  link.shape({ bytesPerSecond: 100_000 })
  const limited = await timed(50_000)
  link.shape({})
  expect(limited.received).toBe(50_000)
  expect(limited.ms).toBeGreaterThanOrEqual(400)
})

test("a silent link keeps its connections open and carries nothing until it heals", async () => {
  const held = link.watch("held")
  link.shape({ silent: true })
  const answered = { yet: false }
  const call = timed(1).finally(() => {
    answered.yet = true
  })
  await held()
  expect(answered.yet).toBe(false)
  link.shape({})
  expect((await call).received).toBe(1)
})

test("a slow link behind the fault proxy slows a call that a rule also cuts", async () => {
  link.shape({ latencyMs: 100 })
  const rule = proxy.inject({ operation: "GET /" }, { type: "cut-after-bytes", bytes: 10 })
  const started = performance.now()
  const reply = await fetch(`${proxy.url}/?bytes=5000`)
    .then((response) => response.text())
    .catch(() => "cut")
  link.shape({})
  expect(reply).toBe("cut")
  expect(rule.expectApplied().boundary).toBe("response-byte-10")
  expect(performance.now() - started).toBeGreaterThanOrEqual(200)
})

test("a cut breaks the open connections, a refusing link takes none, and a new target takes the next one", async () => {
  const other = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response("other") })
  const held = link.watch("held")
  const refused = link.watch("refused")
  link.shape({ silent: true })
  const broken = timed(1).then(
    () => "answered",
    () => "broken",
  )
  await held()
  link.refuse(true)
  link.cut()
  expect(await broken).toBe("broken")
  await fetch(link.url).catch(() => undefined)
  await refused()
  link.refuse(false)
  link.shape({})
  link.target(other.url.origin)
  expect(await (await fetch(link.url)).text()).toBe("other")
  link.target(upstream.url.origin)
  await other.stop(true)
})

import { createInterface } from "node:readline"
import { fileURLToPath } from "node:url"
import { unstable_startWorker } from "wrangler"

const write = (message: object) => process.stdout.write(`${JSON.stringify(message)}\n`)

const worker = await unstable_startWorker({
  config: fileURLToPath(new URL("../../wrangler.jsonc", import.meta.url)),
  entrypoint: fileURLToPath(new URL("./worker.ts", import.meta.url)),
  bindings: {
    HAND_PUBLIC_KEYS: { type: "plain_text", value: process.env.HAND_PUBLIC_KEYS ?? "" },
    REN_URL: { type: "plain_text", value: process.env.REN_URL ?? "" },
  },
  dev: {
    remote: false,
    persist: false,
    watch: false,
    inspector: false,
    logLevel: "error",
    server: { hostname: "127.0.0.1", port: 0 },
    structuredLogsHandler: (entry: { readonly message: string }) => write({ log: entry.message }),
  },
})
await worker.fetch("http://relay/")
const miniflare = worker.raw.runtimes.at(0)?.mf
if (!miniflare) throw new Error("Wrangler started no local runtime")
// oxlint-disable-next-line ren/no-comments -- The proxy that Wrangler puts before the worker does not tell it that a client closed its request. The runtime's own address does.
write({ url: (await miniflare.ready).origin })

for await (const line of createInterface({ input: process.stdin }))
  await miniflare.unsafeEvictDurableObject("ren-relay", "RelayObject", { name: line, webSockets: "hibernate" }).then(
    () => write({ hibernated: line }),
    (error: unknown) => write({ hibernated: line, error: String(error) }),
  )
await worker.dispose()

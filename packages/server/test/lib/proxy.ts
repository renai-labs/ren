export * as Proxy from "./proxy.js"

import { Effect } from "effect"

export interface Request {
  readonly method: string
  readonly path: string
}

export interface Rule {
  readonly match: (request: Request) => boolean
  readonly fault?: "fail" | "lose"
  readonly before?: () => Promise<unknown>
  readonly after?: (response: Response) => unknown
}

export const make = (target: string, options: { readonly hostname?: string; readonly port?: number } = {}) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const requests: Array<Request> = []
      const rules: Array<Rule> = []
      const blocks: Array<(request: Request) => boolean> = []
      const observers: Array<(request: Request, status: number) => void> = []
      const forward = async (incoming: globalThis.Request, url: URL, request: Request) => {
        const index = rules.findIndex((rule) => rule.match(request))
        const rule = index === -1 ? undefined : rules.splice(index, 1)[0]
        await rule?.before?.()
        if (rule?.fault === "fail") return new Response("The proxy failed the request", { status: 503 })
        const fetched = await fetch(`${target}${url.pathname}${url.search}`, {
          method: incoming.method,
          headers: incoming.headers,
          ...(incoming.method !== "GET" && { body: await incoming.arrayBuffer() }),
        })
        // oxlint-disable-next-line ren/no-comments -- fetch decompressed a gzip reply, so the proxy passes it on plain.
        const headers = new Headers(fetched.headers)
        headers.delete("content-encoding")
        headers.delete("content-length")
        const response = new Response(fetched.body, { status: fetched.status, statusText: fetched.statusText, headers })
        await rule?.after?.(response.clone())
        for (const observe of observers) observe(request, response.status)
        if (rule?.fault !== "lose") return response
        await response.arrayBuffer()
        return new Response("The proxy lost the reply", { status: 502 })
      }
      const serve = (port: number) =>
        Bun.serve({
          hostname: options.hostname ?? "127.0.0.1",
          port,
          fetch: (incoming) => {
            const url = new URL(incoming.url)
            const request = { method: incoming.method, path: url.pathname }
            requests.push(request)
            return blocks.some((blocked) => blocked(request))
              ? new Response("The proxy blocks this request", { status: 503 })
              : forward(incoming, url, request)
          },
        })
      const state = { server: serve(options.port ?? 0) }
      const port = state.server.port ?? 0
      return {
        url: state.server.url.origin,
        requests,
        once: (rule: Rule) => void rules.push(rule),
        block: (match: (request: Request) => boolean) => void blocks.push(match),
        unblock: () => void blocks.splice(0),
        observe: (observe: (request: Request, status: number) => void) => void observers.push(observe),
        clear: () => void requests.splice(0),
        down: () => state.server.stop(true),
        up: () => {
          state.server = serve(port)
        },
        stop: () => state.server.stop(true),
      }
    }),
    (proxy) => Effect.promise(proxy.stop),
  )

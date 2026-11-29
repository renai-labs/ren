import type { StageMessage } from "../../protocol.js"

export interface MockRequest {
  readonly method: string
  readonly path: string
  readonly query: URLSearchParams
  readonly params: Readonly<Record<string, string>>
  readonly body: unknown
}

export type Reply = Response | Promise<Response> | typeof pending
export type Handler = ((request: MockRequest) => unknown) | unknown

/**
 * Request overrides for one state. Keys are "METHOD /path": exact ("GET /tasks"), with params
 * ("GET /tasks/:id", "GET /spaces/:spaceId/*") or with a query ("GET /tasks?status=done", which must match
 * every listed parameter). A value is a handler, a `Response`, `pending`, or plain data (sent as 200 JSON).
 * The first matching key wins, so put the specific ones first.
 */
export type Handlers = Readonly<Record<string, Handler>>

/** A request that never answers: loading states hold still until the state changes. */
export const pending = Symbol("pending")

const errorStatus = {
  InvalidRequestError: 400,
  UnauthorizedError: 401,
  ForbiddenError: 403,
  NotFoundError: 404,
  ConflictError: 409,
  TooLargeError: 413,
  UnavailableError: 503,
} as const

export const json = (data: unknown, status = 200) =>
  new Response(status === 204 ? null : JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json" },
  })

/** An API error in the server's own shape: `fail("ForbiddenError", "Only admins can change this.")`. */
export const fail = (tag: keyof typeof errorStatus | 500 = 500, message = "Something went wrong on the server.") =>
  tag === 500 ? json({ _tag: "InternalError", message }, 500) : json({ _tag: tag, message }, errorStatus[tag])

/** The network is down: the request rejects, as `fetch` does offline. */
export const offline = () => Promise.reject(new TypeError("Failed to fetch"))

/** Answers after a delay. Use it for a submit that should show its busy state for a moment. */
export const after = (ms: number, reply: unknown) =>
  new Promise<Response>((resolve) => setTimeout(() => resolve(reply instanceof Response ? reply : json(reply)), ms))

/** A `text/event-stream` response that sends the frames and then stays open (or ends, with `end`). */
export function sse(frames: ReadonlyArray<unknown>, options: { readonly end?: boolean; readonly gap?: number } = {}) {
  const encoder = new TextEncoder()
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      for (const frame of frames) {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(frame)}\n\n`))
        if (options.gap) await new Promise((resolve) => setTimeout(resolve, options.gap))
      }
      if (options.end) controller.close()
    },
  })
  return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } })
}

type Recorded = Readonly<Record<string, { readonly status: number; readonly body: unknown }>>

const folder = "/__dev__/src/fixtures/recorded/"
const loaded = new Map<string, Promise<Recorded>>()
const real = globalThis.fetch.bind(globalThis)

/** Recorded fixtures are plain files the dev server serves, one per first path segment, so a new recording is picked up on reload. */
function group(path: string) {
  const name = path.split("/")[1] ?? ""
  const existing = loaded.get(name)
  if (existing) return existing
  const result = real(`${folder}${name}.json`, { cache: "no-store" })
    .then((response) =>
      response.ok && (response.headers.get("content-type") ?? "").includes("json") ? response.json() : {},
    )
    .then(
      (value) => value as Recorded,
      () => ({}) as Recorded,
    )
  loaded.set(name, result)
  return result
}

const sorted = (query: URLSearchParams) => {
  const entries = [...query.entries()].toSorted((left, right) => left[0].localeCompare(right[0]))
  return entries.length === 0 ? "" : `?${new URLSearchParams(entries).toString()}`
}

const shape = (path: string) => path.replaceAll(/[a-z]{2,5}_[0-9A-Za-z]{20,}/gu, "*")

/** The recorded response for a request key, e.g. `await recorded("GET /tasks?pageSize=50")`. Throws when there is none. */
export async function recorded<Body = unknown>(key: string): Promise<Body> {
  const [method = "GET", target = "/"] = key.split(" ")
  const url = new URL(target, "http://mock.ren")
  const found = await lookup(method, url.pathname, url.searchParams)
  if (!found) throw new Error(`No recorded fixture for ${key}`)
  return structuredClone(found.entry.body) as Body
}

async function lookup(method: string, path: string, query: URLSearchParams) {
  const entries = await group(path)
  const exact = entries[`${method} ${path}${sorted(query)}`]
  if (exact) return { entry: exact, served: "recorded" as const }
  const samePath = Object.keys(entries).filter(
    (key) => key === `${method} ${path}` || key.startsWith(`${method} ${path}?`),
  )
  const closest = samePath
    .map((key) => {
      const other = new URLSearchParams(key.split("?")[1] ?? "")
      const shared = [...query.entries()].filter((entry) => other.get(entry[0]) === entry[1]).length
      return { key, score: shared * 2 - Math.abs([...other.keys()].length - [...query.keys()].length) }
    })
    .toSorted((left, right) => right.score - left.score)
    .at(0)
  if (closest) return { entry: entries[closest.key]!, served: "approximate" as const }
  const wanted = `${method} ${shape(path)}`
  const sibling = Object.keys(entries).find((key) => shape(key.split("?")[0] ?? "") === wanted)
  if (sibling && wanted.includes("*")) return { entry: entries[sibling]!, served: "approximate" as const }
  return undefined
}

function match(key: string, method: string, path: string, query: URLSearchParams) {
  const [keyMethod = "", target = ""] = key.split(" ")
  if (keyMethod !== method && keyMethod !== "*") return undefined
  const [pattern = "", wantedQuery] = target.split("?")
  const wanted = pattern.split("/")
  const actual = path.split("/")
  const params: Record<string, string> = {}
  for (const [index, part] of wanted.entries()) {
    if (part === "*") return queryMatches(wantedQuery, query) ? params : undefined
    const value = actual[index]
    if (value === undefined) return undefined
    if (part.startsWith(":")) params[part.slice(1)] = decodeURIComponent(value)
    else if (part !== value) return undefined
  }
  if (wanted.length !== actual.length) return undefined
  return queryMatches(wantedQuery, query) ? params : undefined
}

const queryMatches = (wanted: string | undefined, query: URLSearchParams) =>
  wanted === undefined || [...new URLSearchParams(wanted).entries()].every((entry) => query.get(entry[0]) === entry[1])

async function bodyOf(input: RequestInfo | URL, init: RequestInit | undefined): Promise<unknown> {
  const raw = init?.body ?? (input instanceof Request ? await input.clone().text() : undefined)
  if (typeof raw !== "string" || raw === "") return raw ?? undefined
  try {
    return JSON.parse(raw) as unknown
  } catch {
    return raw
  }
}

const held = (signal: AbortSignal | null | undefined) =>
  new Promise<Response>((_resolve, reject) => {
    signal?.addEventListener("abort", () => reject(new DOMException("The request was aborted.", "AbortError")))
  })

export type Served = Extract<StageMessage, { type: "request" }>["served"]

const liveApi = "http://localhost:4000"
const safePosts = new Set(["/auth/organization/has-permission"])

/**
 * Live mode (`&live=1` on the stage URL, with the local API running and signed in): a read that has no fixture
 * is fetched from the real API once and saved as a fixture by the dev server. Writes never reach the API.
 */
async function live(method: string, url: URL, init: RequestInit | undefined) {
  if (method !== "GET" && !safePosts.has(url.pathname)) return undefined
  const response = await real(`${liveApi}${url.pathname}${url.search}`, {
    method,
    credentials: "include",
    ...(method === "GET" ? {} : { body: init?.body ?? null, headers: { "content-type": "application/json" } }),
  }).catch(() => undefined)
  if (!response || !(response.headers.get("content-type") ?? "").includes("json")) return undefined
  const body: unknown = await response.json().catch(() => undefined)
  const key = `${method} ${url.pathname}${sorted(url.searchParams)}`
  await real("/__dev__/record", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ key, status: response.status, body }),
  }).catch(() => undefined)
  return { status: response.status, body }
}

export function createMockFetch(options: {
  readonly handlers: Handlers
  readonly live?: boolean
  readonly report: (request: { method: string; path: string; served: Served }) => void
}): typeof globalThis.fetch {
  const mock = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input), "http://mock.ren")
    const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase()
    const signal = init?.signal ?? (input instanceof Request ? input.signal : undefined)
    const path = url.pathname
    const shown = `${path}${url.search}`
    for (const key of Object.keys(options.handlers)) {
      const params = match(key, method, path, url.searchParams)
      if (!params) continue
      options.report({ method, path: shown, served: "story" })
      const handler = options.handlers[key]
      const reply: unknown =
        typeof handler === "function"
          ? await (handler as (request: MockRequest) => unknown)({
              method,
              path,
              query: url.searchParams,
              params,
              body: await bodyOf(input, init),
            })
          : handler
      if (reply === pending) return held(signal)
      if (reply instanceof Response) return reply.bodyUsed ? reply : reply.clone()
      return json(reply)
    }
    const accept = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined)).get("accept")
    if (accept?.includes("text/event-stream")) {
      options.report({ method, path: shown, served: "recorded" })
      return sse([{ type: "server.connected" }])
    }
    const found = await lookup(method, path, url.searchParams)
    if (found && (found.served === "recorded" || !options.live)) {
      options.report({ method, path: shown, served: found.served })
      return json(found.entry.body, found.entry.status)
    }
    const fetched = options.live ? await live(method, url, init) : undefined
    if (fetched) {
      options.report({ method, path: shown, served: "recorded" })
      return json(fetched.body, fetched.status)
    }
    if (found) {
      options.report({ method, path: shown, served: found.served })
      return json(found.entry.body, found.entry.status)
    }
    options.report({ method, path: shown, served: "missing" })
    if (method === "GET" || method === "HEAD") return fail("NotFoundError", `No fixture for ${method} ${path}.`)
    return json({ _tag: "UnavailableError", message: "The workbench has no backend: this action is not mocked." }, 503)
  }
  return Object.assign(mock, { preconnect: () => undefined }) as typeof globalThis.fetch
}

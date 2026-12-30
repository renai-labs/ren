export * as EgressFetch from "./egress-fetch.js"

import { type EgressLogin, Feature, type PullRequest } from "@ren/brain-api/ren-api"
import { Clock, Context, Effect, FiberSet, Layer, Option, Redacted, Result } from "effect"
import { Base64 } from "effect/encoding"
import { FetchHttpClient, HttpClient } from "effect/http"
import { Scheduler } from "./scheduler.js"

const targetHeader = "x-ren-target"
const loginHeader = "x-ren-login"
const refusalHeader = "x-ren-egress"

const placeholder = /ren:[A-Z_][A-Z0-9_]*(?:\.[a-z][A-Za-z0-9_]*)?/u

const loginRefusals = new Set(["unknown_workload", "generation_retired"])

const redirects = new Set([301, 302, 303, 307, 308])
const maxRedirects = 20

export type Fetch = (input: string | URL | Request, init?: RequestInit) => Promise<Response>

const unescaped = Option.liftThrowable((text: string) => decodeURIComponent(text.replaceAll("+", " ")))

const basic = (value: string) =>
  value.startsWith("Basic ") ? Result.getSuccess(Base64.decodeString(value.slice("Basic ".length))) : Option.none()

// oxlint-disable-next-line ren/no-comments -- The same places as in the egress (iron-proxy `scan.go`): raw, percent-encoded, and in a Basic header. A body is content, such as a prompt that mentions a placeholder.
const hasPlaceholder = (url: URL, headers: Headers) =>
  [url.pathname, url.search, ...headers.values()].some((text) =>
    [text, ...Option.toArray(unescaped(text)), ...Option.toArray(basic(text))].some((each) => placeholder.test(each)),
  )

interface Hop {
  readonly url: URL
  readonly method: string
  readonly headers: Headers
  readonly body: ArrayBuffer | undefined
}

const safe = new Set(["GET", "HEAD"])

// oxlint-disable-next-line ren/no-comments -- As a browser follows a redirect: a sign-in does not go to another host, a 303 turns a change into a GET, and a 301 or 302 only a POST.
const next = (hop: Hop, response: Response): Option.Option<Hop> => {
  const location = response.headers.get("location")
  const url = location ? URL.parse(location, hop.url.href) : null
  if (!redirects.has(response.status) || !url || !/^https?:$/u.test(url.protocol)) return Option.none()
  const headers = new Headers(hop.headers)
  if (url.origin !== hop.url.origin) for (const name of ["authorization", "cookie"]) headers.delete(name)
  const becomesGet =
    response.status === 303
      ? !safe.has(hop.method)
      : hop.method === "POST" && (response.status === 301 || response.status === 302)
  if (!becomesGet) return Option.some({ ...hop, url, headers })
  for (const name of ["content-type", "content-length", "content-encoding"]) headers.delete(name)
  return Option.some({ url, headers, method: "GET", body: undefined })
}

const unavailable = () =>
  Response.json({ error: "unavailable" }, { status: 503, headers: { [refusalHeader]: "unavailable" } })

// oxlint-disable-next-line ren/no-comments -- For a brain that cannot send its traffic through a proxy. A request with a placeholder goes to the egress, which puts the real key in and calls the target. Every other request goes to its target. Without a login nothing is sent.
export const make = (options: {
  readonly login: () => EgressLogin | undefined
  readonly refused: (username: string) => void
  readonly fetch: Fetch
}): Fetch => {
  const send = async (hop: Hop, signal: AbortSignal): Promise<Response> => {
    const { method, body } = hop
    if (!hasPlaceholder(hop.url, hop.headers))
      return options.fetch(hop.url, { method, headers: hop.headers, body: body ?? null, signal, redirect: "manual" })
    const login = options.login()
    if (!login) return unavailable()
    const headers = new Headers(hop.headers)
    const target = new URL(hop.url)
    target.hash = ""
    headers.set(targetHeader, target.href)
    headers.set(loginHeader, `${login.username}:${Redacted.value(login.password)}`)
    const response = await options.fetch(login.url, { method, headers, body: body ?? null, signal, redirect: "manual" })
    if (response.status === 403 && loginRefusals.has(response.headers.get(refusalHeader) ?? ""))
      options.refused(login.username)
    return response
  }
  const follow = async (hop: Hop, signal: AbortSignal, left: number): Promise<Response> => {
    const response = await send(hop, signal)
    const following = next(hop, response)
    if (Option.isNone(following)) return response
    if (left === 0) throw new TypeError(`More than ${maxRedirects} redirects from ${hop.url.origin}`)
    await response.body?.cancel()
    return follow(following.value, signal, left - 1)
  }
  return async (input, init) => {
    const request = new Request(input, init)
    const url = new URL(request.url)
    if (!hasPlaceholder(url, request.headers)) return options.fetch(request)
    const body = request.body ? await request.arrayBuffer() : undefined
    const hop = { url, method: request.method, headers: new Headers(request.headers), body }
    if (request.redirect === "follow") return follow(hop, request.signal, maxRedirects)
    const response = await send(hop, request.signal)
    if (request.redirect !== "error" || !redirects.has(response.status)) return response
    await response.body?.cancel()
    throw new TypeError(`${url.origin} answered with a redirect`)
  }
}

// oxlint-disable-next-line ren/no-comments -- A login that is refused again right after a pull is not a stale one, so the brain does not pull for it all the time.
const loginAgainAfterMs = 30_000

export interface Interface {
  readonly fetch: Fetch
  // oxlint-disable-next-line ren/no-comments -- What the brain says about the egress in each pull. `refusedLogin` names the current login, if the egress refused it.
  readonly asked: Effect.Effect<{ readonly features: ReadonlyArray<string> } & Pick<PullRequest, "refusedLogin">>
  readonly save: (login: EgressLogin | undefined) => Effect.Effect<void>
}

// oxlint-disable-next-line ren/no-comments -- For a brain on a machine: the machine sends its traffic to the egress.
export const none: Interface = {
  fetch: globalThis.fetch,
  asked: Effect.succeed({ features: [] }),
  save: () => Effect.void,
}

export class Service extends Context.Service<Service, Interface>()("@ren/brain/EgressFetch") {}

// oxlint-disable-next-line ren/no-comments -- The login is only in memory: each pull brings it again. Only the clients that send placeholders get this fetch: OpenCode's, through its own option, and that of the git hosts.
export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const scheduler = yield* Scheduler.Service
    const clock = yield* Clock.Clock
    const fork = yield* FiberSet.makeRuntime()
    const state: { login?: EgressLogin | undefined; refused?: string | undefined; pulledAt: number } = {
      pulledAt: Number.NEGATIVE_INFINITY,
    }
    const wrapped = make({
      login: () => state.login,
      fetch: (input, init) => globalThis.fetch(input, init),
      refused: (username) => {
        if (state.login?.username !== username) return
        state.refused = username
        const now = clock.currentTimeMillisUnsafe()
        if (now - state.pulledAt < loginAgainAfterMs) return
        state.pulledAt = now
        fork(scheduler.trigger("pull").pipe(Effect.withErrorReporting))
      },
    })
    return Service.of({
      fetch: wrapped,
      save: (login) =>
        Effect.sync(() => {
          if (login?.username !== state.login?.username) state.refused = undefined
          state.login = login
        }),
      asked: Effect.sync(() => ({
        features: [Feature.egress],
        ...(state.refused && { refusedLogin: state.refused }),
      })),
    })
  }),
)

// oxlint-disable-next-line ren/no-comments -- The HTTP client for requests that can have a placeholder. The fetch is set for each request, because the one of the caller's fiber wins over the one that the client was made with.
export const http = Layer.effect(
  HttpClient.HttpClient,
  Effect.gen(function* () {
    const client = yield* HttpClient.HttpClient
    return Option.match(yield* Effect.serviceOption(Service), {
      onNone: () => client,
      onSome: (egress) =>
        HttpClient.transform(client, (response) =>
          Effect.provideService(response, FetchHttpClient.Fetch, egress.fetch),
        ),
    })
  }),
).pipe(Layer.provide(FetchHttpClient.layer))

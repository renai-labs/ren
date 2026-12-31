export * as PreviewPage from "./preview-page.js"

import { PreviewFrames } from "@ren/hand-api/preview-frames"

export const reserved = "/.ren/"

export const openPath = `${reserved}open`

export const scriptPath = `${reserved}annotations.js`

const cookieName = "__Host-ren-preview"

const maxViews = 6

const cookiesOf = (header: string | null) =>
  (header ?? "")
    .split(";")
    .map((each) => each.trim())
    .filter(Boolean)

const isOwn = (cookie: string) => cookie.startsWith(`${cookieName}=`)

// oxlint-disable-next-line ren/no-comments -- One browser can have the same app open in several places, each with its own access. They share the cookie.
export const tokensOf = (headers: Headers) =>
  cookiesOf(headers.get("cookie"))
    .filter(isOwn)
    .flatMap((cookie) => cookie.slice(cookieName.length + 1).split("~"))
    .filter(Boolean)
    .slice(0, maxViews)

export const cookieWith = (tokens: ReadonlyArray<string>, token: string) =>
  `${cookieName}=${[token, ...tokens].slice(0, maxViews).join("~")}; Path=/; Max-Age=86400; Secure; HttpOnly; SameSite=None; Partitioned`

const localOrigins = (port: number) => ["localhost", "127.0.0.1", "[::1]"].map((host) => `http://${host}:${port}`)

const swapped = (value: string, from: ReadonlyArray<string>, to: string) => {
  const found = from.find((origin) => value === origin || value.startsWith(`${origin}/`))
  return found ? `${to}${value.slice(found.length)}` : value
}

const notForwarded = new Set([
  "connection",
  "keep-alive",
  "proxy-authorization",
  "proxy-connection",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
  "host",
  "forwarded",
  "x-real-ip",
  "cdn-loop",
  "sec-websocket-key",
  "sec-websocket-version",
  "sec-websocket-extensions",
  "sec-websocket-protocol",
])

const isInfrastructure = (name: string) =>
  notForwarded.has(name) || ["ren-", "cf-", "x-forwarded-"].some((prefix) => name.startsWith(prefix))

// oxlint-disable-next-line ren/no-comments -- The app sees a browser at its own address, so its checks of host and origin pass. Its cookies come without the one that lets the viewer in.
export const requestHeaders = (
  request: Request,
  app: { readonly origin: string; readonly port: number; readonly isChanged: boolean },
) => {
  const own = `http://localhost:${app.port}`
  return [...request.headers].flatMap(([name, value]): ReadonlyArray<readonly [string, string]> => {
    if (isInfrastructure(name)) return []
    if (name === "cookie") {
      const cookies = cookiesOf(value).filter((cookie) => !isOwn(cookie))
      return cookies.length === 0 ? [] : [[name, cookies.join("; ")]]
    }
    if (name === "origin" || name === "referer") return [[name, swapped(value, [app.origin], own)]]
    if (name === "accept-encoding" && app.isChanged) return [[name, "identity"]]
    return [[name, value]]
  })
}

// oxlint-disable-next-line ren/no-comments -- Ren shows the app in a frame of another site. A browser keeps a cookie there only with these attributes, so a login of the app works.
const framedCookie = (cookie: string) => {
  const [pair = "", ...attributes] = cookie.split(";").map((part) => part.trim())
  const kept = attributes.filter((attribute) => !/^(?:domain|samesite|secure|partitioned)(?:=|$)/iu.test(attribute))
  return isOwn(pair) ? [] : [[pair, ...kept, "Secure", "SameSite=None", "Partitioned"].join("; ")]
}

const droppedFromAnswer = new Set([
  "connection",
  "keep-alive",
  "transfer-encoding",
  "upgrade",
  "strict-transport-security",
])

export const answerHeaders = (
  headers: ReadonlyArray<readonly [string, string]>,
  app: { readonly origin: string; readonly port: number; readonly isChanged: boolean },
) => {
  const answer = new Headers()
  for (const [name, value] of headers) {
    if (droppedFromAnswer.has(name) || (app.isChanged && name === "content-length")) continue
    if (name === "set-cookie") for (const cookie of framedCookie(value)) answer.append(name, cookie)
    else if (name === "location" || name === "access-control-allow-origin")
      answer.append(name, swapped(value, localOrigins(app.port), app.origin))
    else answer.append(name, value)
  }
  return answer
}

const searchedBytes = 64 * 1024

const place = (html: string) => {
  const head = /<head(?:\s[^>]*)?>/iu.exec(html) ?? /<html(?:\s[^>]*)?>/iu.exec(html) ?? /<!doctype[^>]*>/iu.exec(html)
  return head ? head.index + (head.at(0)?.length ?? 0) : undefined
}

// oxlint-disable-next-line ren/no-comments -- Latin-1 keeps each byte one character, whatever the encoding of the page.
const text = (bytes: Uint8Array) => new TextDecoder("latin1").decode(bytes)

export const withScript = (hostOrigin: string) => {
  const script = new TextEncoder().encode(`<script src="${scriptPath}" data-host-origin="${hostOrigin}"></script>`)
  const state: { held: Uint8Array<ArrayBuffer>; isDone: boolean } = { held: new Uint8Array(), isDone: false }
  const insert = (at: number) => {
    state.isDone = true
    return PreviewFrames.joined([state.held.subarray(0, at), script, state.held.subarray(at)])
  }
  return new TransformStream<Uint8Array, Uint8Array>({
    transform: (chunk, controller) => {
      if (state.isDone) return controller.enqueue(chunk)
      state.held = PreviewFrames.joined([state.held, chunk])
      const at = /<head[\s>]/iu.test(text(state.held)) ? place(text(state.held)) : undefined
      if (at) controller.enqueue(insert(at))
      else if (state.held.length > searchedBytes) controller.enqueue(insert(place(text(state.held)) ?? 0))
    },
    flush: (controller) => {
      if (!state.isDone && state.held.length > 0) controller.enqueue(insert(place(text(state.held)) ?? 0))
    },
  })
}

const workerGuard = `addEventListener("fetch",(e)=>{if(new URL(e.request.url).pathname.startsWith("${reserved}"))e.stopImmediatePropagation()});`

// oxlint-disable-next-line ren/no-comments -- A service worker of the app that answers every address itself would also answer the one that lets a viewer in. The first listener leaves that address to the network.
export const withWorkerGuard = () => {
  const guard = new TextEncoder().encode(workerGuard)
  return new TransformStream<Uint8Array, Uint8Array>({ start: (controller) => controller.enqueue(guard) })
}

const closedPage = (title: string, message: string) =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title><style>:root{color-scheme:light dark}body{font:14px/1.5 system-ui,sans-serif;display:grid;place-content:center;min-height:100vh;margin:0;padding:24px;text-align:center}h1{font-size:16px;margin:0 0 4px}p{margin:0;opacity:.7;max-width:36ch}</style></head><body><main><h1>${title}</h1><p>${message}</p></main></body></html>`

export const message = (request: Request, status: number, title: string, detail: string) => {
  const isPage = request.headers.get("accept")?.includes("text/html")
  return new Response(isPage ? closedPage(title, detail) : `${title}. ${detail}`, {
    status,
    headers: {
      "content-type": isPage ? "text/html; charset=utf-8" : "text/plain; charset=utf-8",
      "cache-control": "no-store",
    },
  })
}

export * as Caller from "./caller.js"

import type { BrainToken } from "@ren/brain-api/brain-token"

const generationHeader = "ren-caller-generation"
const scopeHeader = "ren-caller-scope"
const previewHeader = "ren-caller-preview"

export interface Info {
  readonly generation: number
  readonly isRen: boolean
}

// oxlint-disable-next-line ren/no-comments -- The worker checks the token and tells the object who calls. It sets both headers on every request, so a caller cannot send its own.
export const write = (headers: Headers, claims: Pick<BrainToken.Claims, "gen" | "scope">) => {
  headers.set(generationHeader, String(claims.gen))
  headers.set(scopeHeader, claims.scope)
  headers.delete(previewHeader)
}

export const read = (request: Request): Info => ({
  generation: Number(request.headers.get(generationHeader)),
  isRen: request.headers.get(scopeHeader) === "server",
})

// oxlint-disable-next-line ren/no-comments -- A request at the address of an app. It has no token of Ren: the object checks the access of its viewer itself.
export const writePreview = (request: Request) => {
  const forwarded = new Request(request)
  forwarded.headers.set(previewHeader, "true")
  return forwarded
}

export const isPreview = (request: Request) => request.headers.has(previewHeader)

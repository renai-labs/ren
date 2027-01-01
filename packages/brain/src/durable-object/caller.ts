export * as Caller from "./caller.js"

import type { BrainToken } from "@ren/brain-api/brain-token"

const generationHeader = "ren-caller-generation"
const scopeHeader = "ren-caller-scope"

export interface Info {
  readonly generation: number
  readonly isRen: boolean
}

// oxlint-disable-next-line ren/no-comments -- The worker checks the token and tells the object who calls. It sets both headers on every request, so a caller cannot send its own.
export const write = (headers: Headers, claims: Pick<BrainToken.Claims, "gen" | "scope">) => {
  headers.set(generationHeader, String(claims.gen))
  headers.set(scopeHeader, claims.scope)
}

export const read = (request: Request): Info => ({
  generation: Number(request.headers.get(generationHeader)),
  isRen: request.headers.get(scopeHeader) === "server",
})

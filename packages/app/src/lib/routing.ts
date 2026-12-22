export * as Routing from "./routing.js"

import { redirect, useMatches } from "@tanstack/react-router"
import { Schema } from "effect"
import { sessionOptions } from "./auth.js"
import { Loader } from "./loader.js"
import type { Runtime } from "./runtime.js"

export const text = Schema.optional(Schema.String)

export const choice = <const Values extends readonly string[]>(...values: Values) =>
  Schema.optional(Schema.Literals(values))

export const search = <const Fields extends Record<PropertyKey, Schema.ConstraintDecoder<unknown>>>(fields: Fields) =>
  Schema.toStandardSchemaV1(Schema.Struct(fields))

export const session = (session: string | undefined, options?: { replace: boolean }) => ({
  ...options,
  search: <Search extends { session?: string | undefined }>(previous: Search) => ({ ...previous, session }),
})

export const closeRun = session(undefined, { replace: true })

export const authFields = { invitationId: text, redirect: text }
const AuthSearch = search(authFields)

export const invitationPreview = (context: Runtime.Context, id: string) =>
  context.queryClient.query({ ...context.api.invitation.preview.queryOptions({ id }), retry: false })

export const useRenderedPath = () =>
  useMatches({ select: (matches) => matches.at(-1)?.pathname.replace(/(.)\/$/u, "$1") ?? "/" })

const safeRedirect = (path: string | undefined) =>
  path?.startsWith("/") && !path.startsWith("//") && !path.startsWith("/\\") ? path : undefined

export const signedOut = {
  validateSearch: AuthSearch,
  beforeLoad: async (options: { context: Runtime.Context; search: typeof AuthSearch.Type }) => {
    const context = options.context
    Loader.start(context.queryClient.query(context.api["sign-in"]["sign-in-provider"].list.queryOptions()))
    const session = await context.queryClient.query(sessionOptions(context.auth))
    if (!session || context.platform.authorizationQuery) return
    const id = options.search.invitationId
    if (id) throw redirect({ href: `/invites/accept?id=${encodeURIComponent(id)}&join=true` })
    throw redirect({ href: safeRedirect(options.search.redirect) ?? "/" })
  },
}

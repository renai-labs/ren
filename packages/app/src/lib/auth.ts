export * as Auth from "./auth.js"

import { oauthProviderClient } from "@better-auth/oauth-provider/client"
import { Debounce } from "@ren/client/react"
import { queryOptions, useQuery } from "@tanstack/react-query"
import { createAuthClient, type BetterAuthClientPlugin } from "better-auth/client"
import { emailOTPClient, organizationClient } from "better-auth/client/plugins"
import { Option, Schema } from "effect"
import type { Platform } from "../platform/platform.js"

const Body = Schema.Record(Schema.String, Schema.Unknown)
const decodeBody = Schema.decodeUnknownOption(Schema.fromJsonString(Body))
const authorizationPaths = /\/(?:sign-in|oauth2)\//u

const authorizationRequest = (query: string | undefined) =>
  ({
    ...oauthProviderClient(),
    fetchPlugins: [
      {
        id: "ren-authorization-request",
        name: "ren-authorization-request",
        hooks: {
          onRequest: (context) => {
            if (query === undefined || context.method === "GET" || !authorizationPaths.test(String(context.url))) return
            const body =
              typeof context.body === "string"
                ? decodeBody(context.body)
                : Schema.decodeUnknownOption(Body)(context.body ?? {})
            context.body = JSON.stringify({ ...Option.getOrElse(body, () => ({})), oauth_query: query })
          },
        },
      },
    ],
  }) satisfies BetterAuthClientPlugin

export function createClient(platform: Platform.Info) {
  return createAuthClient({
    baseURL: `${platform.serverUrl}/auth`,
    ...(platform.fetch && { fetchOptions: { customFetchImpl: platform.fetch } }),
    plugins: [organizationClient(), emailOTPClient(), authorizationRequest(platform.authorizationQuery)],
  })
}

export type Client = ReturnType<typeof createClient>

type Reply = { data: unknown; error: { message?: string | undefined } | null }

const read =
  <T extends Reply>(fallback: string, fetch: (options: { signal: AbortSignal }) => Promise<T>) =>
  async ({ signal }: { signal: AbortSignal }): Promise<Extract<T, { error: null }>["data"]> => {
    const result = await fetch({ signal })
    if (result.error !== null) throw new Error(result.error.message ?? fallback, { cause: result.error })
    return result.data
  }

export const authKeys = {
  session: () => ["auth", "session"] as const,
  organizations: () => ["auth", "organizations"] as const,
  organization: (organizationId: string) => ["auth", "organization", organizationId] as const,
  canAdminister: () => ["auth", "can-administer"] as const,
  slug: (slug: string) => ["auth", "organization-slug", slug] as const,
  oauthClient: (clientId: string) => ["auth", "oauth-client", clientId] as const,
  invitations: () => ["auth", "invitations"] as const,
}

export const sessionOptions = (client: Client) =>
  queryOptions({
    queryKey: authKeys.session(),
    queryFn: read("Failed to load the session", (fetchOptions) => client.getSession({ fetchOptions })),
    staleTime: Number.POSITIVE_INFINITY,
  })

export const useSession = (client: Client) => useQuery(sessionOptions(client)).data

export const organizationsOptions = (client: Client) =>
  queryOptions({
    queryKey: authKeys.organizations(),
    queryFn: read("Failed to load organizations", (fetchOptions) => client.organization.list({ fetchOptions })),
  })

export const organizationOptions = (client: Client, organizationId: string) =>
  queryOptions({
    queryKey: authKeys.organization(organizationId),
    queryFn: read("Couldn’t load the organization.", (fetchOptions) =>
      client.organization.getFullOrganization({ query: { organizationId }, fetchOptions }),
    ),
  })

export const canAdministerOptions = (client: Client) => {
  const permission = read("Failed to load your permissions", (fetchOptions) =>
    client.organization.hasPermission({ permissions: { organization: ["update"] }, fetchOptions }),
  )
  return queryOptions({
    queryKey: authKeys.canAdminister(),
    queryFn: async (context) => (await permission(context)).success,
  })
}

const slugTakenCodes = new Set(["ORGANIZATION_ALREADY_EXISTS", "ORGANIZATION_SLUG_ALREADY_TAKEN"])

export const isSlugTaken = (error: { code?: string | undefined }) => slugTakenCodes.has(error.code ?? "")

export function useSlugTaken(client: Client, value: string) {
  const slug = Debounce.useValue(value, 350)
  const enabled = slug !== "" && slug === value
  const availability = useQuery({
    queryKey: authKeys.slug(slug),
    enabled,
    queryFn: async (context) => {
      const result = await client.organization.checkSlug({ slug, fetchOptions: { signal: context.signal } })
      if (!result.error) return "available" as const
      return isSlugTaken(result.error) ? ("taken" as const) : ("unverified" as const)
    },
    retry: false,
  })
  return enabled && availability.data === "taken"
}

export const oauthClientOptions = (client: Client, clientId = "") =>
  queryOptions({
    queryKey: authKeys.oauthClient(clientId),
    enabled: Boolean(clientId),
    queryFn: read("Couldn’t load the app that asks for access.", (fetchOptions) =>
      client.oauth2.publicClient({ query: { client_id: clientId }, fetchOptions }),
    ),
    retry: false,
  })

export interface Destination {
  readonly invitationId?: string | undefined
  readonly redirect?: string | undefined
}

export const login = (search?: Destination) => ({ to: "/login", ...(search && { search }) }) as const

export function destinationHref(destination: Destination & { readonly join?: boolean }) {
  if (!destination.invitationId) return destination.redirect ?? "/"
  const search = new URLSearchParams({ id: destination.invitationId })
  if (destination.join === true) search.set("join", "true")
  if (destination.redirect) search.set("redirect", destination.redirect)
  return `/invites/accept?${search.toString()}`
}

export async function authorize(request: Promise<Pick<Reply, "error">>, fallback: string) {
  const result = await request
  if (result.error !== null) throw new Error(result.error.message ?? fallback)
}

export const continueAuthorization = (client: Client) =>
  authorize(client.oauth2.continue({ created: true }), "Couldn’t continue to the app that asked for access.")

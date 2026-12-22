export * as McpInspect from "./mcp-inspect.js"

import type { AppListingTool, McpInspectionResult } from "@ren/client"
import { queryOptions, useQueries } from "@tanstack/react-query"
import { RouterContext } from "./router-context.js"
import { plural } from "./format.js"
import type { Runtime } from "./runtime.js"

const options = (client: Runtime.Context["client"], url: string) =>
  queryOptions({
    queryKey: ["mcp-inspect", "mcp", "inspect", { url }] as const,
    queryFn: (context) => client["mcp-inspect"].mcp.inspect({ url }, { signal: context.signal }),
    staleTime: 5 * 60_000,
    retry: false,
  })

export type Inspection =
  | { readonly status: "checking" | "failed"; readonly result?: never }
  | { readonly status: "done"; readonly result: McpInspectionResult }

export function useResults(sources: readonly string[]) {
  const { client } = RouterContext.useRouterContext()
  const urls = [...new Set(sources)]
  const queries = useQueries({ queries: urls.map((url) => options(client, url)) })
  return new Map(
    urls.map((url, index): [string, Inspection] => {
      const query = queries[index]
      if (query?.data) return [url, { status: "done", result: query.data }]
      return [url, { status: query?.isError ? "failed" : "checking" }]
    }),
  )
}

export const urlOf = (text: string) => {
  const trimmed = text.trim()
  if (!trimmed || /\s/u.test(trimmed)) return
  const parsed = URL.parse(/^[a-z][a-z0-9+.-]*:\/\//iu.test(trimmed) ? trimmed : `https://${trimmed}`)
  const isWeb = parsed?.protocol === "https:" || parsed?.protocol === "http:"
  return isWeb && parsed.hostname.includes(".") ? parsed : undefined
}

const notes = { none: "Found: no sign-in", bearer: "Found: a token", oauth: "Found: sign-in" }

export const suggestion = (auth: McpInspectionResult["auth"] | undefined) => {
  if (!auth || auth.type === "unknown" || auth.type === "basic")
    return { choice: auth?.type === "basic" ? undefined : "none", org: false, note: undefined } as const
  const org = auth.type === "oauth" && auth.client === "oauth-app"
  const note = org ? "Found: sign-in with your org’s OAuth app" : notes[auth.type]
  return { choice: auth.type, org, note } as const
}

export const groups = (tools: ReadonlyArray<AppListingTool>) =>
  Object.groupBy(tools, (tool) => (tool.readOnly ? "Read" : "Write"))

export const toolCount = (tools: McpInspectionResult["tools"]) => {
  if (!tools) return
  const read = groups(tools).Read?.length ?? 0
  return [plural(tools.length, "tool"), `${read} read`, `${tools.length - read} write`].join(" · ")
}

export const noTools = (result: McpInspectionResult | undefined) => {
  if (!result || !result.reachable) return "Couldn’t reach the server to list its tools."
  if (result.auth.type === "none") return "The server lists no tools."
  return "Tools show after you sign in."
}

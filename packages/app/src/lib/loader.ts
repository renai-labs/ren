export * as Loader from "./loader.js"

import type { QueryExecuteOptions, QueryKey } from "@tanstack/react-query"
import type { Runtime } from "./runtime.js"

export function start(...requests: ReadonlyArray<Promise<unknown>>) {
  for (const request of requests) void request.catch(() => undefined)
}

export function byParam<Param extends string, Data, Key extends QueryKey>(
  param: Param,
  query: (api: Runtime.Context["api"], id: string) => QueryExecuteOptions<Data, Error, Data, Data, Key>,
) {
  return (options: { context: Runtime.Context; params: Record<Param, string> }) =>
    start(options.context.queryClient.query(query(options.context.api, options.params[param])))
}

export const required = {
  throwOnError: (_error: unknown, query: { readonly state: { readonly data: unknown } }) =>
    query.state.data === undefined,
}

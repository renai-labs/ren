export * as RouterContext from "./router-context.js"

import { useRouter } from "@tanstack/react-router"
import { Seed } from "@ren/client/react"
import {
  useMutation,
  useQuery,
  type MutationOptions,
  type QueryKey,
  type UnusedSkipTokenOptions,
} from "@tanstack/react-query"
import type { Runtime } from "./runtime.js"

export function useRouterContext() {
  return useRouter().options.context
}

type Api = Runtime.Context["api"]
type Operation<Input, Output> = { mutationOptions: () => MutationOptions<Output, Error, Input> }
type Read<Input, Output, Key extends QueryKey> = {
  queryOptions: (input: Input) => UnusedSkipTokenOptions<Output, Error, Output, Key>
}

export function useDetail<Item extends { id: string }, Key extends QueryKey>(
  select: (api: Api) => { get: Read<{ idOrSlug: string }, Item, Key>; list: { queryKey: () => QueryKey } },
  idOrSlug: string,
  ...pages: QueryKey[]
) {
  const { api, queryClient } = useRouterContext()
  const resource = select(api)
  return {
    ...resource.get.queryOptions({ idOrSlug }),
    ...Seed.fromList<Item>(queryClient, [resource.list.queryKey(), ...pages], idOrSlug),
  }
}

export function useRead<Input, Output, Key extends QueryKey>(
  select: (api: Api) => Read<Input, Output, Key>,
  input: NoInfer<Input>,
  options?: NoInfer<Omit<UnusedSkipTokenOptions<Output, Error, Output, Key>, "queryFn" | "queryKey">>,
) {
  return useQuery({ ...select(useRouterContext().api).queryOptions(input), ...options })
}

export function useAction<Input, Output>(
  select: (api: Api) => Operation<Input, Output>,
  options?: Pick<MutationOptions<NoInfer<Output>, Error, NoInfer<Input>>, "gcTime" | "onError">,
) {
  return useMutation({ ...select(useRouterContext().api).mutationOptions(), ...options })
}

// oxlint-disable-next-line ren/no-comments -- A multi-step action tracks its own pending state. Run each step through the mutation cache for invalidation without subscribing the form to every step.
export function useWrite() {
  const client = useRouterContext().queryClient
  return <Input, Output>(operation: Operation<Input, Output>, input: NoInfer<Input>) =>
    client.getMutationCache().build(client, operation.mutationOptions()).execute(input)
}

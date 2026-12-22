import type { SpaceInfo, SpacePage, SpaceUpdateInput } from "@ren/client"
import { useMutation, useQuery, useSuspenseQuery } from "@tanstack/react-query"
import { reportFailure } from "./errors.js"
import { pickerPageSize } from "./pagination.js"
import { RouterContext } from "./router-context.js"

type Change = Omit<SpaceUpdateInput, "id">

export function useSpaceUpdate(id: string) {
  const { api, queryClient } = RouterContext.useRouterContext()
  const update = useMutation(api.space.update.mutationOptions())
  const handlers = (options?: { failure?: string; onSaved?: () => void; silent?: boolean }) => ({
    onSuccess: (space: SpaceInfo) => {
      queryClient.setQueryData(api.space.get.queryOptions({ idOrSlug: id }).queryKey, space)
      options?.onSaved?.()
    },
    ...(!options?.silent && { onError: reportFailure(options?.failure ?? "Could not save the space") }),
  })
  return {
    pending: update.isPending,
    save: (change: Change, options?: { failure: string; onSaved: () => void }) =>
      update.mutate({ id, ...change }, handlers(options)),
    saveAsync: (change: Change, options?: { silent: boolean }) =>
      update.mutateAsync({ id, ...change }, handlers(options)),
  }
}

export const generalSpace = (spaces: readonly SpaceInfo[]) =>
  spaces
    .filter((space) => space.kind === "shared")
    .reduce<SpaceInfo | undefined>(
      (first, space) => (first && first.createdAt <= space.createdAt ? first : space),
      undefined,
    )

export const spacePicker = { page: 1, pageSize: pickerPageSize }
export const isJoined = (space: SpaceInfo) => space.membershipId !== null

function indexSpaces({ items }: SpacePage) {
  const byId = new Map(items.map((space) => [space.id, space]))
  const space = (id: string | null | undefined) => (id ? byId.get(id) : undefined)
  return {
    spaces: items.filter((item) => isJoined(item) || item.canJoin),
    joined: items.filter(isJoined),
    space,
    spaceName: (id: string | null | undefined) => space(id)?.name ?? "Space",
  }
}

export function useSpaces() {
  const { api } = RouterContext.useRouterContext()
  return useSuspenseQuery({ ...api.space.list.queryOptions(spacePicker), select: indexSpaces }).data
}

export function usePersonalSpace() {
  const { api } = RouterContext.useRouterContext()
  const personal = useQuery(api.space.list.queryOptions({ kind: "private", joined: true, page: 1, pageSize: 1 }))
  return { space: personal.data?.items.at(0), pending: personal.isPending }
}

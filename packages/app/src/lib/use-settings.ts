import type { AgentUpdateInput, SpaceSettingsInfo, SpaceSettingsUpdateInput } from "@ren/client"
import { useQuery, useSuspenseQuery } from "@tanstack/react-query"
import { reportFailure } from "./errors.js"
import { RouterContext } from "./router-context.js"
import { useMe } from "./use-me.js"

type Scope = Pick<SpaceSettingsInfo, "settings" | "canUpdate">
type Settings = SpaceSettingsUpdateInput["settings"]
type Update = {
  isPending: boolean
  variables: Pick<AgentUpdateInput, "id" | "settings"> | undefined
  mutateAsync: (input: SpaceSettingsUpdateInput, options: { onError: (error: unknown) => void }) => Promise<unknown>
}

export function settingsEditor(
  id: string,
  data: Scope | undefined,
  update: Update,
  failure = "Couldn’t save the settings",
) {
  const pending = update.variables
  const saving = update.isPending && pending?.id === id
  const current = (saving ? pending.settings : undefined) ?? data?.settings ?? {}
  const replace = (settings: Settings) => update.mutateAsync({ id, settings }, { onError: reportFailure(failure) })
  const save = (patch: Settings) => replace({ ...current, ...patch })
  const status = { readOnly: !data?.canUpdate, saving }
  return {
    current,
    replace,
    save,
    ...status,
    instructions: {
      ...status,
      value: data?.settings.instructions ?? "",
      onSave: (instructions: string) => save({ instructions }),
    },
    permissions: {
      ...status,
      rules: current.permissions ?? [],
      onSave: (permissions: NonNullable<Settings["permissions"]>) => save({ permissions }),
    },
  }
}

function useOrganizationOptions() {
  const { api } = RouterContext.useRouterContext()
  return api["organization-settings"].get.queryOptions({ idOrSlug: useMe().organization.id })
}

export function useOrganizationSettings(failure?: string) {
  const data = useSuspenseQuery(useOrganizationOptions()).data
  const update = RouterContext.useAction((api) => api["organization-settings"].update)
  return settingsEditor(data.id, data, update, failure)
}

export function useOrganizationDefaults() {
  return useQuery(useOrganizationOptions())
}

export function useInheritedRules(space?: ReturnType<typeof useSpaceDefaults>) {
  const organization = useOrganizationDefaults()
  const inherited = [{ source: "Organization", rules: organization.data?.settings.permissions ?? [] }]
  if (space) inherited.push({ source: "Space", rules: space.data?.settings.permissions ?? [] })
  return { inherited, loading: organization.isPending }
}

export function useSpaceDefaults(spaceId: string | undefined) {
  const enabled = spaceId !== undefined
  return RouterContext.useRead((api) => api["space-settings"].get, { idOrSlug: spaceId ?? "" }, { enabled })
}

export function useSpaceSettings(spaceId: string) {
  const settings = useSpaceDefaults(spaceId)
  const update = RouterContext.useAction((api) => api["space-settings"].update)
  return { ...settingsEditor(spaceId, settings.data, update), loading: settings.isPending }
}

export * as TimeZone from "./time-zone.js"

import { useQuery } from "@tanstack/react-query"
import { Schema } from "effect"
import type { Platform } from "../platform/platform.js"
import { Loader } from "./loader.js"
import { Preference } from "./preference.js"
import { RouterContext } from "./router-context.js"
import { localTimeZone } from "./schedules.js"
import { useMe } from "./use-me.js"

export const chosen = Preference.make("time-zone.v1", Schema.NullOr(Schema.String), null)

export const current = (storage: Platform.Storage, organization?: string) =>
  chosen.read(storage) ?? organization ?? localTimeZone()

// oxlint-disable-next-line ren/no-comments -- Undefined until the organization's settings load.
export function useForNewSchedules() {
  const { api, platform } = RouterContext.useRouterContext()
  const organization = useQuery({
    ...api["organization-settings"].get.queryOptions({ idOrSlug: useMe().organization.id }),
    ...Loader.required,
  })
  return organization.data ? current(platform.storage, organization.data.settings.timezone) : undefined
}

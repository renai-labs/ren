export * as TimeZone from "./time-zone.js"

import { useMutation, useQuery } from "@tanstack/react-query"
import { Schema } from "effect"
import { useEffect, useEffectEvent } from "react"
import { Preference } from "./preference.js"
import { RouterContext } from "./router-context.js"
import type { Runtime } from "./runtime.js"
import { localTimeZone } from "./schedules.js"

const chosen = Preference.make("time-zone.v1", Schema.NullOr(Schema.String), null)

export const preferred = (context: Pick<Runtime.Context, "queryClient" | "api">) =>
  context.queryClient.getQueryData(context.api.me.get.queryOptions().queryKey)?.user.timeZone ?? localTimeZone()

export function usePreferred() {
  const context = RouterContext.useRouterContext()
  return useQuery({ ...context.api.me.get.queryOptions(), select: (me) => me.user.timeZone }).data ?? localTimeZone()
}

export function useSaveDetected() {
  const context = RouterContext.useRouterContext()
  const unset = useQuery({
    ...context.api.me.get.queryOptions(),
    select: (me) => (me.user.timeZone ? null : me.user.id),
  }).data
  const save = useMutation(context.api.me.update.mutationOptions())
  const saveDetected = useEffectEvent(() =>
    save.mutate({ timeZone: chosen.read(context.platform.storage) ?? localTimeZone() }),
  )
  useEffect(() => {
    if (unset) saveDetected()
  }, [unset])
}

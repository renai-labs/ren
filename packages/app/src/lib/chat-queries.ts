export * as ChatQueries from "./chat-queries.js"

import { canAdministerOptions, organizationOptions } from "./auth.js"
import { Agents } from "./agents.js"
import type { Runtime } from "./runtime.js"
import { Automations } from "./automations.js"
import { ChatFilters, SessionPages } from "@ren/client/react"
import { RouterContext } from "./router-context.js"

export function sidebar(client: Runtime.Context["client"], userId: string, filters: ChatFilters.Filters) {
  const filter = ChatFilters.toFilter(filters, userId)
  return SessionPages.options(client, { ...filter, origin: filter.origin ?? [...Automations.chatOrigins] })
}

export const useSession = (id: string) => RouterContext.useDetail((api) => api.session, id, SessionPages.keys.all())

export const start = (context: Runtime.Context, organizationId: string | undefined) => [
  context.queryClient.query(Agents.pickerOptions(context.api)),
  context.queryClient.query(canAdministerOptions(context.auth)),
  ...(organizationId ? [context.queryClient.query(organizationOptions(context.auth, organizationId))] : []),
]

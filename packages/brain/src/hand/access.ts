export * as HandAccess from "./access.js"

import type { Hand } from "@ren/schema/hand"
import type { Session } from "@ren/schema/session"
import { Context, type Effect } from "effect"
import type { HandError } from "./error.js"

export interface Interface {
  // oxlint-disable-next-line ren/no-comments -- `unreachable` when the last connection to the session's hand got no answer.
  readonly open: (
    sessionId: Session.ID,
    options: { readonly unreachable: boolean; readonly refresh?: boolean },
  ) => Effect.Effect<Hand.Access, HandError.Failed>
  readonly renew: (sessionId: Session.ID) => Effect.Effect<void, HandError.Failed>
}

export class Service extends Context.Service<Service, Interface>()("@ren/brain/HandAccess") {}

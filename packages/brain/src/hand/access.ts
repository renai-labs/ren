export * as HandAccess from "./access.js"

import type { CheckpointResult, CheckpointStarted } from "@ren/brain-api/ren-api"
import type { Hand } from "@ren/schema/hand"
import type { Machine } from "@ren/schema/machine"
import type { Session } from "@ren/schema/session"
import { Context, type Effect, type Option } from "effect"
import type { HandError } from "./error.js"

export interface Interface {
  // oxlint-disable-next-line ren/no-comments -- `unreachable` when the last connection to the session's hand got no answer.
  readonly open: (
    sessionId: Session.ID,
    options: { readonly unreachable: boolean; readonly refresh?: boolean },
  ) => Effect.Effect<Hand.Access, HandError.Failed>
  readonly renew: (sessionId: Session.ID) => Effect.Effect<void, HandError.Failed>
  // oxlint-disable-next-line ren/no-comments -- Where a person's device sends the copy of a chat's unpushed work. None: this chat has no copies.
  readonly startCheckpoint: (
    sessionId: Session.ID,
    machineId: Machine.ID | undefined,
  ) => Effect.Effect<Option.Option<CheckpointStarted>, HandError.Failed>
  readonly finishCheckpoint: (sessionId: Session.ID, result: CheckpointResult) => Effect.Effect<void, HandError.Failed>
}

export class Service extends Context.Service<Service, Interface>()("@ren/brain/HandAccess") {}

export * as ChatHand from "./chat-hand.js"

import type { PullChat, PullHand } from "@ren/brain-api/ren-api"

export interface Info {
  readonly hasTools: boolean
  readonly directory: string | undefined
  // oxlint-disable-next-line ren/no-comments -- Undefined for a Ren that does not say where the chat's hand is.
  readonly isOwnMachine: boolean | undefined
}

// oxlint-disable-next-line ren/no-comments -- Where the tools of a chat run, from Ren's last answer about it. A placement that this brain does not know is a hand on another machine.
export const of = (chat: Pick<PullChat, "hand" | "hasHand" | "directory">): Info =>
  chat.hand
    ? {
        hasTools: chat.hand.placement !== "none",
        directory: chat.hand.folder ?? undefined,
        isOwnMachine: chat.hand.placement === "colocated",
      }
    : { hasTools: chat.hasHand !== false, directory: chat.directory, isOwnMachine: undefined }

// oxlint-disable-next-line ren/no-comments -- Whether a chat's open connection goes to a hand that is not its hand any more. The first machine of a chat replaces nothing.
export const isReplaced = (before: PullHand, now: PullHand) =>
  before.placement !== now.placement ||
  before.folder !== now.folder ||
  (Boolean(before.machineId) && (before.machineId !== now.machineId || before.generation !== now.generation))

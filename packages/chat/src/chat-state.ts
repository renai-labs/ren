export * as ChatState from "./chat-state.js"

import type { Form } from "@ren/schema/form"
import type { Permission } from "@ren/schema/permission"
import type { SessionInbox } from "@ren/schema/session/inbox"
import type { SessionInfo } from "@ren/schema/session/info"
import type { SessionMessage } from "@ren/schema/session/message"
import type { Shell } from "@ren/schema/shell"
import { DateTime } from "effect"

export type Activity = "idle" | "running"

export type PendingStatus = "starting" | "steering" | "stranded" | "queued" | "unsent" | "unreachable"

export type PendingUpdate = SessionInbox.Info | SessionInbox.Delivery | undefined

export interface Compacting {
  readonly id: string
  readonly observed: ReadonlySet<string>
}

export interface State {
  readonly info: Readonly<Record<string, SessionInfo.Info>>
  readonly active: Readonly<Record<string, Activity>>
  readonly messages: Readonly<Record<string, ReadonlyArray<SessionMessage.Info>>>
  readonly cursor: Readonly<Record<string, string>>
  readonly pending: Readonly<Record<string, ReadonlyArray<SessionInbox.Info>>>
  readonly permissions: Readonly<Record<string, ReadonlyArray<Permission.Request>>>
  readonly forms: Readonly<Record<string, ReadonlyArray<Form.Info>>>
  readonly expired: Readonly<Record<string, ReadonlyArray<Form.Info>>>
  readonly shells: Readonly<Record<string, Shell.Info>> | undefined
  readonly outbox: ReadonlySet<string>
  readonly stalled: ReadonlyMap<string, "unsent" | "unreachable">
  readonly compacting: Readonly<Record<string, Compacting>>
  readonly history: ReadonlySet<string>
  // oxlint-disable-next-line ren/no-comments -- Sessions that show a page of Ren's saved history with older messages behind it: the brain's read stops at its oldest message (#253).
  readonly partial: ReadonlySet<string>
  // oxlint-disable-next-line ren/no-comments -- Sessions whose messages came from a read, not only from events or a prompt: only those can be a complete history or need older pages to cover what shows.
  readonly loaded: ReadonlySet<string>
  // oxlint-disable-next-line ren/no-comments -- Why the history of a session, or what is new in it, does not come. Only while the event stream is open: else the connection is the reason.
  readonly unread: Readonly<Record<string, string>>
  readonly connection: number
  readonly activeOverlay: ReadonlyMap<string, Activity | undefined> | undefined
  readonly pendingOverlay: Readonly<Record<string, ReadonlyMap<string, PendingUpdate>>>
  // oxlint-disable-next-line ren/no-comments -- Queued prompts the person moved (Send now, back to the queue) by inbox ID, until the prompt leaves the inbox or the move fails: the brain's reads and events can lag behind the move, and none of them takes the prompt back to its old place.
  readonly redirects: ReadonlyMap<string, SessionInbox.Delivery>
}

export const empty: State = {
  info: {},
  active: {},
  messages: {},
  cursor: {},
  pending: {},
  permissions: {},
  forms: {},
  expired: {},
  shells: undefined,
  outbox: new Set(),
  stalled: new Map(),
  compacting: {},
  history: new Set(),
  partial: new Set(),
  loaded: new Set(),
  unread: {},
  connection: 0,
  activeOverlay: undefined,
  pendingOverlay: {},
  redirects: new Map(),
}

const none: ReadonlyArray<never> = []

export const set = <V>(record: Readonly<Record<string, V>>, id: string, value: V): Readonly<Record<string, V>> => ({
  ...record,
  [id]: value,
})

export const drop = <V>(record: Readonly<Record<string, V>>, id: string): Readonly<Record<string, V>> =>
  Object.fromEntries(Object.entries(record).filter(([key]) => key !== id))

export const messages = (state: State, sessionID: string): ReadonlyArray<SessionMessage.Info> =>
  state.messages[sessionID] ?? none

export const model = (state: State, sessionID: string) =>
  state.info[sessionID]?.model ??
  messages(state, sessionID).findLast(
    (message): message is SessionMessage.Assistant | SessionMessage.ModelSwitched =>
      message.type === "assistant" || message.type === "model-switched",
  )?.model

export const pending = (state: State, sessionID: string): ReadonlyArray<SessionInbox.Info> =>
  state.pending[sessionID] ?? none

export const activity = (state: State, sessionID: string): Activity => state.active[sessionID] ?? "idle"

export const inputs = (state: State, sessionID: string) =>
  pending(state, sessionID).flatMap((item) => (item.type === "compaction" ? [] : [item.id]))

export const hasInput = (state: State, sessionID: string, inboxID: string) =>
  pending(state, sessionID).some((item) => item.id === inboxID && item.type !== "compaction")

export const stalled = (state: State, inboxID: string) =>
  state.outbox.has(inboxID) ? state.stalled.get(inboxID) : undefined

export const pendingStatus = (state: State, sessionID: string, inboxID: string): PendingStatus | undefined => {
  const items = pending(state, sessionID)
  const item = items.find((entry) => entry.id === inboxID && entry.type === "user")
  if (!item) return undefined
  const stall = stalled(state, inboxID)
  if (stall) return stall
  if (item.delivery === "queue") return "queued"
  const list = messages(state, sessionID)
  const boundary = list.findLastIndex((entry) => entry.type === "idle")
  const idle = list[boundary]
  if (activity(state, sessionID) === "idle")
    return idle && DateTime.isLessThanOrEqualTo(item.time.created, idle.time.created) ? "stranded" : "starting"
  return list
    .slice(boundary + 1)
    .some((entry) => entry.type === "user" && !items.some((other) => other.id === entry.id))
    ? "steering"
    : "starting"
}

export const pendingStatuses = (state: State, sessionID: string): ReadonlyMap<string, PendingStatus> =>
  new Map(
    pending(state, sessionID).flatMap((item) => {
      const status = item.type === "user" ? pendingStatus(state, sessionID, item.id) : undefined
      return status ? [[item.id, status] as const] : []
    }),
  )

export const knows = (state: State, sessionID: string, id: string) =>
  messages(state, sessionID).some((message) => message.id === id) ||
  pending(state, sessionID).some((item) => item.id === id)

export const visibleMessages = (
  list: ReadonlyArray<SessionMessage.Info>,
  inbox: ReadonlyArray<SessionInbox.Info>,
  revertMessageID?: string,
): ReadonlyArray<SessionMessage.Info> => {
  const queued = new Set(inbox.flatMap((item) => (item.type === "user" && item.delivery === "queue" ? [item.id] : [])))
  const inputs = new Set(
    inbox.flatMap((item) =>
      (item.type === "user" && item.delivery === "steer") || item.type === "synthetic" ? [item.id] : [],
    ),
  )
  if (queued.size === 0 && inputs.size === 0 && !revertMessageID) return list
  const visible = list.filter((item) => !queued.has(item.id) && (!revertMessageID || item.id < revertMessageID))
  if (inputs.size === 0) return visible
  const sink = (items: ReadonlyArray<SessionMessage.Info>) => [
    ...items.filter((item) => !inputs.has(item.id)),
    ...items.filter((item) => inputs.has(item.id)),
  ]
  const tail = visible.at(-1)
  if (tail?.type !== "idle" || tail.outcome !== "failed") return sink(visible)
  const rest = visible.slice(0, -1)
  const turn = rest.slice(rest.findLastIndex((item) => item.type === "idle") + 1)
  return turn.some((item) => inputs.has(item.id)) && !turn.some((item) => item.type === "assistant")
    ? [...sink(rest), tail]
    : sink(visible)
}

export const revertMessageID = (state: State, sessionID: string) => state.info[sessionID]?.revert?.messageID

// oxlint-disable-next-line ren/no-comments -- The files that the undo left as they are, because nobody can tell who changed them. The brain gives them with an empty patch.
export const keptFiles = (state: State, sessionID: string) =>
  (state.info[sessionID]?.revert?.files ?? []).filter((diff) => diff.patch === "").map((diff) => diff.file)

// oxlint-disable-next-line ren/no-comments -- The files that a redo cannot bring back, because the device no longer has them from before the undo. The brain gives them without a snapshot.
export const lostFiles = (state: State, sessionID: string) => {
  const revert = state.info[sessionID]?.revert
  return revert?.snapshot ? [] : (revert?.files ?? []).filter((diff) => diff.patch !== "").map((diff) => diff.file)
}

export const visible = (state: State, sessionID: string) =>
  visibleMessages(messages(state, sessionID), pending(state, sessionID), revertMessageID(state, sessionID))

export const contextTokens = (tokens: SessionMessage.TokenUsage) =>
  tokens.input + tokens.output + tokens.reasoning + tokens.cache.read + tokens.cache.write

export const contextStep = (state: State, sessionID: string) => {
  const list = messages(state, sessionID)
  const boundary = revertMessageID(state, sessionID)
  const boundaryIndex = boundary ? list.findIndex((item) => item.id === boundary) : -1
  if (boundary && boundaryIndex === -1) return
  const end = boundaryIndex === -1 ? list.length : boundaryIndex
  const compactionIndex = list.findLastIndex(
    (item, index) => item.type === "compaction" && item.status === "completed" && index < end,
  )
  return list.findLast(
    (item, index): item is SessionMessage.Assistant & { tokens: SessionMessage.TokenUsage } =>
      item.type === "assistant" && Boolean(item.tokens) && index > compactionIndex && index < end,
  )
}

export const userMessages = (state: State, sessionID: string) =>
  messages(state, sessionID).filter((item): item is SessionMessage.User => item.type === "user")

export const visibleUserMessages = (state: State, sessionID: string) => {
  const boundary = revertMessageID(state, sessionID)
  const users = userMessages(state, sessionID)
  return boundary ? users.filter((item) => item.id < boundary) : users
}

export const cost = (state: State, sessionID: string) => {
  const session = state.info[sessionID]
  if (!session) return 0
  if (session.parentID) return session.cost
  return Object.values(state.info).reduce((total, info) => total + info.cost, 0)
}

export const running = (state: State) =>
  Object.entries(state.active).flatMap(([id, activity]) => (activity === "running" ? [id] : []))

export const shells = (state: State, sessionID: string): ReadonlyArray<Shell.Info> =>
  Object.values(state.shells ?? {}).filter((shell) => shell.sessionID === sessionID)

export const shellRunning = (state: State, shellID: string) => Boolean(state.shells?.[shellID])

export const more = (state: State, sessionID: string) => Boolean(state.cursor[sessionID])

export const loadingHistory = (state: State, sessionID: string) => state.history.has(sessionID)

const asking = (record: Readonly<Record<string, ReadonlyArray<unknown>>>) =>
  Object.entries(record).flatMap(([id, items]) => (items.length > 0 ? [id] : []))

export const permissionSessions = (state: State) => asking(state.permissions)

export const formSessions = (state: State) => asking(state.forms)

// oxlint-disable-next-line ren/no-comments -- Questions whose turn stopped before an answer; an answer goes as a message that quotes them.
export const expiredForms = (state: State, sessionID: string) => state.expired[sessionID] ?? none

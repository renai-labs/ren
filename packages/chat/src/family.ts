export * as Family from "./family.js"

import type { Form } from "@ren/schema/form"
import type { Permission } from "@ren/schema/permission"
import type { SessionInfo } from "@ren/schema/session/info"
import type { SessionMessage } from "@ren/schema/session/message"
import { DateTime, Predicate } from "effect"
import { ChatState } from "./chat-state.js"
import { ToolDisplay } from "./tool-display.js"
import { ToolState } from "./tool-state.js"

export interface Task {
  readonly id: string
  readonly type: "subagent" | "shell"
  readonly label: string
  readonly started: number
  readonly sessionID: string
  readonly agent?: string
}

export interface Blocking {
  readonly type: "subagent" | "shell"
  readonly partID: string
  readonly id: string | undefined
  readonly label: string | undefined
  readonly started: number
  readonly agent?: string | undefined
}

export interface Activity {
  readonly key: string
  readonly type: "subagent" | "shell"
  readonly label: string
  readonly started: number
  readonly agent?: string | undefined
  readonly sessionID: string | undefined
  readonly id: string | undefined
  readonly blocking: boolean
}

export interface Background {
  readonly blocking: ReadonlyArray<Blocking>
  readonly tasks: ReadonlyArray<Task>
}

const string = (value: unknown) => (Predicate.isString(value) ? value : undefined)

export const tree = (state: ChatState.State, sessionID: string): ReadonlyArray<string> => {
  const children = Object.values(state.info).reduce((map, info) => {
    if (info.parentID) map.set(info.parentID, [...(map.get(info.parentID) ?? []), info.id])
    return map
  }, new Map<string, ReadonlyArray<string>>())
  const walk = (ids: ReadonlyArray<string>, at: number): ReadonlyArray<string> => {
    const id = ids[at]
    if (!id) return ids
    return walk([...ids, ...(children.get(id) ?? []).filter((child) => !ids.includes(child))], at + 1)
  }
  return walk([sessionID], 0)
}

const first = <T>(
  state: ChatState.State,
  record: Readonly<Record<string, ReadonlyArray<T>>>,
  sessionID: string,
  include: (item: T) => boolean,
) =>
  tree(state, sessionID)
    .flatMap((id) => record[id] ?? [])
    .find(include)

export const permission = (
  state: ChatState.State,
  sessionID: string,
  include: (request: Permission.Request) => boolean = () => true,
) => first(state, state.permissions, sessionID, include)

export const form = (state: ChatState.State, sessionID: string): Form.Info | undefined =>
  first(state, state.forms, sessionID, (item) => item.kind === "question" || item.kind === "websearch.provider") ??
  first(state, state.expired, sessionID, () => true)

export const isExpired = (state: ChatState.State, form: Form.Info) =>
  ChatState.expiredForms(state, form.sessionID).some((item) => item.id === form.id)

export const webSearch = (state: ChatState.State, sessionID: string) => {
  const found = form(state, sessionID)
  return found?.kind === "websearch.provider" ? found : undefined
}

export const question = (state: ChatState.State, sessionID: string) => {
  const found = form(state, sessionID)
  return found?.kind === "question" ? found : undefined
}

export const ancestors = (state: ChatState.State, sessionID: string): ReadonlyArray<string> => {
  const walk = (id: string | undefined, seen: ReadonlySet<string>): ReadonlyArray<string> =>
    id && !seen.has(id) ? [...walk(state.info[id]?.parentID, new Set([...seen, id])), id] : []
  return walk(state.info[sessionID]?.parentID, new Set([sessionID]))
}

export const childTitle = (state: ChatState.State, sessionID: string, fallback: string) => {
  const info = state.info[sessionID]
  if (!info?.parentID) return info?.title ?? ""
  const description = ChatState.messages(state, info.parentID)
    .flatMap((message) => (message.type === "assistant" ? message.content : []))
    .filter(
      (part): part is SessionMessage.Tool =>
        part.type === "tool" &&
        (part.name === "task" || part.name === "subagent") &&
        (part.state.status === "running" || part.state.status === "completed") &&
        (ToolState.metadata(part).sessionId === sessionID || ToolState.metadata(part).sessionID === sessionID),
    )
    .map((tool) => string(ToolState.input(tool).description))
    .findLast((value): value is string => Boolean(value))
  return description ?? (info.title?.replace(/\s+\(@[^)]+ subagent\)$/, "") || fallback)
}

export const taskSession = (state: ChatState.State, parentID: string, tool: SessionMessage.Tool) => {
  const metadata = ToolState.metadata(tool)
  const id = string(metadata.sessionID) ?? string(metadata.sessionId)
  if (id?.startsWith("ses_")) return id
  const description = string(ToolState.input(tool).description) ?? ""
  return Object.values(state.info)
    .filter((info) => info.parentID === parentID && (info.title ?? "").startsWith(description))
    .reduce<SessionInfo.Info | undefined>(
      (newest, info) =>
        newest && DateTime.toEpochMillis(newest.time.created) >= DateTime.toEpochMillis(info.time.created)
          ? newest
          : info,
      undefined,
    )?.id
}

const isWork = (part: SessionMessage.Content): part is SessionMessage.Tool =>
  part.type === "tool" && (part.name === "subagent" || part.name === "shell")

const started = (part: SessionMessage.Tool) => DateTime.toEpochMillis(part.time.ran ?? part.time.created)

export interface Report {
  readonly metadata: SessionMessage.SyntheticMetadata
  readonly created: DateTime.Utc
}

// oxlint-disable-next-line ren/no-comments -- The reports of ended background work. One that still waits in the inbox counts too: after a restore it waits for the next prompt.
export const reports = (state: ChatState.State, sessionID: string): ReadonlyArray<Report> =>
  [...ChatState.messages(state, sessionID), ...ChatState.pending(state, sessionID)].flatMap((item) => {
    if (item.type !== "synthetic") return []
    const metadata = "payload" in item ? item.payload.metadata : item.metadata
    return metadata?.source === "subagent" || metadata?.source === "shell"
      ? [{ metadata, created: item.time.created }]
      : []
  })

export const background = (state: ChatState.State, sessionID: string): Background => {
  const messages = ChatState.messages(state, sessionID)
  const completed = new Set(
    reports(state, sessionID).flatMap((report) =>
      (report.metadata.source === "subagent"
        ? [report.metadata.childID]
        : [report.metadata.shellID, report.metadata.jobID]
      ).filter(Predicate.isString),
    ),
  )
  const running = messages.flatMap((message) =>
    message.type === "assistant"
      ? message.content
          .filter(isWork)
          .filter((part) => part.state.status === "completed" && ToolState.metadata(part).status === "running")
      : [],
  )
  const subagents = running.flatMap((part): ReadonlyArray<Task> => {
    if (part.name !== "subagent") return []
    const id = string(ToolState.metadata(part).sessionID)
    if (!id || completed.has(id)) return []
    const input = ToolState.input(part)
    const agent = string(input.agent)
    return [
      {
        id,
        type: "subagent",
        label: string(input.description) ?? id,
        started: started(part),
        sessionID: id,
        ...(agent && { agent }),
      },
    ]
  })
  const shells = running.flatMap((part): ReadonlyArray<Task> => {
    if (part.name !== "shell") return []
    const id = string(ToolState.metadata(part).shellID) ?? part.id
    if (completed.has(part.id) || completed.has(id)) return []
    return [
      { id, type: "shell", label: string(ToolState.input(part).command) ?? part.id, started: started(part), sessionID },
    ]
  })
  const latest = messages.findLast((message) => message.type === "assistant" && !message.time.completed)
  const blocking =
    latest?.type === "assistant"
      ? latest.content
          .filter(isWork)
          .filter((part) => part.state.status === "running")
          .map((part): Blocking => {
            const metadata = ToolState.metadata(part)
            const input = ToolState.input(part)
            return {
              type: part.name === "shell" ? "shell" : "subagent",
              partID: part.id,
              id: part.name === "shell" ? string(metadata.shellID) : taskSession(state, sessionID, part),
              label: string(part.name === "shell" ? input.command : input.description),
              started: started(part),
              agent: string(input.agent),
            }
          })
      : []
  const active = Object.values(state.info).flatMap((info): ReadonlyArray<Task> => {
    if (info.parentID !== sessionID || ChatState.activity(state, info.id) === "idle") return []
    if (
      blocking.some(
        (item) =>
          item.type === "subagent" && (item.id === info.id || (Boolean(item.label) && info.title === item.label)),
      )
    )
      return []
    return [
      {
        id: info.id,
        type: "subagent",
        label: info.title ?? info.id,
        started: DateTime.toEpochMillis(info.time.created),
        sessionID: info.id,
      },
    ]
  })
  const live = ChatState.shells(state, sessionID).flatMap((shell): ReadonlyArray<Task> => {
    if (shell.status !== "running") return []
    if (
      blocking.some(
        (item) =>
          item.type === "shell" && (item.id === shell.id || (Boolean(item.label) && shell.command === item.label)),
      )
    )
      return []
    return [
      { id: shell.id, type: "shell", label: shell.command, started: shell.time.started, sessionID: shell.sessionID },
    ]
  })
  return {
    blocking,
    tasks: [
      ...[...subagents, ...active, ...shells, ...live]
        .reduce((tasks, task) => tasks.set(task.id, { ...tasks.get(task.id), ...task }), new Map<string, Task>())
        .values(),
    ],
  }
}

export const activity = (state: ChatState.State, sessionID: string): ReadonlyArray<Activity> => {
  const work = background(state, sessionID)
  const live = ChatState.shells(state, sessionID).filter((shell) => shell.status === "running")
  const found = (item: Blocking) =>
    item.id ?? (item.type === "shell" ? live.find((shell) => shell.command === item.label)?.id : undefined)
  return [
    ...work.blocking.map((item): Activity => ({
      key: item.partID,
      type: item.type,
      label: item.label ?? "",
      started: item.started,
      sessionID: found(item) && (item.type === "shell" ? sessionID : found(item)),
      id: found(item),
      blocking: true,
      agent: item.agent,
    })),
    ...work.tasks.map((task): Activity => ({
      key: task.id,
      type: task.type,
      label: task.label,
      started: task.started,
      sessionID: task.sessionID,
      id: task.id,
      blocking: false,
      agent: task.agent,
    })),
  ]
}

export const counts = (items: ReadonlyArray<Pick<Activity, "type">>) => ({
  subagents: items.filter((item) => item.type === "subagent").length,
  shells: items.filter((item) => item.type === "shell").length,
})

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`

export const summary = (items: ReadonlyArray<Pick<Activity, "type">>) => {
  const total = counts(items)
  return [total.subagents > 0 && plural(total.subagents, "subagent"), total.shells > 0 && plural(total.shells, "shell")]
    .filter(Boolean)
    .join(" · ")
}

export const stoppable = (item: Activity) => Boolean(item.id) && Boolean(item.sessionID)

export const agentName = (agent: string) => agent.slice(0, 1).toUpperCase() + agent.slice(1)

export type Attention = "asking" | "running" | "idle"

export const attention = (state: ChatState.State, sessionID: string): Attention => {
  if (permission(state, sessionID) ?? form(state, sessionID)) return "asking"
  const ids = tree(state, sessionID)
  const working = ids.some(
    (id) =>
      ChatState.activity(state, id) === "running" ||
      ChatState.pending(state, id).some((item) => item.type !== "synthetic"),
  )
  return working ? "running" : "idle"
}

export type SubagentStatus = "delegating" | "running" | "completed" | "failed" | "denied"

export interface Subagent {
  readonly child: string | undefined
  readonly title: string
  readonly description: string | undefined
  readonly status: SubagentStatus
  readonly background: boolean
  readonly needsInput: boolean
  readonly tools: number
  readonly activity?: string
  readonly retry?: string
}

const denial = /^(Subagent|Permission) denied\b/

const subagentStatus = (tool: SessionMessage.Tool, options: { readonly running: boolean }): SubagentStatus => {
  if (tool.state.status === "streaming") return "delegating"
  if (tool.state.status === "running" || options.running) return "running"
  if (tool.state.status === "error" && denial.test(tool.state.error.message)) return "denied"
  return ToolState.failed(tool) ? "failed" : "completed"
}

const isAssistant = (message: SessionMessage.Info): message is SessionMessage.Assistant => message.type === "assistant"

const retrying = (state: ChatState.State, sessionID: string | undefined, status: SubagentStatus) => {
  const latest =
    sessionID && status === "running" ? ChatState.messages(state, sessionID).findLast(isAssistant) : undefined
  return latest && !latest.time.completed ? latest.retry?.error.message : undefined
}

const toolsOf = (state: ChatState.State, sessionID: string | undefined) =>
  sessionID
    ? ChatState.messages(state, sessionID).flatMap((message) =>
        message.type === "assistant"
          ? message.content.filter((content): content is SessionMessage.Tool => content.type === "tool")
          : [],
      )
    : []

export const subagent = (state: ChatState.State, parentID: string, tool: SessionMessage.Tool): Subagent => {
  const child = taskSession(state, parentID, tool)
  const input = ToolState.input(tool)
  const agent = string(input.agent) ?? string(input.subagent_type)
  const background = tool.state.status === "completed" && ToolState.metadata(tool).status === "running"
  const status = subagentStatus(tool, {
    running: child ? ChatState.activity(state, child) === "running" : background,
  })
  const tools = toolsOf(state, child)
  const current = status === "running" ? tools.findLast((item) => item.state.status !== "streaming") : undefined
  const retry = retrying(state, child, status)
  return {
    child,
    title: agent ? agentName(agent) : "Subagent",
    description: string(input.description) ?? child,
    status,
    background,
    needsInput: child ? Boolean(permission(state, child) ?? form(state, child)) : false,
    tools: tools.length,
    ...(current && { activity: [ToolDisplay.name(current), ToolDisplay.subtitle(current)].filter(Boolean).join(" ") }),
    ...(retry && { retry }),
  }
}

export const subagentTitle = (card: Subagent) => {
  if (card.needsInput) return "Needs your input"
  if (card.status === "failed") return "Failed to delegate"
  if (card.background) return card.status === "running" ? "Running in background" : "Ran in background"
  return card.status === "running" || card.status === "delegating" ? "Delegating" : "Delegated"
}

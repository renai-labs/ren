export * as LostJob from "./lost-job.js"

import type { SessionInbox } from "@opencode/schema/session-inbox"
import type { SessionMessage } from "@opencode/schema/session-message"
import { Predicate } from "effect"

interface Job {
  readonly id: string
  readonly source: string
  readonly name: string
}

type Metadata = Readonly<Record<string, unknown>> | undefined

const text = (value: unknown) => (Predicate.isString(value) ? value : undefined)

// oxlint-disable-next-line ren/no-comments -- For each tool that starts background work: where its result has the job's ID, and where the job's name is.
const tools: Readonly<
  Partial<
    Record<
      string,
      (
        metadata: Record<string, unknown>,
        input: Record<string, unknown>,
      ) => { readonly id: unknown; readonly name: unknown }
    >
  >
> = {
  shell: (metadata, input) => ({ id: metadata.status === "running" && metadata.shellID, name: input.command }),
  subagent: (metadata, input) => ({
    id: metadata.status === "running" && metadata.sessionID,
    name: input.description,
  }),
  generate_image: (metadata) => ({ id: metadata.jobID, name: metadata.path }),
}

const record = (value: unknown) => (Predicate.isObject(value) ? value : {})

const startedBy = (tool: unknown, input: unknown, metadata: unknown): Job | undefined => {
  const source = text(tool) ?? ""
  const found = tools[source]?.(record(metadata), record(input))
  const id = text(found?.id)
  return id ? { id, source, name: text(found?.name) ?? id } : undefined
}

const startedIn = (message: SessionMessage.Assistant) =>
  message.content.flatMap((part) => {
    if (part.type !== "tool" || part.state.status !== "completed") return []
    const metadata = part.state.metadata
    // oxlint-disable-next-line ren/no-comments -- A Code Mode script's calls are in the metadata of its `execute` call.
    const calls = Array.isArray(metadata?.toolCalls) ? metadata.toolCalls.filter(Predicate.isObject) : []
    return [
      startedBy(part.name, part.state.input, metadata),
      ...calls.map((call) => startedBy(call.tool, call.input, call.metadata)),
    ].filter(Predicate.isNotUndefined)
  })

const reportedBy = (metadata: Metadata) =>
  text(metadata?.source === "subagent" ? metadata.childID : (metadata?.jobID ?? metadata?.shellID))

// oxlint-disable-next-line ren/no-comments -- The background work a chat started and has no report of. A subagent that got more work after its report is started again.
const unreported = (messages: ReadonlyArray<SessionMessage.Info>, inbox: ReadonlyArray<SessionInbox.Item>) => {
  const jobs = new Map<string, Job>()
  const end = (metadata: Metadata) => jobs.delete(reportedBy(metadata) ?? "")
  for (const message of messages) {
    if (message.type === "synthetic") end(message.metadata)
    if (message.type === "assistant")
      for (const job of startedIn(message)) {
        jobs.delete(job.id)
        jobs.set(job.id, job)
      }
  }
  for (const item of inbox) if (item.type === "synthetic") end(item.payload.metadata)
  return [...jobs.values()]
}

const subjectOf = (job: Job) => {
  if (job.source === "shell") return `The background command \`${job.name}\``
  if (job.source === "subagent") return `The subagent “${job.name}”`
  return `The image for ${job.name}`
}

// oxlint-disable-next-line ren/no-comments -- What a restored chat is told about each job lost with its machine. The metadata and a command's description are those of OpenCode's own report, because clients end the work they show as running when they read them.
export const notices = (messages: ReadonlyArray<SessionMessage.Info>, inbox: ReadonlyArray<SessionInbox.Item>) =>
  unreported(messages, inbox).map((job) => {
    const told = `${subjectOf(job)} was interrupted when the chat’s machine was updated or replaced. Its outcome is unknown: it may have finished or changed something outside the chat. Check before retrying it.`
    return {
      text: told,
      description: job.source === "shell" ? job.name : told,
      metadata: {
        source: job.source,
        ...(job.source === "subagent" ? { childID: job.id } : { jobID: job.id }),
        state: "interrupted",
      },
    }
  })

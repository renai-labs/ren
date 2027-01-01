export * as LostJob from "./lost-job.js"

import type { SessionInbox } from "@opencode/schema/session-inbox"
import type { SessionMessage } from "@opencode/schema/session-message"
import { Predicate } from "effect"

export interface Job {
  readonly id: string
  readonly source: string
  readonly name: string
  readonly metadata: unknown
}

type Fields = Readonly<Record<string, unknown>>

const text = (value: unknown) => (Predicate.isString(value) ? value : undefined)

const fields = (value: unknown): Fields => (Predicate.isObject(value) ? value : {})

const media: Readonly<Record<string, string>> = { generate_image: "image", generate_video: "video" }

const describe = (tool: string, input: Fields, metadata: Fields) => {
  const isRunning = metadata.status === "running"
  if (tool === "shell" && isRunning) return { id: metadata.shellID, name: input.command }
  if (tool === "subagent" && isRunning) return { id: metadata.sessionID, name: input.description }
  return Object.hasOwn(media, tool) ? { id: metadata.jobID, name: metadata.path } : undefined
}

const startedBy = (tool: unknown, input: unknown, metadata: unknown): Job | undefined => {
  const source = text(tool) ?? ""
  const job = describe(source, fields(input), fields(metadata))
  const id = text(job?.id)
  return id ? { id, source, name: text(job?.name) ?? id, metadata } : undefined
}

const startedIn = (message: SessionMessage.Assistant) =>
  message.content.flatMap((part) => {
    if (part.type !== "tool" || part.state.status !== "completed") return []
    const metadata = part.state.metadata
    const calls = Array.isArray(metadata?.toolCalls) ? metadata.toolCalls.filter(Predicate.isObject) : []
    return [
      startedBy(part.name, part.state.input, metadata),
      ...calls.map((call) => startedBy(call.tool, call.input, call.metadata)),
    ].filter(Predicate.isNotUndefined)
  })

const reportedBy = (metadata: Fields | undefined) =>
  text(metadata?.source === "subagent" ? metadata.childID : (metadata?.jobID ?? metadata?.shellID))

export const unreported = (messages: ReadonlyArray<SessionMessage.Info>, inbox: ReadonlyArray<SessionInbox.Item>) => {
  const jobs = new Map<string, Job>()
  const end = (metadata: Fields | undefined) => jobs.delete(reportedBy(metadata) ?? "")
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
  return `The ${media[job.source]} for ${job.name}`
}

// oxlint-disable-next-line ren/no-comments -- Clients read this metadata to end the job they show as running.
export const notice = (job: Job) => {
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
}

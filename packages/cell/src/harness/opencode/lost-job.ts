export * as LostJob from "./lost-job.js"

import type { Sync } from "@ren/schema/sync"

const subjectOf = (job: Sync.OpenCodeJobRow) => {
  if (job.kind === "shell") return `The background command \`${job.title ?? job.id}\``
  if (job.kind === "subagent") return `The subagent “${job.title ?? job.id}”`
  return `The background ${job.kind} job${job.title ? ` for ${job.title}` : ""}`
}

const endOf = (job: Sync.OpenCodeJobRow) => {
  if (job.status === "running")
    return {
      state: "interrupted",
      text: "was interrupted when the chat moved to a new machine. Its outcome is unknown: it may have finished or changed something outside the chat. Check before retrying it.",
    }
  if (job.status === "completed")
    return { state: job.status, text: "finished before the chat moved to a new machine.", result: job.output }
  if (job.status === "error")
    return { state: job.status, text: "failed before the chat moved to a new machine.", result: job.error }
  return { state: job.status, text: "was cancelled before the chat moved to a new machine." }
}

// oxlint-disable-next-line ren/no-comments -- The metadata and a command's description are those of OpenCode's own report for the job's kind, because clients end the work they show as running when they read them.
export const notice = (job: Sync.OpenCodeJobRow) => {
  const end = endOf(job)
  const summary = `${subjectOf(job)} ${end.text}`
  return {
    text: end.result ? `${summary}\n\n${end.result}` : summary,
    description: job.kind === "shell" ? (job.title ?? job.id) : summary,
    metadata: {
      source: job.kind,
      jobID: job.id,
      ...(job.child_session_id && { childID: job.child_session_id }),
      state: end.state,
    },
  }
}

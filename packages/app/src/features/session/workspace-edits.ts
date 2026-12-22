import { FileDiff, InlineCodeKind, PatchFiles, ToolDisplay } from "@ren/chat"
import type { SessionMessage } from "@ren/schema/session/message"
import { Function } from "effect"
import { assistantContent } from "./chat-view.js"

export type Change = Omit<PatchFiles.Group, "type"> & { readonly status: FileDiff.Status }

export const workspacePath = InlineCodeKind.relativePath

export const diffProps = (view: FileDiff.View) => ({
  additions: view.additions,
  deletions: view.deletions,
  source: view.diff.partial
    ? { kind: "patch" as const, patch: view.diff.patch ?? "" }
    : {
        kind: "contents" as const,
        before: FileDiff.text(view, "deletions"),
        after: FileDiff.text(view, "additions"),
        cacheKey: view.diff.cacheKey,
      },
})

export const completedTools = Function.memoize((messages: ReadonlyArray<SessionMessage.Info>) =>
  messages
    .flatMap(assistantContent)
    .filter(
      (content): content is SessionMessage.Tool & { state: SessionMessage.ToolCompleted } =>
        content.type === "tool" && content.state.status === "completed",
    ),
)

export const toolChanges = (tool: SessionMessage.Tool) =>
  PatchFiles.isFileChange(tool) && ToolDisplay.status(tool) === "completed"
    ? PatchFiles.patchFiles(PatchFiles.toolFiles(tool))
    : []

export function totals(files: ReadonlyArray<Pick<Change, "additions" | "deletions">>) {
  return {
    additions: files.reduce((total, file) => total + file.additions, 0),
    deletions: files.reduce((total, file) => total + file.deletions, 0),
  }
}

export function changeSummary(files: ReadonlyArray<Pick<Change, "additions" | "deletions">>) {
  const { additions, deletions } = totals(files)
  return `+${additions} −${deletions}`
}

export const editsOf = Function.memoize((messages: readonly SessionMessage.Info[]) => {
  const tools = completedTools(messages)
  const edits = tools.filter(PatchFiles.isFileChange)
  return {
    version: tools.length,
    paths: edits.flatMap(PatchFiles.toolPaths).map(workspacePath),
    changes: () =>
      PatchFiles.groups(edits, { path: workspacePath }).map(({ path, views, additions, deletions }) => ({
        path,
        views,
        additions,
        deletions,
        status: FileDiff.mergedStatus(views),
      })),
  }
})

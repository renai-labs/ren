import { ChatReact } from "@ren/chat/react"
import type { Session } from "@ren/schema/session"
import type { SessionMessage } from "@ren/schema/session/message"
import { AsyncResult } from "effect/reactivity"
import { editsOf } from "./workspace-edits.js"
import { WorkspaceProject } from "./workspace-project.js"

export function useChangedFiles(
  root: Session.ID,
  input: { readonly messages: ReadonlyArray<SessionMessage.Info>; readonly projects: WorkspaceProject.Projects },
) {
  const path = WorkspaceProject.vcsPath(input.projects)
  const vcs = ChatReact.useVcs({ root, path })
  const diff = ChatReact.useVcsDiff({ root, mode: "working", path })
  const isRepository = AsyncResult.isSuccess(vcs.result) && Boolean(vcs.result.value.provider)
  if (!isRepository) return editsOf(input.messages).length
  return AsyncResult.isSuccess(diff.result) ? diff.result.value.length : 0
}

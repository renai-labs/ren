export * as WorkspaceProject from "./workspace-project.js"

import { useState } from "react"
import { ChatReact } from "@ren/chat/react"
import type { Session } from "@ren/schema/session"
import type { SessionMessage } from "@ren/schema/session/message"
import { AsyncResult } from "effect/reactivity"
import { ancestorsOf } from "@ren/ui/file-tree"
import { expand } from "../../lib/use-workspace-files.js"
import { editsOf } from "./workspace-edits.js"
import type { ChatWorkspace } from "../../lib/chat-workspace.js"

export type Projects = ReturnType<typeof useProjects>["projects"]

export interface Chat {
  readonly root: Session.ID
  readonly messages: ReadonlyArray<SessionMessage.Info>
}

export type Scope = Chat & { readonly projects: Projects }

export const projectName = (path: string) => path.replace(/\/$/u, "") || "Chat folder"

export function useProjects(chat: Chat, saved: ChatWorkspace.Panel) {
  const [chosen, setChosen] = useState(saved.chosen)
  const [expanded, setExpanded] = useState(saved.expanded)
  const vcs = ChatReact.useVcsProjects(chat.root)
  const list = AsyncResult.isSuccess(vcs.result) ? vcs.result.value : []
  const current = () => {
    if (chosen && "project" in chosen && (!chosen.project || list.some((each) => each.path === chosen.project)))
      return chosen.project
    const file = chosen && "file" in chosen ? chosen.file : editsOf(chat.messages).paths.at(-1)
    if (file === undefined) return list.length === 1 ? (list[0]?.path ?? "") : ""
    return list.reduce((best, { path }) => (path.length > best.length && file.startsWith(path) ? path : best), "")
  }
  const expansion = { expanded, setExpanded }
  const projects = {
    list,
    current: current(),
    choose: (project: string) => setChosen({ project }),
    reveal: (file: string) => {
      setChosen({ file })
      expand(expansion, ancestorsOf(file))
    },
    refresh: vcs.refresh,
  }
  return { projects, expansion, chosen }
}

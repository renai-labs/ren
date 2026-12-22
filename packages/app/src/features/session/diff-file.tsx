import type { ComponentProps } from "react"
import type { FileDiff } from "@ren/chat"
import { FileDiffView } from "@ren/ui/file-diff"
import { Theme } from "../../components/theme.js"
import { WorkspaceFileChip } from "./file-chip.js"
import { diffProps, workspacePath } from "./workspace-edits.js"

type DiffProps = Pick<ComponentProps<typeof FileDiffView>, "action">

export function DiffFile({ view, ...props }: DiffProps & { view: FileDiff.View }) {
  const theme = Theme.useTheme().preference
  const path = workspacePath(view.file)
  return (
    <FileDiffView
      {...props}
      {...diffProps(view)}
      path={path}
      status={view.status}
      lines={view.diff.hunks.flatMap((hunk) => hunk.lines)}
      theme={theme}
      title={
        path.startsWith("/") || view.status === "deleted" ? undefined : (
          <WorkspaceFileChip path={path}>{path.split("/").at(-1)}</WorkspaceFileChip>
        )
      }
    />
  )
}

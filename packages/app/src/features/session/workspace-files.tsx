import type { ComponentProps } from "react"
import { useNavigate } from "@tanstack/react-router"
import { ChatReact } from "@ren/chat/react"
import { FileBrowser, OpenFile, type Browse, type BrowserActions } from "../../components/file-browser.js"
import { DriveFileView } from "../../components/file-preview/drive-file-view.js"
import { useRevalidate } from "../../lib/use-refresh-on.js"
import { useWorkspaceFiles, type Expansion } from "../../lib/use-workspace-files.js"
import { editsOf } from "./workspace-edits.js"
import type { ChatWorkspace } from "../../lib/chat-workspace.js"
import { ProjectPicker } from "./project-picker.js"
import type { WorkspaceProject } from "./workspace-project.js"

function ChatFile({
  edits,
  ...file
}: Omit<ComponentProps<typeof OpenFile>, "read"> & { edits: number; browse: Browse }) {
  const read = ChatReact.useFile({ root: file.browse.root, path: file.tab.path })
  useRevalidate(edits, read)
  return <OpenFile {...file} read={read} />
}

export function FilesTab(
  props: WorkspaceProject.Scope &
    BrowserActions & {
      expansion: Expansion
      file: ChatWorkspace.FileTarget | undefined
      onClose: () => void
    },
) {
  const { file, projects, root, onOpen, onMention } = props
  const edited = editsOf(props.messages).paths
  const tree = useWorkspaceFiles(props, edited)
  const navigate = useNavigate()
  const drive = file?.drive
  return (
    <FileBrowser
      {...props}
      tree={tree}
      header={<ProjectPicker projects={projects} />}
      current={drive ? undefined : file?.path}
      open={file !== undefined}
      empty="Open a file from this chat’s environment to read it here."
    >
      {file && drive ? (
        <DriveFileView
          key={file.path}
          space={drive.spaceId}
          file={drive.file}
          onClose={props.onClose}
          onFolder={(folder) => void navigate({ to: "/drive", search: { space: drive.spaceId, folder } })}
        />
      ) : null}
      {file && !drive ? (
        <ChatFile
          key={file.path}
          tab={file}
          edits={edited.filter((path) => path === file.path).length}
          browse={{ root, onOpen: (path) => onOpen(path, { pin: false }) }}
          onFolder={tree.reveal}
          onMention={onMention}
        />
      ) : null}
    </FileBrowser>
  )
}

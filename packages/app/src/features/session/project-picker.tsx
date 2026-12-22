import { IconChevronDown, IconFolder, IconGitBranch } from "@tabler/icons-react"
import { Dropdown, DropdownChoices } from "@ren/ui/dropdown-menu"
import { Workspace } from "../../components/workspace-pending.js"
import { WorkspaceProject } from "./workspace-project.js"

export function ProjectPicker({ projects }: { projects: WorkspaceProject.Projects }) {
  const options: typeof projects.list = [{ path: "" }, ...projects.list.filter((project) => project.path)]
  if (options.length === 1) return null
  const name = WorkspaceProject.projectName(projects.current)
  const choices = options.map(({ path, branch }) => ({
    value: path,
    icon: path ? IconGitBranch : IconFolder,
    label: (
      <>
        <span className="min-w-0 flex-1 truncate">{WorkspaceProject.projectName(path)}</span>
        {branch ? (
          <span className="max-w-24 shrink-0 truncate font-mono text-xs text-muted-foreground">{branch}</span>
        ) : null}
      </>
    ),
  }))
  return (
    <Dropdown
      trigger={Workspace.action(`Project: ${name}`, {
        size: "sm",
        className: "-ml-1.5 min-w-0 justify-start gap-1 px-1.5 font-normal",
      })}
      label={
        <>
          <span className="truncate">{name}</span>
          <IconChevronDown data-icon="inline-end" />
        </>
      }
      className="w-64"
    >
      <DropdownChoices
        heading="Projects"
        value={projects.current}
        onChange={projects.choose}
        item={{ closeOnClick: false }}
        choices={choices}
      />
    </Dropdown>
  )
}

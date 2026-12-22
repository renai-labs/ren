import { iconSeed } from "../../components/default-icon.js"
import { useState } from "react"
import type { ArtifactInfo } from "@ren/client"
import { Artifacts } from "@ren/client/react"
import { Search } from "@ren/schema/search"
import { Badge } from "@ren/ui/badge"
import { Button } from "@ren/ui/button"
import { Dropdown, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel } from "@ren/ui/dropdown-menu"
import { FieldGroup } from "@ren/ui/field"
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupText } from "@ren/ui/input-group"
import { toast } from "@ren/ui/sonner"
import { Spinner } from "@ren/ui/spinner"
import { formatDate } from "@ren/ui/time"
import {
  IconArchive,
  IconBrowser,
  IconChevronDown,
  IconCopy,
  IconEdit,
  IconExternalLink,
  IconLink,
  IconLinkOff,
  IconPencil,
  IconPlus,
} from "@tabler/icons-react"
import { useQuery } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import { cn } from "cn"
import { InputField, TextField } from "../../components/action-form.js"
import { FileListing, FileRow } from "../../components/file-table.js"
import { spaceOptions } from "../../components/filter-menu.js"
import { OpenForm } from "../../components/form-dialog-content.js"
import { MenuSearch } from "../../components/menu-search.js"
import { PageActions, PageTools } from "../../components/page.js"
import { Picker } from "../../components/picker.js"
import { RowMenu } from "../../components/row-menu.js"
import { ToolbarSearch } from "../../components/toolbar-search.js"
import { WorkspaceEmpty } from "../../components/workspace-pending.js"
import { DriveSearch } from "../../lib/drive-search.js"
import { errorMessage, reportFailure } from "../../lib/errors.js"
import { RouterContext } from "../../lib/router-context.js"
import { useCopyLink } from "../../lib/use-copy.js"
import { applyToRows, RowSelection } from "../../components/row-selection.js"
import { useSpaces } from "../../lib/use-spaces.js"
import { Platform } from "../../platform/platform.js"
import { DriveFrame } from "./drive-views.js"

const byTitle = (items: ArtifactInfo[]) =>
  items.toSorted((a, b) => a.title.localeCompare(b.title) || a.createdAt.localeCompare(b.createdAt))

const target =
  "h-auto min-w-0 shrink cursor-pointer justify-start rounded-sm border-0 p-0 font-normal hover:no-underline active:not-aria-[haspopup]:scale-none"

const empty = (
  <WorkspaceEmpty icon={<IconBrowser />} title="No artifacts yet" page>
    Use Build with Ren to create a site or app. Once published, it appears here with a link you can share.
  </WorkspaceEmpty>
)

function Build({ space }: { space: string | undefined }) {
  const spaces = useSpaces()
  const navigate = useNavigate()
  const joined = Picker.useFilter(spaceOptions(spaces.joined), (space) => [space.label])
  const build = (spaceId: string) => void navigate({ to: "/", search: { spaceId, prompt: "Build an artifact: " } })
  const button = (
    <Button onClick={space ? () => build(space) : undefined}>
      <IconPlus data-icon="inline-start" />
      Build with Ren
      {space ? null : <IconChevronDown data-icon="inline-end" />}
    </Button>
  )
  if (space) return button
  return (
    <Dropdown root={{ onOpenChange: joined.onOpenChange }} trigger={button} align="end" className="w-64">
      {spaces.joined.length > 6 ? <MenuSearch {...joined.input} placeholder="Find a space" /> : null}
      <DropdownMenuGroup>
        <DropdownMenuLabel>Start a chat in</DropdownMenuLabel>
        {joined.shown.length === 0 ? <div className="px-2 py-1.5 text-sm text-muted-foreground">No spaces</div> : null}
        {joined.shown.map((each) => (
          <DropdownMenuItem key={each.value} onClick={() => build(each.value)}>
            <each.icon />
            <span className="truncate">{each.label}</span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuGroup>
    </Dropdown>
  )
}

const tones = ["text-chart-1", "text-chart-2", "text-chart-3", "text-chart-4", "text-chart-6"] as const

function ArtifactThumbnail(props: { artifact: ArtifactInfo }) {
  const seed = iconSeed(props.artifact.id)
  const tone = tones[seed % tones.length] ?? tones[0]
  return (
    <div
      aria-hidden
      data-slot="artifact-thumbnail"
      className={cn(
        "relative aspect-16/10 w-7 shrink-0 overflow-hidden rounded-sm border bg-current/12",
        tone,
        props.artifact.url === null && "grayscale",
      )}
    >
      <div className="absolute inset-x-[10%] top-[16%] -bottom-px flex flex-col gap-1 overflow-hidden rounded-t-sm bg-card p-1.5 shadow-sm ring-1 ring-foreground/5">
        <span className="h-1 w-1/2 rounded-full bg-current" />
        <span className="h-0.5 w-3/4 rounded-full bg-muted-foreground/25" />
        <span className="flex-1 rounded-xs bg-current/12" />
      </div>
    </div>
  )
}

function RenameDialog(props: { artifact: ArtifactInfo; onClose: () => void }) {
  const update = RouterContext.useAction((api) => api.artifact.update)
  const artifact = props.artifact
  const problem = update.isError ? errorMessage(update.error) : undefined
  const linkChanged = update.variables?.name !== undefined
  const domain = Artifacts.host(artifact.url)?.split(".").slice(1).join(".")
  return (
    <OpenForm
      onClose={props.onClose}
      title="Rename artifact"
      description="Changing the link stops the old one at once."
      submit="Save"
      pending={update.isPending}
      onSubmit={(_, read) => {
        const title = read("title")
        const name = read("name").toLowerCase()
        const changes = {
          ...(title === artifact.title ? {} : { title }),
          ...(name === (artifact.name ?? "") ? {} : { name }),
        }
        if (Object.keys(changes).length === 0) return props.onClose()
        const onSuccess = (renamed: ArtifactInfo) => {
          props.onClose()
          toast.success(`“${renamed.title}” saved`, { description: renamed.url ?? undefined })
        }
        update.mutate({ id: artifact.id, ...changes }, { onSuccess })
      }}
    >
      <FieldGroup onChange={update.isError ? update.reset : undefined}>
        <InputField
          label="Title"
          id="artifact-title"
          name="title"
          required
          autoComplete="off"
          defaultValue={artifact.title}
          error={linkChanged ? undefined : problem}
        />
        <TextField
          id="artifact-name"
          label="Link"
          hint="Lowercase letters, digits and hyphens. Unique across Ren."
          error={linkChanged ? problem : undefined}
        >
          {(control) => (
            <InputGroup>
              <InputGroupAddon>
                <InputGroupText>https://</InputGroupText>
              </InputGroupAddon>
              <InputGroupInput
                {...control}
                name="name"
                required={Boolean(artifact.name)}
                autoComplete="off"
                spellCheck={false}
                defaultValue={artifact.name ?? ""}
                placeholder="pricing-calculator"
                className={domain ? "pr-0.5" : undefined}
              />
              {domain ? (
                <InputGroupAddon align="inline-end">
                  <InputGroupText>.{domain}</InputGroupText>
                </InputGroupAddon>
              ) : null}
            </InputGroup>
          )}
        </TextField>
      </FieldGroup>
    </OpenForm>
  )
}

function ServingBadge(props: { artifact: ArtifactInfo }) {
  const updating = props.artifact.pendingDeploymentId !== null
  if (!updating && props.artifact.url !== null) return null
  const Icon = updating ? Spinner : IconLinkOff
  return (
    <Badge variant="secondary" className="h-6">
      <Icon data-icon="inline-start" />
      {updating ? "Updating" : "Not served"}
    </Badge>
  )
}

function useArtifactMenu(artifact: ArtifactInfo) {
  const platform = Platform.usePlatform()
  const navigate = useNavigate()
  const archive = RouterContext.useAction((api) => api.artifact.archive)
  const clipboard = useCopyLink()
  const [renaming, setRenaming] = useState(false)
  const url = artifact.url
  const open = url === null ? undefined : () => platform.openExternal(url)
  const copy = url !== null && clipboard ? () => clipboard(url) : undefined
  const edit = () =>
    void navigate({
      to: "/",
      search: {
        spaceId: artifact.spaceId,
        artifact: artifact.id,
        artifactName: artifact.title,
        prompt: `Edit @${artifact.title}`,
      },
    })
  const menu = (
    <>
      <RowMenu
        label={`${artifact.title} actions`}
        className="flex text-muted-foreground"
        items={[
          { label: "Edit with Ren", icon: IconPencil, onSelect: edit },
          ...(open ? [{ label: "Open", icon: IconExternalLink, onSelect: open }] : []),
          ...(copy ? [{ label: "Copy link", icon: IconLink, onSelect: copy }] : []),
          { label: "Rename…", icon: IconEdit, onSelect: () => setRenaming(true) },
          {
            label: "Archive",
            icon: IconArchive,
            onSelect: () =>
              archive
                .mutateAsync({ id: artifact.id })
                .then(
                  () => toast.success(`“${artifact.title}” archived`),
                  reportFailure("Could not archive the artifact"),
                ),
            confirm: {
              title: `Archive “${artifact.title}”?`,
              description:
                "Its link stops working for everyone who has it, and it leaves Artifacts. Ren keeps its source and data.",
              action: "Archive",
            },
          },
        ]}
      />
      {renaming ? <RenameDialog artifact={artifact} onClose={() => setRenaming(false)} /> : null}
    </>
  )
  return { open, copy, menu }
}

function ArtifactRow({ artifact, spaceName }: { artifact: ArtifactInfo; spaceName: string | undefined }) {
  const row = useArtifactMenu(artifact)
  const host = Artifacts.host(artifact.url)
  const name = (
    <>
      <ArtifactThumbnail artifact={artifact} />
      <span className="min-w-0 truncate">{artifact.title}</span>
    </>
  )
  return (
    <FileRow
      className="cursor-default"
      select={{ id: artifact.id, name: artifact.title }}
      menu={row.menu}
      badge={<ServingBadge artifact={artifact} />}
      name={
        row.open ? (
          <Button
            variant="link"
            onClick={row.open}
            className={cn(target, "gap-3 text-left text-foreground hover:[&>span]:underline")}
          >
            {name}
          </Button>
        ) : (
          <span className="flex min-w-0 items-center gap-3">{name}</span>
        )
      }
      cells={[
        row.copy && host !== undefined ? (
          <Button
            key="link"
            variant="link"
            aria-label={`Copy ${host}`}
            onClick={row.copy}
            className={cn(target, "max-w-full gap-1.5 text-muted-foreground hover:text-foreground")}
          >
            <span className="truncate">{host}</span>
            <IconCopy className="opacity-0 transition-opacity duration-150 group-hover/button:opacity-100 group-focus-visible/button:opacity-100" />
          </Button>
        ) : (
          (host ?? "No link")
        ),
        ...(spaceName === undefined ? [] : [spaceName]),
        formatDate(artifact.updatedAt),
      ]}
    />
  )
}

function ArtifactList(props: { space: string | undefined }) {
  const { client, api } = RouterContext.useRouterContext()
  const write = RouterContext.useWrite()
  const artifacts = useQuery({ ...Artifacts.allOptions(client, props.space), select: byTitle })
  const spaces = useSpaces()
  const filter = Picker.useFilter(artifacts.data ?? [], (artifact) => [
    artifact.title,
    Artifacts.host(artifact.url),
    spaces.spaceName(artifact.spaceId),
  ])
  return (
    <>
      <PageTools>
        <ToolbarSearch label="Search artifacts" {...filter.input} />
      </PageTools>
      <PageActions>
        <Build space={props.space} />
      </PageActions>
      <RowSelection
        label="artifacts"
        name={(artifact) => artifact.title}
        rows={filter.shown}
        id={(artifact) => artifact.id}
        copy={{ "Copy links": (artifact) => artifact.url, "Copy names": (artifact) => artifact.title }}
        remove={{
          action: "Archive",
          description: "Their links stop working for everyone. Ren keeps the source and data.",
          run: (rows) => applyToRows(rows, (row) => write(api.artifact.archive, { id: row.id }), "Artifacts archived"),
        }}
      >
        <FileListing
          source={props.space ? "spaceArtifacts" : "artifacts"}
          result={artifacts}
          empty={Search.empty(filter.input.value, "No artifacts")}
          placeholder={artifacts.data?.length === 0 ? empty : null}
        >
          {filter.shown.map((artifact) => (
            <ArtifactRow
              key={artifact.id}
              artifact={artifact}
              spaceName={props.space ? undefined : spaces.spaceName(artifact.spaceId)}
            />
          ))}
        </FileListing>
      </RowSelection>
    </>
  )
}

export function ArtifactsPage() {
  const scope = DriveSearch.useScope()
  return (
    <DriveFrame page="artifacts" scope={scope}>
      <ArtifactList key={scope.space ?? ""} space={scope.space} />
    </DriveFrame>
  )
}

import { OpenForm } from "../../components/form-dialog-content.js"
import { useState } from "react"
import {
  IconArchive,
  IconArrowRight,
  IconArrowsExchange,
  IconChevronDown,
  IconCube,
  IconLock,
  IconPencil,
} from "@tabler/icons-react"
import { Composer, Mentions } from "@ren/chat"
import { AppIcon } from "../../components/app-icon.js"
import { Button } from "@ren/ui/button"
import { Apps } from "@ren/client"
import { getRouteApi, useNavigate } from "@tanstack/react-router"
import {
  Dropdown,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
} from "@ren/ui/dropdown-menu"
import { FieldError } from "@ren/ui/field"
import { SelectField } from "../../components/option-select.js"
import { toast } from "@ren/ui/sonner"
import { AppDetailFrame, AppDetailSample, AppDetailLayout } from "../../components/app-detail.js"
import { RowMenu } from "../../components/row-menu.js"
import { CustomAppDialog } from "../../components/custom-app-dialog.js"
import { ReadMore } from "../../components/read-more.js"
import { errorMessage, feedback } from "../../lib/errors.js"
import { EmptyState } from "../../components/empty-state.js"
import { fromSpace, ProfileDialog, useProfileDialog } from "../../components/profile-dialog.js"
import { Drafts } from "../../lib/drafts.js"
import { useApp, useOwnerSpace } from "../../lib/use-app.js"
import { useMe } from "../../lib/use-me.js"
import { useSpaces } from "../../lib/use-spaces.js"
import { useAppProfiles } from "../../lib/use-app-profiles.js"
import type { CatalogApp } from "../../lib/apps.js"
import { RouterContext } from "../../lib/router-context.js"
import { ShareRequest } from "./share-request.js"

const route = getRouteApi("/_authed/_shell/apps/$appId/")

const withoutMention = (prompt: string) => prompt.replace(/^@\S+\s*/u, "")

function useStartChat(app: CatalogApp) {
  const navigate = useNavigate()
  const write = Drafts.useWrite()
  return (spaceId: string, prompt = "") => {
    const { id, slug, name, description, icon, brandColor } = app
    const text = `${Mentions.text({ label: name })} ${withoutMention(prompt)}`
    const draft = Composer.withText(Composer.empty, text)
    write(Drafts.space(spaceId), Composer.withMention(draft, { id, slug, name, description, icon, brandColor }))
    void navigate({ to: "/", search: { spaceId } })
  }
}

function ChangeOwnerDialog(props: { app: CatalogApp; onClose: () => void }) {
  const spaces = useSpaces().joined.filter((space) => space.id !== props.app.ownerSpaceId)
  const move = RouterContext.useAction((api) => api.app.transferOwnership)
  const owner = useOwnerSpace(spaces)
  const clash = owner.clashes(props.app.name)
  const problem = clash
    ? `An app cannot have the name of its space, “${owner.name}”.`
    : move.error && errorMessage(move.error)
  const onSuccess = () => {
    toast.success(`${owner.name} now owns ${props.app.name}`)
    props.onClose()
  }
  return (
    <OpenForm
      onClose={props.onClose}
      dismissible
      title={`Change owner of ${props.app.name}`}
      description="Members of the owner space can edit, archive and change the owner of the app."
      submit="Change owner"
      pending={move.isPending}
      disabled={owner.name === undefined || clash}
      onSubmit={() => move.mutate({ id: props.app.id, spaceId: owner.id }, { onSuccess })}
    >
      <SelectField {...owner.select} label="Owner" onChange={owner.change} invalid={problem != null || undefined}>
        {problem ? <FieldError>{problem}</FieldError> : null}
      </SelectField>
    </OpenForm>
  )
}

function SearchDialogs(props: { app: CatalogApp; onChat: (spaceId: string) => void }) {
  const search = route.useSearch()
  const navigate = route.useNavigate()
  const close = () => void navigate({ search: {}, replace: true })
  if (search.connect) return <ProfileDialog appId={props.app.id} profileId={search.connect} onClose={close} />
  if (search.account && search.space)
    return <ShareRequest {...props} account={search.account} space={search.space} onClose={close} />
  return null
}

function OwnerMenu(props: { app: CatalogApp }) {
  const navigate = useNavigate()
  const archive = RouterContext.useAction((api) => api.app.archive)
  const [open, setOpen] = useState<"edit" | "owner">()
  const app = props.app
  const label = `More for ${app.name}`
  const close = () => setOpen(undefined)
  const archived = () => void navigate({ to: "/apps", search: { tab: "organization" } })
  const result = feedback(`${app.name} archived`, `Couldn’t archive ${app.name}`, archived)
  return (
    <>
      <RowMenu
        label={label}
        trigger={<Button variant="ghost" size="icon" aria-label={label} />}
        menuClassName="w-48"
        items={[
          { label: "Edit", icon: IconPencil, onSelect: () => setOpen("edit") },
          { label: "Change owner", icon: IconArrowsExchange, onSelect: () => setOpen("owner") },
          {
            label: "Archive app",
            icon: IconArchive,
            confirm: {
              title: `Archive ${app.name}?`,
              description: `Every space that uses ${app.name} loses its tools and skills, and its accounts stop working.`,
              action: "Archive app",
              working: "Archiving…",
            },
            onSelect: () => archive.mutateAsync({ id: app.id }, result),
          },
        ]}
      />
      {open === "edit" ? <CustomAppDialog appId={app.id} onClose={close} /> : null}
      {open === "owner" ? <ChangeOwnerDialog app={app} onClose={close} /> : null}
    </>
  )
}

function ExamplePrompts(props: { app: CatalogApp; onStart: ((prompt: string) => void) | undefined }) {
  const [selected, setSelected] = useState<string>()
  const prompts = props.app.listing?.examplePrompts
  if (!prompts?.length) return null
  const choose = (prompt: string) => {
    if (props.onStart) props.onStart(prompt)
    else setSelected(prompt)
  }
  const close = () => {
    setSelected(undefined)
    if (selected) props.onStart?.(selected)
  }
  return (
    <section data-slot="app-prompts" aria-label={`Try ${props.app.name}`}>
      {prompts.map((prompt) => (
        <Button
          key={prompt}
          variant="ghost"
          data-slot="app-prompt"
          aria-haspopup={props.onStart ? undefined : "dialog"}
          onClick={() => choose(prompt)}
          className="h-auto min-h-12 justify-between gap-3 text-start whitespace-normal"
        >
          <span className="min-w-0 text-pretty wrap-anywhere">
            <span data-app-mention={props.app.slug}>
              <AppIcon {...props.app} size="sm" />
              {props.app.name}
            </span>{" "}
            {withoutMention(prompt)}
          </span>
          <span aria-hidden data-slot="app-prompt-go" className="grid size-8 shrink-0 place-items-center rounded-full">
            <IconArrowRight className="rtl:rotate-180" />
          </span>
        </Button>
      ))}
      {selected ? <ProfileDialog appId={props.app.id} onClose={close} /> : null}
    </section>
  )
}

function AppDetail(props: { app: CatalogApp; loading: boolean }) {
  const app = props.app
  const profiles = useAppProfiles([app.id]).of(app.id)
  const start = useStartChat(app)
  const profile = useProfileDialog()
  const joined = useSpaces().joined
  const me = useMe().user.id
  const uses = joined.map((space) => {
    const here = profiles.filter((each) => Apps.reaches(each, fromSpace(space), me))
    const status = here.length ? Apps.statusOf(app, here) : undefined
    const chat = status && Apps.isReady(status) ? (prompt = "") => start(space.id, prompt) : undefined
    const open = chat ? () => chat() : () => profile.open({ appId: app.id, from: fromSpace(space) })
    const action = status ? (Apps.statusAction[status] ?? "Connect") : "Add"
    return { space, chat, status, open, action: chat ? "Chat" : action }
  })
  const spaceGroup = (title: string, items: typeof uses) =>
    items.length ? (
      <DropdownMenuGroup>
        <DropdownMenuLabel>{title}</DropdownMenuLabel>
        {items.map(({ space, open, action }) => (
          <DropdownMenuItem key={space.id} onClick={open}>
            {space.kind === "private" ? <IconLock /> : <IconCube />}
            <span className="min-w-0 flex-1 truncate">{space.name}</span>
            <span className="text-xs text-muted-foreground">{action}</span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuGroup>
    ) : null
  const chat = uses.filter((use) => use.status)
  const add = uses.filter((use) => !use.status)
  const first = chat.find((use) => use.chat)?.chat
  const owner = app.source === "custom" && joined.some((space) => space.id === app.ownerSpaceId)
  const body = app.listing?.body
  const label = (
    <>
      {chat.length ? "Open in chat" : "Add to space"}
      <IconChevronDown data-icon="inline-end" />
    </>
  )
  const actions = (
    <>
      {owner ? <OwnerMenu app={app} /> : null}
      <Dropdown trigger={<Button />} align="end" className="max-h-96 w-64" label={label}>
        {spaceGroup("Chat in", chat)}
        {chat.length && add.length ? <DropdownMenuSeparator /> : null}
        {spaceGroup("Add to", add)}
      </Dropdown>
    </>
  )
  return (
    <>
      <AppDetailLayout {...props} actions={actions} profiles={profiles} profile={profile}>
        <ExamplePrompts key={app.id} app={app} onStart={first} />
        {body && body !== app.description ? <ReadMore className="whitespace-pre-line">{body}</ReadMore> : null}
      </AppDetailLayout>
      {profile.dialog ?? (props.loading ? null : <SearchDialogs app={app} onChat={start} />)}
    </>
  )
}

export function AppPage() {
  const appId = route.useParams().appId
  const found = useApp(appId)
  const options = { ...found.registry, retry: false }
  const registry = RouterContext.useRead((api) => api["app-registry"].get, { idOrSlug: appId }, options)
  const listed = registry.data && Apps.fromRegistry(registry.data)
  const app = found.app ? { ...found.app, listing: listed?.listing ?? found.app.listing } : listed
  if (!app && (found.pending || registry.isPending)) return <AppDetailSample />
  if (!app)
    return (
      <AppDetailFrame name="Not found">
        <h1 className="ui-heading font-medium">App not found</h1>
        <EmptyState>This app does not exist or was removed.</EmptyState>
      </AppDetailFrame>
    )
  return <AppDetail app={app} loading={found.pending || (app.source === "registry" && registry.isPending)} />
}

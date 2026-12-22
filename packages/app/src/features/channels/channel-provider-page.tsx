import type { ChannelInstallInfo, ChannelMappingInfo, ChannelTrigger, SpaceInfo } from "@ren/client"
import { useQuery } from "@tanstack/react-query"
import { useState, type ReactNode } from "react"
import { getRouteApi, Link } from "@tanstack/react-router"
import {
  IconArrowLeft,
  IconAlertCircle,
  IconCube,
  IconHash,
  IconPencil,
  IconPlus,
  IconPlugOff,
} from "@tabler/icons-react"
import { Alert, AlertDescription, AlertTitle } from "@ren/ui/alert"
import { Button } from "@ren/ui/button"
import { ConfirmIdentityDialog, useIdentityCheck } from "../../components/confirm-identity-dialog.js"
import { GitHubAccounts } from "./github-accounts.js"
import { RewardToasts } from "../../lib/reward-toasts.js"
import { Spinner } from "@ren/ui/spinner"
import { ChannelMark } from "../../components/channel-mark.js"
import { Tabs } from "@ren/ui/tabs"
import { toast } from "@ren/ui/sonner"
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogPanel,
  OpenDialog,
} from "@ren/ui/dialog"
import { Field, FieldError, FieldGroup, FieldSummary } from "@ren/ui/field"
import { Switch } from "@ren/ui/switch"
import { Search } from "@ren/schema/search"
import {
  ChannelPicker,
  ChannelRetry,
  MappingChoice,
  MappingSpace,
  unlinkAction,
  useMappingRemoval,
} from "../../components/channel-picker.js"
import { ActionForm, SubmitButton, actionButton } from "../../components/action-form.js"
import { ConfirmButton } from "../../components/confirm-dialog.js"
import { EmptyState } from "../../components/empty-state.js"
import { FilterMenu, spaceOptions } from "../../components/filter-menu.js"
import { LoadMore } from "../../components/load-more.js"
import { pageBack, Page, PageTabsList, TableLoading } from "../../components/page.js"
import { PlaceName } from "../../components/place-name.js"
import { ResourceTable } from "../../components/resource-table.js"
import { RowMenu } from "../../components/row-menu.js"
import { ToolbarSearch } from "../../components/toolbar-search.js"
import { Channels } from "../../lib/channels.js"
import { errorMessage, feedback } from "../../lib/errors.js"
import { Loader } from "../../lib/loader.js"
import { pageLayouts } from "../../lib/page-layout.js"
import { Pages } from "../../lib/pages.js"
import { RouterContext } from "../../lib/router-context.js"
import { useShown } from "../../lib/use-shown.js"
import { isJoined } from "../../lib/use-spaces.js"

const route = getRouteApi("/_authed/_shell/settings/channels/$provider")

function ChannelAlert(props: { title: string; children: ReactNode }) {
  if (!props.children) return null
  return (
    <Alert variant="destructive">
      <IconAlertCircle />
      <AlertTitle>{props.title}</AlertTitle>
      <AlertDescription>{props.children}</AlertDescription>
    </Alert>
  )
}

export function ChannelProviderPage() {
  const params = route.useParams()
  const search = route.useSearch()
  if (params.provider === "github" && search.tab === "accounts") return <GitHubAccountsPage />
  return <InstallPage />
}

function GitHubAccountsPage() {
  return (
    <Page
      title="GitHub"
      back={
        <Link to="/settings/channels" className={pageBack}>
          <IconArrowLeft />
          Back to channels
        </Link>
      }
      media={<ChannelMark provider="github" className="size-8" />}
      tabs={<GitHubTabs tab="accounts" />}
    >
      <GitHubAccounts />
    </Page>
  )
}

function InstallPage() {
  const context = RouterContext.useRouterContext()
  const { api, platform } = context
  const error = route.useSearch({ select: (search) => search.error })
  const catalog = Channels.useCatalog(api)
  const provider = catalog[route.useParams().provider]
  const { install, offered } = provider
  const start = RouterContext.useAction((api) => api["channel-connect"]["channel-install"].start)
  const remove = RouterContext.useAction((api) => api["channel-install"].remove)
  const connecting = start.isPending
  const identity = useIdentityCheck(provider.id)
  const linkedLogin = useQuery({
    ...api["github-account"].get.queryOptions(),
    enabled: provider.id === "github",
    select: (status) => status.linked?.login,
  }).data
  const [next, setNext] = useState<Existing>()
  const connect = (existing?: Existing) =>
    start.mutate(
      {
        provider: provider.id,
        ...(existing && { existing: true, ...(existing.workspace && { workspace: existing.workspace }) }),
      },
      {
        onSuccess: (result) => {
          RewardToasts.remember(context)
          platform.redirect?.(result.redirectUrl)
        },
        onError: (error) =>
          toast.error(`Couldn’t connect ${provider.title}`, { description: errorMessage(error), duration: Infinity }),
      },
    )
  const disconnect = `Disconnect ${provider.title}`
  const disconnected = feedback(`${provider.title} disconnected`, `Couldn’t disconnect ${provider.title}`)
  return (
    <Page
      {...pageLayouts.channelMappings}
      title={provider.title}
      description={
        install
          ? `${install.name} · Connected${linkedLogin ? ` · Your GitHub account @${linkedLogin} is linked too.` : ""}`
          : undefined
      }
      tabs={provider.id === "github" ? <GitHubTabs tab="repositories" /> : undefined}
      back={
        <Link to="/settings/channels" className={pageBack}>
          <IconArrowLeft />
          Back to channels
        </Link>
      }
      media={<provider.Mark className="size-8" />}
      menu={
        install?.canUpdate ? (
          <ConfirmButton
            variant="destructive"
            size="sm"
            disabled={remove.isPending}
            confirmation={{
              title: `${disconnect}?`,
              description: `This unlinks every ${provider.title} ${provider.noun} from its space, and Ren stops responding there. To use ${provider.title} again, connect it again.`,
              action: disconnect,
            }}
            onConfirm={() => remove.mutateAsync({ id: install.id }, disconnected)}
          >
            <IconPlugOff data-icon="inline-start" />
            {disconnect}
          </ConfirmButton>
        ) : undefined
      }
    >
      <ChannelAlert title={`Couldn’t install Ren on ${provider.title}`}>{error}</ChannelAlert>
      {install ? <MappingList key={install.id} install={install} triggers={offered?.triggers ?? []} /> : null}
      {install ? null : (
        <>
          <NotInstalled
            provider={provider}
            offered={offered !== undefined}
            connecting={connecting}
            onConnect={() => {
              if (!identity.required) return connect()
              setNext(undefined)
              identity.setAsking(true)
            }}
            onConnectExisting={() => {
              if (!identity.required) return connect({})
              setNext({})
              identity.setAsking(true)
            }}
          />
          <ChooseInstallation connecting={connecting} onPick={(workspace) => connect({ workspace })} />
        </>
      )}
      <ConfirmIdentityDialog
        open={identity.asking}
        onOpenChange={identity.setAsking}
        returnTo={identity.returnTo}
        onConfirmed={() => {
          identity.setAsking(false)
          connect(next)
        }}
      />
    </Page>
  )
}

function GitHubTabs(props: { tab: "repositories" | "accounts" }) {
  const navigate = route.useNavigate()
  return (
    <Tabs
      value={props.tab}
      onValueChange={(value: string) =>
        void navigate({ search: value === "accounts" ? { tab: "accounts" } : {}, replace: true })
      }
    >
      <PageTabsList items={{ repositories: "Repositories", accounts: "Accounts" }} />
    </Tabs>
  )
}

interface Existing {
  readonly workspace?: string
}

function NotInstalled(props: {
  provider: Channels.Info
  offered: boolean
  connecting: boolean
  onConnect: () => void
  onConnectExisting: () => void
}) {
  if (!props.offered) return <EmptyState>{props.provider.title} is not set up on this server.</EmptyState>
  return (
    <EmptyState
      action={
        <div className="flex flex-col items-center gap-2">
          <Button disabled={props.connecting} onClick={props.onConnect}>
            {props.connecting ? <Spinner data-icon="inline-start" /> : <ChannelMark provider={props.provider.id} />}
            Connect {props.provider.title}
          </Button>
          {props.provider.id === "github" ? (
            <Button variant="ghost" size="sm" disabled={props.connecting} onClick={props.onConnectExisting}>
              Connect an existing installation
            </Button>
          ) : null}
        </div>
      }
    >
      Connect {props.provider.title} so people can mention @Ren in its {props.provider.plural}.
      {props.provider.id === "github" ? " This also links your GitHub account." : null}
    </EmptyState>
  )
}

function ChooseInstallation(props: { connecting: boolean; onPick: (workspace: string) => void }) {
  const search = route.useSearch()
  const navigate = route.useNavigate()
  const choices = search.choose ?? []
  return (
    <Dialog
      open={choices.length > 0}
      onOpenChange={(open) => {
        if (!open) void navigate({ search: (previous) => ({ ...previous, choose: undefined }), replace: true })
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Pick the installation to connect</DialogTitle>
          <DialogDescription>
            Ren is installed on more than one GitHub account you own. Pick the one this organization uses.
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-2">
          {choices.map((choice) => (
            <Button
              key={choice.workspace}
              variant="outline"
              className="justify-start"
              disabled={props.connecting}
              onClick={() => props.onPick(choice.workspace)}
            >
              <ChannelMark provider="github" data-icon="inline-start" />
              {choice.name}
            </Button>
          ))}
        </div>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>Cancel</DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function MappingList(props: { install: ChannelInstallInfo; triggers: ReadonlyArray<ChannelTrigger> }) {
  const { client } = RouterContext.useRouterContext()
  const provider = Channels.byId[props.install.provider]
  const search = route.useSearch()
  const navigate = route.useNavigate()
  const spaces = useQuery({ ...Channels.spacesOptions(client), ...Loader.required }).data ?? []
  const mappings = useQuery(Channels.mappingsOptions(client, { installId: props.install.id }))
  const removal = useMappingRemoval().table
  const items = mappings.data ?? []
  const selected = items.find((mapping) => mapping.id === search.edit)
  const query = search.q ?? ""
  const filterSpaces = search.spaces ?? []
  const shown = useShown(
    items.filter(
      (mapping) =>
        (!filterSpaces.length || filterSpaces.includes(mapping.space.id)) &&
        Search.matches(query, mapping.placeName, mapping.space.name),
    ),
  )
  const editableSpaces = spaces.filter((space) => isJoined(space) || space.canJoin)
  const editable = (mapping: ChannelMappingInfo) =>
    !removal.busy && editableSpaces.some((space) => space.id === mapping.space.id)
  const patch = (changes: Partial<typeof search>, { replace } = { replace: true }) =>
    void navigate({ search: (previous) => ({ ...previous, ...changes }), replace })
  const dialog = (next?: Pick<typeof search, "add" | "edit">) =>
    patch({ edit: next?.edit, add: next?.add, place: undefined }, { replace: !next })
  const form = { ...props, spaces: editableSpaces, onClose: () => dialog() }
  const edit = (mapping: ChannelMappingInfo) => () => dialog({ edit: mapping.id })
  return (
    <>
      <div className="flex flex-col gap-3">
        <div className="flex min-h-8 items-center justify-end gap-1">
          <ToolbarSearch
            label={`Search ${provider.plural}`}
            value={query}
            onChange={(q) => patch({ q: q || undefined })}
          />
          <FilterMenu
            label={`Filter ${provider.plural}`}
            properties={[
              { key: "space", label: "Space", any: "All spaces", icon: IconCube, options: spaceOptions(spaces) },
            ]}
            value={{ space: [...filterSpaces] }}
            onChange={({ space }) => patch({ spaces: space?.length ? space : undefined })}
          />
          <Button disabled={!editableSpaces.length} onClick={() => dialog({ add: true })}>
            <IconPlus data-icon="inline-start" />
            Add {provider.noun}
          </Button>
        </div>
        <ChannelAlert title={`Couldn’t load linked ${provider.plural}`}>
          {mappings.isError ? <ChannelRetry query={mappings} /> : null}
        </ChannelAlert>
        <TableLoading
          resource={`linked ${provider.plural}`}
          pending={mappings.isPending}
          columns={["Channel", "Space", "Status", ""]}
        >
          {mappings.isSuccess ? (
            <ResourceTable
              fixed
              selection={{
                label: provider.plural,
                name: (mapping) => mapping.placeName,
                copy: { "Copy names": (mapping) => mapping.placeName },
              }}
              headerClassName="hover:bg-transparent"
              empty={
                search.q || search.spaces
                  ? `No matching ${provider.plural}. Change the search or space filter.`
                  : `No linked ${provider.plural} yet. Add one so people can mention @Ren there.`
              }
              rows={shown.items}
              tr={() => ({ className: "relative" })}
              columns={{
                "Mention @Ren in": {
                  width: "w-1/2",
                  cell: (mapping) => (
                    <span className="flex items-center gap-2.5">
                      {mapping.provider === "slack" ? (
                        <IconHash className="size-4 shrink-0 text-muted-foreground" />
                      ) : (
                        <provider.Mark className="size-4 shrink-0 text-muted-foreground" />
                      )}
                      <Button
                        variant="ghost"
                        disabled={!editable(mapping)}
                        title={mapping.placeName}
                        aria-label={`Edit ${mapping.placeName}`}
                        onClick={edit(mapping)}
                        className="block h-auto min-w-0 justify-start truncate rounded-none border-0 p-0 text-left font-normal after:absolute after:inset-0 hover:bg-transparent focus-visible:ring-0 focus-visible:after:ring-3 focus-visible:after:ring-ring/50 active:not-aria-[haspopup]:scale-none"
                      >
                        {mapping.provider === "slack" ? (
                          mapping.placeName
                        ) : (
                          <PlaceName provider={mapping.provider} name={mapping.placeName} />
                        )}
                      </Button>
                    </span>
                  ),
                },
                "To work in space": (mapping) => (
                  <span className="flex items-center gap-2 text-muted-foreground">
                    <IconCube className="size-4 shrink-0" />
                    <span className="truncate" title={mapping.space.name}>
                      {mapping.space.name}
                    </span>
                  </span>
                ),
                Actions: {
                  width: "w-15",
                  hidden: true,
                  cell: (mapping) => (
                    <span className="relative flex justify-end">
                      {editable(mapping) ? (
                        <RowMenu
                          label={`${mapping.placeName} actions`}
                          items={[
                            { label: "Edit", icon: IconPencil, onSelect: edit(mapping) },
                            { ...unlinkAction, onSelect: () => removal.onRemove(mapping) },
                          ]}
                        />
                      ) : null}
                    </span>
                  ),
                },
              }}
            />
          ) : null}
        </TableLoading>
        <LoadMore more={shown.more} onMore={shown.next} />
      </div>
      {search.add && mappings.isSuccess ? <ChannelPicker {...form} mappings={items} /> : null}
      {selected ? <MappingDialog key={selected.id} {...form} mapping={selected} /> : null}
    </>
  )
}

function MappingDialog(props: {
  mapping: ChannelMappingInfo
  spaces: ReadonlyArray<SpaceInfo>
  triggers: ReadonlyArray<ChannelTrigger>
  onClose: () => void
}) {
  const save = RouterContext.useAction((api) => api["channel-mapping"].create)
  const defaults = Channels.settingsOf(props.mapping)
  const [spaceId, setSpaceId] = useState(defaults.spaceId)
  const [sender, setSender] = useState(() => (defaults.fallback ? (defaults.fallbackUserId ?? "") : ""))
  const [triggers, setTriggers] = useState(defaults.triggers)
  const members = useQuery(Pages.allSpaceMembers(RouterContext.useRouterContext().client, spaceId))
  const submit = () => {
    if (!spaceId) return
    save.mutate(
      {
        ...defaults,
        spaceId,
        agentId: defaults.spaceId === spaceId ? defaults.agentId : undefined,
        fallback: sender !== "",
        fallbackUserId: sender || undefined,
        triggers,
      },
      { onSuccess: props.onClose },
    )
  }
  return (
    <OpenDialog pending={save.isPending} onClose={props.onClose}>
      <DialogPanel className="gap-6 p-6" title={Channels.label(props.mapping.provider, props.mapping.placeName)}>
        <ActionForm className="flex flex-col gap-6" onSubmit={submit}>
          <FieldGroup className="gap-5">
            <MappingSpace
              spaces={props.spaces}
              value={spaceId}
              disabled={save.isPending}
              onChange={(next) => {
                setSpaceId(next)
                setSender("")
              }}
            />
            <MappingChoice
              key={spaceId}
              label="Run unknown senders as"
              empty="Nobody"
              options={(members.data ?? []).flatMap((member) =>
                member.status === "active" ? [{ value: member.userId, label: member.name || member.email }] : [],
              )}
              value={sender}
              onChange={setSender}
              disabled={!spaceId || !members.isSuccess || save.isPending}
            >
              {members.isError ? (
                <FieldError>
                  <ChannelRetry query={members} fallback="Couldn’t load space members." label="Retry loading members" />
                </FieldError>
              ) : null}
            </MappingChoice>
            {props.triggers.map(({ id, title, description }) => (
              <Field key={id} orientation="horizontal">
                <FieldSummary htmlFor={`trigger-${id}`} label={title} description={description} />
                <Switch
                  id={`trigger-${id}`}
                  disabled={save.isPending}
                  checked={triggers.some((each) => each.id === id)}
                  onCheckedChange={(on) =>
                    setTriggers((previous) =>
                      on
                        ? [...previous, defaults.triggers.find((item) => item.id === id) ?? { id }]
                        : previous.filter((each) => each.id !== id),
                    )
                  }
                />
              </Field>
            ))}
            {save.isError ? <FieldError>{errorMessage(save.error, "Couldn’t save. Try again.")}</FieldError> : null}
          </FieldGroup>
          <div className="flex justify-end gap-2">
            {actionButton("Cancel", props.onClose, { variant: "outline", disabled: save.isPending })}
            <SubmitButton pending={save.isPending} disabled={!spaceId}>
              Save
            </SubmitButton>
          </div>
        </ActionForm>
      </DialogPanel>
    </OpenDialog>
  )
}

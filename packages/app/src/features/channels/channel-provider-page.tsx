import { useState } from "react"
import type { ChannelInstallInfo, ChannelMappingInfo, ChannelPlaceInfo, ChannelTrigger, SpaceInfo } from "@ren/client"
import { useMutation, useQuery, useSuspenseQuery } from "@tanstack/react-query"
import { getRouteApi, Link } from "@tanstack/react-router"
import { IconAlertCircle, IconArrowLeft, IconCube, IconLock, IconPlus, IconPlugOff } from "@tabler/icons-react"
import { toast } from "@ren/ui/sonner"
import { Alert, AlertDescription, AlertTitle } from "@ren/ui/alert"
import { Button, buttonVariants } from "@ren/ui/button"
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@ren/ui/dialog"
import { Checkbox } from "@ren/ui/checkbox"
import { Field, FieldError, FieldLabel } from "@ren/ui/field"
import { Choice } from "../../components/settings-shared.js"
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@ren/ui/command"
import { Spinner } from "@ren/ui/spinner"
import { ChannelMark } from "../../components/channel-mark.js"
import { ConfirmDialog } from "../../components/confirm-dialog.js"
import { ConfirmIdentityDialog, useIdentityCheck } from "../../components/confirm-identity-dialog.js"
import { EmptyState } from "../../components/empty-state.js"
import { ToolbarSearch } from "../../components/toolbar-search.js"
import { Page, PageTabsList, PageTabsTrigger, SkeletonRows, TableSample, useShapeId } from "../../components/page.js"
import { Tabs } from "@ren/ui/tabs"
import { Loading } from "@ren/ui/loading"
import { errorMessage } from "../../lib/errors.js"
import { Loader } from "../../lib/loader.js"
import { Channels } from "../../lib/channels.js"
import { FilterMenu, spaceOptions } from "../../components/filter-menu.js"
import { Search } from "@ren/schema/search"
import { useShown } from "../../lib/use-shown.js"
import { LoadMore } from "../../components/load-more.js"
import { PlaceName } from "../../components/place-name.js"
import { MappingsTable } from "./mappings-table.js"
import { MappingDialog } from "./mapping-dialog.js"
import { GitHubAccounts } from "./github-accounts.js"
import { RewardToasts } from "../../lib/reward-toasts.js"
import { RouterContext } from "../../lib/router-context.js"

const route = getRouteApi("/_authed/_shell/settings/channels/$provider")

export function ChannelProviderPage() {
  const params = route.useParams()
  const search = route.useSearch()
  if (params.provider === "github" && search.tab === "accounts") return <GitHubAccountsPage />
  return <InstallPage />
}

const backToChannels = (
  <Link
    to="/settings/channels"
    className={buttonVariants({
      variant: "ghost",
      size: "sm",
      className: "px-0 text-muted-foreground has-[>svg]:px-0",
    })}
  >
    <IconArrowLeft />
    Back to channels
  </Link>
)

function GitHubAccountsPage() {
  return (
    <Page
      title="GitHub"
      back={backToChannels}
      media={<ChannelMark provider="github" className="size-8" />}
      tabs={<GitHubTabs tab="accounts" />}
    >
      <GitHubAccounts />
    </Page>
  )
}

function InstallPage() {
  const context = RouterContext.useRouterContext()
  const api = context.api
  const platform = context.platform
  const params = route.useParams()
  const search = route.useSearch()
  const install = useSuspenseQuery(Channels.installsOptions(api)).data.items.find(
    (each) => each.provider === params.provider,
  )
  const offered = useSuspenseQuery(api["channel-connect"]["channel-provider"].list.queryOptions()).data.items.find(
    (each) => each.id === params.provider,
  )
  const start = useMutation(api["channel-connect"]["channel-install"].start.mutationOptions())
  const remove = useMutation(api["channel-install"].remove.mutationOptions())
  const [disconnecting, setDisconnecting] = useState(false)
  const provider = Channels.byId[params.provider]
  const error = search.error
  const connecting = start.isPending
  const identity = useIdentityCheck(params.provider)
  const linkedLogin = useQuery({
    ...api["github-account"].get.queryOptions(),
    enabled: params.provider === "github",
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
  const disconnect = (id: string) =>
    remove.mutateAsync(
      { id },
      {
        onSuccess: () => toast.success(`${provider.title} disconnected`),
        onError: (error) =>
          toast.error(`Couldn’t disconnect ${provider.title}`, {
            description: errorMessage(error),
            duration: Infinity,
          }),
      },
    )
  return (
    <Page
      title={provider.title}
      description={
        install
          ? `${install.name} · Connected${linkedLogin ? ` · Your GitHub account @${linkedLogin} is linked too.` : ""}`
          : undefined
      }
      back={backToChannels}
      media={<ChannelMark provider={provider.id} className="size-8" />}
      tabs={params.provider === "github" ? <GitHubTabs tab="repositories" /> : undefined}
      menu={
        install?.canUpdate ? (
          <Button variant="destructive" size="sm" disabled={remove.isPending} onClick={() => setDisconnecting(true)}>
            <IconPlugOff data-icon="inline-start" />
            Disconnect {provider.title}
          </Button>
        ) : undefined
      }
    >
      {error ? (
        <Alert variant="destructive">
          <IconAlertCircle />
          <AlertTitle>Couldn’t install Ren on {provider.title}</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
      {install ? (
        <MappingList key={install.id} install={install} provider={provider} triggers={offered?.triggers ?? []} />
      ) : null}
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
      {install ? (
        <ConfirmDialog
          open={disconnecting}
          onOpenChange={setDisconnecting}
          confirmation={{
            title: `Disconnect ${provider.title}?`,
            description: `This unlinks every ${provider.title} ${provider.noun} from its space, and Ren stops responding there. To use ${provider.title} again, connect it again.`,
            action: `Disconnect ${provider.title}`,
          }}
          onConfirm={() => disconnect(install.id)}
        />
      ) : null}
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
      <PageTabsList>
        <PageTabsTrigger value="repositories">Repositories</PageTabsTrigger>
        <PageTabsTrigger value="accounts">Accounts</PageTabsTrigger>
      </PageTabsList>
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

function MappingList(props: {
  install: ChannelInstallInfo
  provider: Channels.Info
  triggers: ReadonlyArray<ChannelTrigger>
}) {
  const { api, client } = RouterContext.useRouterContext()
  const search = route.useSearch()
  const navigate = route.useNavigate()
  const spaces = useQuery({ ...Channels.spacesOptions(client), ...Loader.required })
  const mappings = useQuery(Channels.mappingsOptions(client, props.install.id))
  const shapeId = useShapeId("mappings")
  const remove = useMutation(api["channel-mapping"].remove.mutationOptions())
  const restore = useMutation(api["channel-mapping"].create.mutationOptions())
  const items = mappings.data ?? []
  const selected = items.find((mapping) => mapping.id === search.edit)
  const visible = items.filter(
    (mapping) =>
      (!search.spaces?.length || search.spaces.includes(mapping.space.id)) &&
      Search.matches(search.q ?? "", mapping.placeName, mapping.space.name),
  )
  const shown = useShown(visible)
  const editableSpaces = (spaces.data ?? []).filter((space) => space.membershipId !== null || space.canJoin)
  const close = () => {
    void navigate({
      search: (previous) => ({ ...previous, edit: undefined, add: undefined, place: undefined }),
      replace: true,
    })
  }
  return (
    <>
      <div className="flex flex-col gap-3">
        <MappingToolbar spaces={spaces.data ?? []} disabled={editableSpaces.length === 0} provider={props.provider} />
        {mappings.isError ? (
          <Alert variant="destructive">
            <IconAlertCircle />
            <AlertTitle>Couldn’t load linked {props.provider.plural}</AlertTitle>
            <AlertDescription>
              {errorMessage(mappings.error)}
              <Button variant="outline" size="sm" onClick={() => void mappings.refetch()}>
                Retry
              </Button>
            </AlertDescription>
          </Alert>
        ) : null}
        <Loading id={shapeId} loading={mappings.isPending} label={`Loading linked ${props.provider.plural}`}>
          {mappings.isPending ? <TableSample columns={["Channel", "Space", "Status", ""]} /> : null}
          {mappings.isSuccess ? (
            <MappingsTable
              noun={props.provider.noun}
              plural={props.provider.plural}
              mappings={shown.items}
              filtered={Boolean(search.q || search.spaces)}
              editableSpaceIds={editableSpaces.map((space) => space.id)}
              busy={remove.isPending || restore.isPending}
              onEdit={(id) =>
                void navigate({ search: (previous) => ({ ...previous, edit: id, add: undefined, place: undefined }) })
              }
              onRemove={(mapping) =>
                remove.mutate(
                  { id: mapping.id },
                  {
                    onSuccess: () =>
                      toast.success(`${Channels.label(mapping.provider, mapping.placeName)} unlinked`, {
                        action: {
                          label: "Undo",
                          onClick: () =>
                            restore.mutate(Channels.settingsOf(mapping), {
                              onError: (error) =>
                                toast.error(`Couldn’t link ${mapping.placeName} again`, {
                                  description: errorMessage(error),
                                  duration: Infinity,
                                }),
                            }),
                        },
                      }),
                    onError: (error) =>
                      toast.error(`Couldn’t unlink ${mapping.placeName}`, {
                        description: errorMessage(error),
                        duration: Infinity,
                      }),
                  },
                )
              }
            />
          ) : null}
        </Loading>
        <LoadMore more={shown.more} onMore={shown.next} />
      </div>
      {search.add && mappings.isSuccess ? (
        <AddMappingDialog
          install={props.install}
          provider={props.provider}
          spaces={editableSpaces}
          mappings={items}
          onClose={close}
        />
      ) : null}
      {selected ? (
        <MappingDialog
          key={selected.id}
          install={props.install}
          place={{ id: selected.place, name: selected.placeName }}
          mapping={selected}
          spaces={editableSpaces}
          triggers={props.triggers}
          onClose={close}
        />
      ) : null}
    </>
  )
}

function MappingToolbar(props: { spaces: ReadonlyArray<SpaceInfo>; disabled: boolean; provider: Channels.Info }) {
  const search = route.useSearch()
  const navigate = route.useNavigate()
  return (
    <div className="flex min-h-8 items-center justify-end gap-1">
      <ToolbarSearch
        label={`Search ${props.provider.plural}`}
        value={search.q ?? ""}
        onChange={(q) =>
          void navigate({
            search: (previous) => ({ ...previous, q: q || undefined }),
            replace: true,
          })
        }
      />
      <FilterMenu
        label={`Filter ${props.provider.plural}`}
        properties={[
          {
            key: "space",
            label: "Space",
            any: "All spaces",
            icon: IconCube,
            options: spaceOptions(props.spaces),
          },
        ]}
        value={{ space: [...(search.spaces ?? [])] }}
        onChange={(value) =>
          void navigate({
            search: (previous) => ({
              ...previous,
              spaces: value.space?.length ? value.space : undefined,
            }),
            replace: true,
          })
        }
      />
      <Button
        disabled={props.disabled}
        onClick={() =>
          void navigate({ search: (previous) => ({ ...previous, add: true, edit: undefined, place: undefined }) })
        }
      >
        <IconPlus data-icon="inline-start" />
        Add {props.provider.noun}
      </Button>
    </div>
  )
}

function PlaceItem(props: {
  provider: Channels.Info["id"]
  place: ChannelPlaceInfo
  picked: boolean
  onToggle: () => void
}) {
  return (
    // ast-grep-ignore: require-item-group -- rows render inside the dialog's CommandGroup
    <CommandItem value={props.place.id} keywords={[props.place.name]} onSelect={props.onToggle}>
      <Checkbox checked={props.picked} tabIndex={-1} aria-hidden className="pointer-events-none" />
      <span className="flex min-w-0 flex-1 items-center gap-1.5">
        <span className="min-w-0 break-words">
          <PlaceName provider={props.provider} name={props.place.name} />
          <span className="sr-only">{props.picked ? ", selected" : ""}</span>
        </span>
        {props.place.private ? <IconLock aria-label="Private" className="shrink-0 text-muted-foreground" /> : null}
      </span>
    </CommandItem>
  )
}

const flatCommand =
  "rounded-none bg-transparent p-0 **:data-[slot=command-input-wrapper]:mx-0 **:data-[slot=command-input-wrapper]:mt-0"

function AddMappingDialog(props: {
  install: ChannelInstallInfo
  provider: Channels.Info
  spaces: ReadonlyArray<SpaceInfo>
  mappings: ReadonlyArray<ChannelMappingInfo>
  onClose: () => void
}) {
  const { api, client } = RouterContext.useRouterContext()
  const places = useQuery(Channels.availablePlacesOptions(client, props.install.id))
  const create = useMutation(api["channel-mapping"].create.mutationOptions())
  const [picked, setPicked] = useState<ReadonlySet<string>>(() => new Set())
  const [spaceId, setSpaceId] = useState("")
  const free = (places.data ?? []).filter((place) => !props.mappings.some((mapping) => mapping.place === place.id))
  const count = picked.size
  const noun = count > 1 ? `${count} ${props.provider.plural}` : props.provider.noun
  const toggle = (id: string) =>
    setPicked((current) =>
      current.has(id) ? new Set([...current].filter((each) => each !== id)) : new Set([...current, id]),
    )
  const link = () =>
    Promise.all(
      [...picked].map((place) =>
        create.mutateAsync({ installId: props.install.id, place, spaceId, fallback: false, triggers: [] }),
      ),
    ).then(() => {
      toast.success(
        `${count > 1 ? `${count} ${props.provider.plural}` : `${props.provider.title} ${props.provider.noun}`} linked`,
      )
      props.onClose()
    })
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !create.isPending) props.onClose()
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add {props.provider.plural}</DialogTitle>
          {props.provider.id === "slack" ? (
            <DialogDescription>
              Missing a channel? Run <code>/invite @Ren</code> in it.
            </DialogDescription>
          ) : null}
        </DialogHeader>
        {places.isError ? (
          <p className="flex items-center gap-3 text-sm text-destructive">
            {errorMessage(places.error)}
            <Button variant="outline" size="sm" onClick={() => void places.refetch()}>
              Retry
            </Button>
          </p>
        ) : null}
        {places.isPending ? <SkeletonRows count={4} label={`Loading ${props.provider.plural}`} /> : null}
        {places.isSuccess ? (
          <Command className={flatCommand}>
            <CommandInput
              aria-label={`Search ${props.provider.plural}`}
              placeholder={`Search ${props.provider.plural}…`}
            />
            <CommandList className="pt-1">
              <CommandEmpty>
                {free.length === 0
                  ? `Every ${props.provider.noun} is already linked.`
                  : `No matching ${props.provider.plural}.`}
              </CommandEmpty>
              <CommandGroup className="p-0">
                {free.map((place) => (
                  <PlaceItem
                    key={place.id}
                    provider={props.provider.id}
                    place={place}
                    picked={picked.has(place.id)}
                    onToggle={() => toggle(place.id)}
                  />
                ))}
              </CommandGroup>
            </CommandList>
          </Command>
        ) : null}
        <Field>
          <FieldLabel>Space</FieldLabel>
          <Choice
            label="Space"
            value={spaceId}
            options={[
              { value: "", label: "Choose a space" },
              ...props.spaces.map((space) => ({ value: space.id, label: space.name })),
            ]}
            className="w-full"
            disabled={create.isPending}
            onChange={setSpaceId}
          />
        </Field>
        {create.isError ? <FieldError>{errorMessage(create.error, "Couldn’t link. Try again.")}</FieldError> : null}
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />} disabled={create.isPending}>
            Cancel
          </DialogClose>
          <Button
            disabled={count === 0 || !spaceId || create.isPending}
            onClick={() => void link().catch(() => undefined)}
          >
            {create.isPending ? <Spinner data-icon="inline-start" /> : null}
            Link {noun}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

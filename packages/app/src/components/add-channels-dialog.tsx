import { useState } from "react"
import type { ChannelInstallInfo, ChannelMappingCreateInput, ChannelPlaceInfo, ChannelPlacePage } from "@ren/client"
import { useQueries, type UseQueryResult } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { IconAt, IconChevronRight, IconLock } from "@tabler/icons-react"
import { cn } from "cn"
import { Button, buttonVariants } from "@ren/ui/button"
import { Checkbox } from "@ren/ui/checkbox"
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@ren/ui/command"
import { Dialog, DialogClose, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@ren/ui/dialog"
import { FieldError } from "@ren/ui/field"
import { Spinner } from "@ren/ui/spinner"
import { Tabs } from "@ren/ui/tabs"
import { Channels } from "../lib/channels.js"
import { errorMessage } from "../lib/errors.js"
import { RouterContext } from "../lib/router-context.js"
import { ChannelMark } from "./channel-mark.js"
import { EmptyState } from "./empty-state.js"
import { PageTabsList, PageTabsTrigger } from "./page.js"
import { PlaceName } from "./place-name.js"

const flatCommand =
  "rounded-none bg-transparent p-0 **:data-[slot=command-input-wrapper]:mx-0 **:data-[slot=command-input-wrapper]:mt-0"

export function PlaceRow(props: {
  provider: Channels.Provider
  place: ChannelPlaceInfo
  value: string
  picked: boolean
  onToggle: () => void
}) {
  return (
    // ast-grep-ignore: require-item-group -- callers render rows inside a CommandGroup
    <CommandItem value={props.value} keywords={[props.place.name]} onSelect={props.onToggle}>
      <Checkbox checked={props.picked} tabIndex={-1} aria-hidden className="pointer-events-none" />
      <span className="flex min-w-0 flex-1 items-center gap-1.5">
        <span className="min-w-0 break-words">
          <PlaceName provider={props.provider} name={props.place.name} />
          <span className="sr-only">{props.picked ? ", selected" : ""}</span>
        </span>
        {props.place.private ? <IconLock aria-label="Private" className="shrink-0 text-muted-foreground" /> : null}
      </span>
      {props.place.mapping ? (
        <span className={cn("shrink-0 text-xs", props.picked ? "text-foreground" : "text-muted-foreground")}>
          {props.picked ? `Moves from ${props.place.mapping.space.name}` : props.place.mapping.space.name}
        </span>
      ) : null}
    </CommandItem>
  )
}

type Group = {
  readonly install: ChannelInstallInfo
  readonly query: UseQueryResult<ChannelPlacePage> | undefined
  readonly free: ReadonlyArray<ChannelPlaceInfo>
  readonly taken: ReadonlyArray<ChannelPlaceInfo>
}

const placeKey = (installId: string, placeId: string) => `${installId} ${placeId}`

const kindOf = (kinds: ReadonlyArray<Channels.Provider>, current: Channels.Info | undefined) => {
  const only = kinds.length === 1 ? kinds.at(0) : undefined
  if (only) return Channels.byId[only]
  return kinds.length === 0 && current ? current : Channels.byId.slack
}

const emptyText = (group: Group, provider: Channels.Info, query: string) => {
  if (group.query?.isPending) return "Loading…"
  if (group.query?.error) return errorMessage(group.query.error, `Couldn’t list the ${provider.plural}.`)
  if (group.free.length + group.taken.length === 0) return `Every ${provider.noun} is already in this space.`
  if (group.free.length === 0 && !query.trim()) return `The other ${provider.plural} are in other spaces.`
  return `No matching ${provider.plural}.`
}

function PlaceList(props: {
  group: Group
  provider: Channels.Info
  picked: ReadonlySet<string>
  onToggle: (key: string) => void
}) {
  const group = props.group
  const [query, setQuery] = useState("")
  const [others, setOthers] = useState(false)
  const showOthers = others || query.trim() !== ""
  const rows = (places: ReadonlyArray<ChannelPlaceInfo>) =>
    places.map((place) => {
      const key = placeKey(group.install.id, place.id)
      return (
        <PlaceRow
          key={key}
          value={key}
          provider={group.install.provider}
          place={place}
          picked={props.picked.has(key)}
          onToggle={() => props.onToggle(key)}
        />
      )
    })
  return (
    <>
      <Command className={flatCommand}>
        <CommandInput value={query} onValueChange={setQuery} placeholder={`Search ${props.provider.plural}…`} />
        <CommandList className="h-72 pt-1">
          <CommandEmpty>{emptyText(group, props.provider, query)}</CommandEmpty>
          {group.free.length > 0 ? <CommandGroup className="p-0">{rows(group.free)}</CommandGroup> : null}
          {group.taken.length > 0 && !query.trim() ? (
            <Button
              variant="ghost"
              size="sm"
              aria-expanded={showOthers}
              className="mt-1 text-muted-foreground"
              onClick={() => setOthers((was) => !was)}
            >
              In other spaces · {group.taken.length}
              <IconChevronRight
                data-icon="inline-end"
                className={showOthers ? "rotate-90 transition-transform" : "transition-transform"}
              />
            </Button>
          ) : null}
          {group.taken.length > 0 && showOthers ? (
            <CommandGroup className="p-0">{rows(group.taken)}</CommandGroup>
          ) : null}
        </CommandList>
      </Command>
      <p className="text-xs text-muted-foreground">
        {group.install.provider === "slack" ? (
          <>
            Missing a channel? Run <code>/invite @Ren</code> in it.
          </>
        ) : (
          "Missing a repo? Give the Ren app access to it on GitHub."
        )}
      </p>
    </>
  )
}

function ProviderTabs(props: {
  groups: ReadonlyArray<Group>
  current: string
  pickedIn: (installId: string) => number
  onTab: (installId: string) => void
}) {
  if (props.groups.length < 2) return null
  return (
    <Tabs value={props.current} onValueChange={(value: string) => props.onTab(value)}>
      <PageTabsList aria-label="Provider">
        {props.groups.map((each) => (
          <PageTabsTrigger
            key={each.install.id}
            value={each.install.id}
            count={props.pickedIn(each.install.id) || undefined}
          >
            <ChannelMark provider={each.install.provider} className="size-4" />
            {Channels.byId[each.install.provider].title}
          </PageTabsTrigger>
        ))}
      </PageTabsList>
    </Tabs>
  )
}

function AddButton(props: {
  chosen: ReadonlyArray<ChannelMappingCreateInput>
  kind: Channels.Info
  saving: boolean
  onAdd: (picked: ReadonlyArray<ChannelMappingCreateInput>) => Promise<void>
}) {
  return (
    <Button
      disabled={props.chosen.length === 0 || props.saving}
      onClick={() => void props.onAdd(props.chosen).catch(() => undefined)}
    >
      {props.saving ? <Spinner data-icon="inline-start" /> : null}
      {props.chosen.length > 1 ? `Add ${props.chosen.length} ${props.kind.plural}` : `Add ${props.kind.noun}`}
    </Button>
  )
}

const chosenOf = (
  groups: ReadonlyArray<Group>,
  picked: ReadonlySet<string>,
  spaceId: string,
): ReadonlyArray<ChannelMappingCreateInput> =>
  groups.flatMap((each) =>
    [...each.free, ...each.taken].flatMap((place) => {
      if (!picked.has(placeKey(each.install.id, place.id))) return []
      return [
        place.mapping ? Channels.settingsOf(place.mapping) : { installId: each.install.id, place: place.id, spaceId },
      ]
    }),
  )

const movingOf = (groups: ReadonlyArray<Group>, picked: ReadonlySet<string>) =>
  groups.flatMap((each) =>
    each.taken.flatMap((place) =>
      place.mapping && picked.has(placeKey(each.install.id, place.id))
        ? [`${Channels.label(each.install.provider, place.name)} will stop reaching ${place.mapping.space.name}.`]
        : [],
    ),
  )

export function AddChannelsDialog(props: {
  spaceId: string
  installs: ReadonlyArray<ChannelInstallInfo>
  saving: boolean
  error: Error | null
  onAdd: (picked: ReadonlyArray<ChannelMappingCreateInput>) => Promise<void>
  onClose: () => void
}) {
  const { api } = RouterContext.useRouterContext()
  const places = useQueries({
    queries: props.installs.map((install) => Channels.placesOptions(api, install.id)),
  })
  const [picked, setPicked] = useState<ReadonlySet<string>>(() => new Set())
  const [tab, setTab] = useState(props.installs[0]?.id ?? "")
  const groups = props.installs.map((install, index): Group => {
    const listed = (places[index]?.data?.items ?? []).filter((place) => place.mapping?.space.id !== props.spaceId)
    return {
      install,
      query: places[index],
      free: listed.filter((place) => !place.mapping),
      taken: listed.filter((place) => place.mapping),
    }
  })
  const group = groups.find((each) => each.install.id === tab) ?? groups[0]
  const toggle = (key: string) =>
    setPicked((current) =>
      current.has(key) ? new Set([...current].filter((each) => each !== key)) : new Set([...current, key]),
    )
  const chosen = chosenOf(groups, picked, props.spaceId)
  const moving = movingOf(groups, picked)
  const provider = group ? Channels.byId[group.install.provider] : undefined
  const pickedIn = (installId: string) => [...picked].filter((key) => key.startsWith(`${installId} `)).length
  const kinds = [
    ...new Set(groups.filter((each) => pickedIn(each.install.id) > 0).map((each) => each.install.provider)),
  ]
  const kind = kindOf(kinds, provider)
  return (
    <Dialog open onOpenChange={(open) => (open || props.saving ? undefined : props.onClose())}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add channels</DialogTitle>
        </DialogHeader>
        {group && provider ? (
          <div className="flex flex-col gap-3">
            <ProviderTabs groups={groups} current={group.install.id} pickedIn={pickedIn} onTab={setTab} />
            <PlaceList key={group.install.id} group={group} provider={provider} picked={picked} onToggle={toggle} />
          </div>
        ) : (
          <EmptyState
            action={
              <Link to="/settings/channels" className={buttonVariants({ variant: "outline" })}>
                <IconAt data-icon="inline-start" />
                Open channel settings
              </Link>
            }
          >
            Connect Slack or GitHub first.
          </EmptyState>
        )}
        <output className="sr-only">{moving.join(" ")}</output>
        {props.error ? <FieldError>{errorMessage(props.error)}</FieldError> : null}
        <DialogFooter className={group ? undefined : "sm:justify-end"}>
          <DialogClose render={<Button variant="outline" />} disabled={props.saving}>
            Cancel
          </DialogClose>
          {group ? <AddButton chosen={chosen} kind={kind} saving={props.saving} onAdd={props.onAdd} /> : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

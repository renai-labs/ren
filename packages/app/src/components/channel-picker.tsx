import { useState, type ComponentProps, type ReactNode } from "react"
import type { ChannelInstallInfo, ChannelMappingInfo, SpaceInfo } from "@ren/client"
import { useQueries, type UseQueryResult } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { IconAt, IconChevronRight, IconLinkOff, IconLock } from "@tabler/icons-react"
import { Button, buttonVariants } from "@ren/ui/button"
import { CommandEmpty } from "@ren/ui/command"
import { Picker } from "./picker.js"
import { Field, FieldDescription, FieldLabel } from "@ren/ui/field"
import { toast } from "@ren/ui/sonner"
import { cn } from "cn"
import { Channels } from "../lib/channels.js"
import { errorMessage, feedback, reportFailure } from "../lib/errors.js"
import { RouterContext } from "../lib/router-context.js"
import { actionButton } from "./action-form.js"
import { EmptyState } from "./empty-state.js"
import { ViewTabs, SkeletonRows } from "./page.js"
import { PlaceName } from "./place-name.js"
import { Choice } from "./settings-shared.js"

type Target =
  | { spaceId: string; installs: ReadonlyArray<ChannelInstallInfo> }
  | { install: ChannelInstallInfo; spaces: ReadonlyArray<SpaceInfo>; mappings: ReadonlyArray<ChannelMappingInfo> }
type Group = ReturnType<typeof usePlaces>["groups"][number]

export const unlinkAction = { label: "Unlink", icon: IconLinkOff }

export function useMappingRemoval() {
  const remove = RouterContext.useAction((api) => api["channel-mapping"].remove)
  const restore = RouterContext.useAction((api) => api["channel-mapping"].create)
  const onRemove = (mapping: ChannelMappingInfo) => {
    const undo = () =>
      restore.mutate(Channels.settingsOf(mapping), {
        onError: reportFailure(`Couldn’t link ${mapping.placeName} again`),
      })
    const onSuccess = () =>
      toast.success(`${Channels.label(mapping.provider, mapping.placeName)} unlinked`, {
        duration: Infinity,
        action: { label: "Undo", onClick: undo },
      })
    remove.mutate({ id: mapping.id }, { onSuccess, onError: reportFailure(`Couldn’t unlink ${mapping.placeName}`) })
  }
  const fromSpace = (mapping: ChannelMappingInfo, space: string) => {
    const name = Channels.label(mapping.provider, mapping.placeName)
    return {
      ...unlinkAction,
      onSelect: () =>
        remove.mutateAsync({ id: mapping.id }, feedback(`${name} unlinked`, "Couldn’t unlink the channel")),
      confirm: {
        title: `Unlink ${name}?`,
        description: `Mentions of @Ren there stop reaching ${space}.`,
        action: unlinkAction.label,
      },
    }
  }
  return { table: { busy: remove.isPending || restore.isPending, onRemove }, fromSpace }
}

export function ChannelRetry(props: {
  query: Pick<UseQueryResult, "error" | "refetch">
  fallback?: string
  label?: string
}) {
  return (
    <>
      {errorMessage(props.query.error, props.fallback)}
      {actionButton(props.label ?? "Retry", () => void props.query.refetch(), { variant: "outline", size: "sm" })}
    </>
  )
}

type ChoiceProps = ComponentProps<typeof Choice<string>>
type MappingInput = Pick<ChoiceProps, "value" | "disabled" | "onChange">

export function MappingChoice({ children, empty, ...props }: ChoiceProps & { empty: string; children?: ReactNode }) {
  return (
    <Field>
      <FieldLabel>{props.label}</FieldLabel>
      <Choice {...props} className="w-full" options={[{ value: "", label: empty }, ...props.options]} />
      {children}
    </Field>
  )
}

export function MappingSpace({ spaces, ...props }: MappingInput & { spaces: ReadonlyArray<SpaceInfo> }) {
  const options = spaces.map(({ id, name }) => ({ value: id, label: name }))
  return (
    <MappingChoice {...props} label="Space" empty="Choose a space" options={options}>
      {!spaces.length ? <FieldDescription>Join or create a space first.</FieldDescription> : null}
    </MappingChoice>
  )
}

const invite = (
  <>
    Missing a channel? Run <code>/invite @Ren</code> in it.
  </>
)

function placeChoice({ id, place, provider, mapping }: Group["free"][number], selection: ReadonlySet<string>) {
  const picked = selection.has(id)
  return {
    id,
    name: place.name,
    content: (
      <span className="flex min-w-0 flex-1 items-center gap-1.5">
        <span className="min-w-0 break-words">
          <PlaceName provider={provider.id} name={place.name} />
          <span className="sr-only">{picked ? ", selected" : ""}</span>
        </span>
        {place.private ? <IconLock aria-label="Private" className="shrink-0 text-muted-foreground" /> : null}
      </span>
    ),
    detail: mapping ? (
      <span className={cn("shrink-0 text-xs", picked ? "text-foreground" : "text-muted-foreground")}>
        {picked ? `Moves from ${mapping.space.name}` : mapping.space.name}
      </span>
    ) : null,
  }
}

function usePlaces(target: Target, picked: ReadonlySet<string>) {
  const { client } = RouterContext.useRouterContext()
  const scoped = "spaceId" in target
  const installs = scoped ? target.installs : [target.install]
  const linked = new Set(scoped ? [] : target.mappings.map((mapping) => mapping.place))
  const queries = useQueries({ queries: installs.map((install) => Channels.placesOptions(client, install.id)) })
  const [tab, setTab] = useState(installs.at(0)?.id)
  const groups = installs.map(({ id, provider: providerId }, index) => {
    const provider = Channels.byId[providerId]
    const query = queries[index]
    const places = (query?.data ?? [])
      .filter((place) => (scoped ? place.mapping?.space.id !== target.spaceId : !linked.has(place.id)))
      .map((place) => {
        const key = scoped ? `${id} ${place.id}` : place.id
        return { id: key, installId: id, provider, place, mapping: scoped ? place.mapping : null }
      })
    const { free = [], taken = [] } = Object.groupBy(places, (item) => (item.mapping ? "taken" : "free"))
    const selected = [...free, ...taken].filter((item) => picked.has(item.id))
    return { id, provider, query, free, taken, selected, scoped }
  })
  const group = groups.find((each) => each.id === tab) ?? groups.at(0)
  const selected = groups.flatMap((each) => each.selected)
  const provider = (selected.at(0) ?? group)?.provider ?? Channels.byId.slack
  const kind = selected.every((item) => item.provider === provider) ? provider : Channels.byId.slack
  return { groups, group, setTab, selected, kind }
}

function Places(props: { group: Group; batch: ReturnType<typeof Picker.useBatch> }) {
  const { scoped, query: listed, free, taken, provider } = props.group
  const [query, setQuery] = useState("")
  const [others, setOthers] = useState(false)
  const searching = Boolean(query.trim())
  const empty = () => {
    if (listed?.isPending) return "Loading…"
    if (listed?.error) return errorMessage(listed.error, `Couldn’t list the ${provider.plural}.`)
    if (!free.length && !taken.length)
      return `Every ${provider.noun} is already ${scoped ? "in this space" : "linked"}.`
    if (!free.length && !searching) return `The other ${provider.plural} are in other spaces.`
    return `No matching ${provider.plural}.`
  }
  const { picked, toggle } = props.batch
  const rows = (items: Group["free"]) => {
    const choices = items.map((item) => placeChoice(item, picked))
    return <Picker.Group choices={choices} value={picked} onSelect={(item) => toggle(item.id)} />
  }
  return (
    <Picker.SearchList
      value={query}
      onValueChange={setQuery}
      aria-label={scoped ? undefined : `Search ${provider.plural}`}
      placeholder={`Search ${provider.plural}…`}
      className={scoped ? "h-72 pt-1" : "pt-1"}
    >
      <CommandEmpty>{empty()}</CommandEmpty>
      {free.length || !scoped ? rows(free) : null}
      {taken.length && !searching ? (
        <Button
          variant="ghost"
          size="sm"
          aria-expanded={others}
          className="mt-1 text-muted-foreground"
          onClick={() => setOthers((was) => !was)}
        >
          In other spaces · {taken.length}
          <IconChevronRight
            data-icon="inline-end"
            className={others ? "rotate-90 transition-transform" : "transition-transform"}
          />
        </Button>
      ) : null}
      {taken.length && (others || searching) ? rows(taken) : null}
    </Picker.SearchList>
  )
}

export function ChannelSetup(props: { provider?: "github"; children: ReactNode }) {
  const link = props.provider
    ? { to: "/settings/channels/$provider" as const, params: { provider: props.provider } }
    : { to: "/settings/channels" as const }
  const provider = props.provider && Channels.byId[props.provider]
  const Icon = provider?.Mark ?? IconAt
  const action = (
    <Link {...link} className={buttonVariants({ variant: "outline" })}>
      <Icon data-icon="inline-start" />
      {provider ? `Connect ${provider.title}` : "Open channel settings"}
    </Link>
  )
  return <EmptyState action={action}>{props.children}</EmptyState>
}

export function ChannelPicker(props: Target & { onClose: () => void }) {
  const create = RouterContext.useRouterContext().api["channel-mapping"].create
  const write = RouterContext.useWrite()
  const batch = Picker.useBatch()
  const { groups, group, setTab, selected, kind } = usePlaces(props, batch.picked)
  const noun = selected.length > 1 ? `${selected.length} ${kind.plural}` : kind.noun
  const scoped = "spaceId" in props
  const [destination, setDestination] = useState("")
  const spaceId = scoped ? props.spaceId : destination
  const [error, setError] = useState<string>()
  const submit = async () => {
    setError(undefined)
    const byKey = new Map(selected.map((item) => [item.id, item]))
    const ordered = scoped ? selected : [...batch.picked].flatMap((key) => byKey.get(key) ?? [])
    const { failures } = await batch.save(ordered, ({ installId, place, mapping }) => {
      if (mapping) return write(create, { ...Channels.settingsOf(mapping), spaceId })
      const input = { installId, place: place.id, spaceId }
      return write(create, scoped ? input : { ...input, fallback: false, triggers: [] })
    })
    const failed = failures.at(0)
    if (failed) return setError(errorMessage(failed.reason, scoped ? undefined : "Couldn’t link. Try again."))
    const one = scoped ? "Channel" : `${kind.title} ${kind.noun}`
    const many = scoped ? `${selected.length} channels` : noun
    toast.success(`${selected.length > 1 ? many : one} linked`)
    props.onClose()
  }
  const moving = selected.flatMap(({ place, provider, mapping }) =>
    mapping ? [`${Channels.label(provider.id, place.name)} will stop reaching ${mapping.space.name}.`] : [],
  )
  const list = () => {
    if (!group) return <ChannelSetup>Connect Slack or GitHub first.</ChannelSetup>
    if (!scoped && group.query?.isPending) return <SkeletonRows count={4} label={`Loading ${kind.plural}`} />
    if (!scoped && group.query?.isError)
      return (
        <p className="flex items-center gap-3 text-sm text-destructive">
          <ChannelRetry query={group.query} />
        </p>
      )
    const places = <Places key={group.id} group={group} batch={batch} />
    if (!scoped) return places
    const tabs = Object.fromEntries(
      groups.map(({ id, provider, selected }) => [
        id,
        [provider.title, selected.length || undefined, <provider.Mark key={id} className="size-4" />] as const,
      ]),
    )
    return (
      <div className="flex flex-col gap-3">
        {groups.length > 1 ? <ViewTabs label="Provider" value={group.id} onChange={setTab} items={tabs} /> : null}
        {places}
        <p className="text-xs text-muted-foreground">
          {group.provider.id === "slack" ? invite : "Missing a repo? Give the Ren app access to it on GitHub."}
        </p>
      </div>
    )
  }
  return (
    <Picker.Dialog
      onClose={props.onClose}
      error={error}
      title={`Add ${scoped ? "channels" : kind.plural}`}
      description={!scoped && kind.id === "slack" ? invite : null}
      action={group && `${scoped ? "Add" : "Link"} ${noun}`}
      pending={batch.saving}
      disabled={!spaceId || !selected.length}
      onSubmit={() => void submit()}
    >
      {list()}
      {scoped ? (
        <output className="sr-only">{moving.join(" ")}</output>
      ) : (
        <MappingSpace spaces={props.spaces} value={spaceId} disabled={batch.saving} onChange={setDestination} />
      )}
    </Picker.Dialog>
  )
}

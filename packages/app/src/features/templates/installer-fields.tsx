import type { ChannelInstallInfo, ChannelPlaceInfo } from "@ren/client"
import { useQuery } from "@tanstack/react-query"
import {
  IconBuildingFactory2,
  IconChartLine,
  IconCode,
  IconLifebuoy,
  IconNews,
  IconPalette,
  IconSelector,
  IconWorldSearch,
} from "@tabler/icons-react"
import { IconAgent } from "@ren/ui/heroicons"
import { Button } from "@ren/ui/button"
import { Checkbox } from "@ren/ui/checkbox"
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@ren/ui/command"
import { Field, FieldError } from "@ren/ui/field"
import { Popover, PopoverContent, PopoverTrigger } from "@ren/ui/popover"
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@ren/ui/select"
import { Switch } from "@ren/ui/switch"
import { cn } from "cn"
import type { ReactNode } from "react"
import { GitHubMark, SlackMark } from "../../icons/brands.js"
import { Channels } from "../../lib/channels.js"
import { errorMessage } from "../../lib/errors.js"
import { RouterContext } from "../../lib/router-context.js"
import { installsFor, placeLabel, type Binding, type Entry } from "./installer.js"

type Provider = "github" | "slack"

const marks = { github: GitHubMark, slack: SlackMark } as const

const categoryIcons: Readonly<Record<string, ReactNode>> = {
  engineering: <IconCode className="size-8" stroke={1.5} />,
  support: <IconLifebuoy className="size-8" stroke={1.5} />,
  sales: <IconChartLine className="size-8" stroke={1.5} />,
  marketing: <IconNews className="size-8" stroke={1.5} />,
  research: <IconWorldSearch className="size-8" stroke={1.5} />,
  design: <IconPalette className="size-8" stroke={1.5} />,
}

function ProviderMark(props: { provider: Provider; className?: string }) {
  const Mark = marks[props.provider]
  return <Mark className={props.className} />
}

export function TemplateGlyph(props: { entry: Entry }) {
  return (
    <span className="flex text-foreground" aria-hidden="true">
      {Object.values(props.entry.listing.categories)
        .flat()
        .map((category) => categoryIcons[category.toLowerCase()])
        .find((icon) => icon !== undefined) ??
        (props.entry.fragment.factory ? (
          <IconBuildingFactory2 className="size-8" stroke={1.5} />
        ) : (
          <IconAgent className="size-8" />
        ))}
    </span>
  )
}

export function GridRow(props: { label: string; section?: boolean; children: ReactNode }) {
  return (
    <>
      <dt
        className={cn("pt-0.5 text-xs text-muted-foreground sm:pr-5", props.section && "sm:border-t sm:pt-[1.375rem]")}
      >
        {props.label}
      </dt>
      <dd className={cn("flex min-w-0 flex-col gap-3", props.section && "sm:border-t sm:pt-5")}>{props.children}</dd>
    </>
  )
}

export function Item(props: { name: ReactNode; meta?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex min-w-0 items-center gap-4">
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex min-w-0 items-center gap-2.5 text-sm font-medium break-words">{props.name}</span>
        {props.meta ? <span className="text-xs/5 text-pretty text-muted-foreground">{props.meta}</span> : null}
      </div>
      {props.action ? <div className="shrink-0">{props.action}</div> : null}
    </div>
  )
}

export function SwitchItem(props: {
  name: string
  meta: ReactNode
  note?: string | undefined
  checked: boolean
  disabled: boolean
  onChange: (checked: boolean) => void
}) {
  return (
    <div className="flex items-start gap-4">
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-sm font-medium break-words">{props.name}</span>
        <span className="text-xs/5 text-pretty text-muted-foreground">{props.meta}</span>
        {props.note ? <span className="text-xs/5 text-pretty text-muted-foreground">{props.note}</span> : null}
      </div>
      <Switch
        className="mt-0.5"
        checked={props.checked}
        disabled={props.disabled}
        onCheckedChange={props.onChange}
        aria-label={`Turn on ${props.name} after the install`}
      />
    </div>
  )
}

function AccountSelect(props: {
  provider: Provider
  installs: ReadonlyArray<ChannelInstallInfo>
  value: string
  disabled: boolean
  onChange: (installId: string) => void
}) {
  const title = Channels.byId[props.provider].title
  return (
    <Select
      items={props.installs.map((install) => ({ value: install.id, label: install.name }))}
      value={props.value || null}
      onValueChange={(value) => {
        if (typeof value === "string") props.onChange(value)
      }}
      disabled={props.disabled}
    >
      <SelectTrigger aria-label={`${title} account`} className="w-full">
        <SelectValue placeholder={`Choose a ${title} account`} />
      </SelectTrigger>
      <SelectContent>
        <SelectGroup>
          {props.installs.map((install) => (
            <SelectItem key={install.id} value={install.id}>
              {install.name}
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  )
}

const placeSummary = (names: ReadonlyArray<string>) => {
  const first = names.at(0)
  if (first === undefined) return
  return names.length === 1 ? first : `${first} +${names.length - 1}`
}

function PlaceItem(props: { provider: Provider; place: ChannelPlaceInfo; picked: boolean; onToggle: () => void }) {
  return (
    // ast-grep-ignore: require-item-group -- rows render inside the picker's CommandGroup
    <CommandItem value={props.place.id} keywords={[props.place.name]} onSelect={props.onToggle}>
      <Checkbox checked={props.picked} tabIndex={-1} aria-hidden className="pointer-events-none" />
      <span className="min-w-0 flex-1 truncate">{placeLabel(props.provider, props.place)}</span>
    </CommandItem>
  )
}

function PlacePicker(props: {
  provider: Provider
  installId: string
  value: ReadonlyArray<string>
  invalid: true | undefined
  disabled: boolean
  onChange: (places: ReadonlyArray<string>) => void
}) {
  const { client } = RouterContext.useRouterContext()
  const info = Channels.byId[props.provider]
  const places = useQuery({
    ...Channels.availablePlacesOptions(client, props.installId),
    enabled: props.installId !== "",
  })
  const items = places.data ?? []
  const chosen = new Set(props.value)
  const summary = placeSummary(items.filter((each) => chosen.has(each.id)).map((each) => each.name))
  const toggle = (id: string) =>
    props.onChange(chosen.has(id) ? props.value.filter((each) => each !== id) : [...props.value, id])
  return (
    <>
      <Popover>
        <PopoverTrigger
          disabled={props.disabled || !places.isSuccess}
          aria-invalid={props.invalid}
          aria-label={summary ? `${info.plural}: ${summary}` : `Choose ${info.plural}`}
          render={
            <Button
              variant="outline"
              className="w-full max-w-72 justify-start gap-2 border-input px-2.5 font-normal aria-invalid:border-destructive"
            />
          }
        >
          <ProviderMark provider={props.provider} className="size-4 shrink-0 text-muted-foreground" />
          <span className={cn("min-w-0 flex-1 truncate text-left", !summary && "text-muted-foreground")}>
            {places.isPending ? "Loading…" : (summary ?? `Choose ${info.plural}`)}
          </span>
          <IconSelector className="size-4 shrink-0 text-muted-foreground" />
        </PopoverTrigger>
        <PopoverContent align="start" className="w-(--anchor-width) p-0">
          <Command className="rounded-lg bg-transparent">
            <CommandInput placeholder={`Search ${info.plural}…`} />
            <CommandList className="max-h-64">
              <CommandEmpty>{`Ren found no ${info.plural}.`}</CommandEmpty>
              <CommandGroup>
                {items.map((place) => (
                  <PlaceItem
                    key={place.id}
                    provider={props.provider}
                    place={place}
                    picked={chosen.has(place.id)}
                    onToggle={() => toggle(place.id)}
                  />
                ))}
              </CommandGroup>
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
      {places.isError ? (
        <FieldError className="flex items-center gap-2">
          {errorMessage(places.error, `Ren couldn’t load your ${info.plural}.`)}
          <Button variant="outline" size="sm" type="button" onClick={() => void places.refetch()}>
            {`Load ${info.plural} again`}
          </Button>
        </FieldError>
      ) : null}
    </>
  )
}

export function ChannelBindingField(props: {
  channel: Entry["fragment"]["channels"][string]
  installs: ReadonlyArray<ChannelInstallInfo>
  binding: Binding | undefined
  problem: string | undefined
  disabled: boolean
  onChange: (binding: Binding) => void
}) {
  const provider = props.channel.kind
  const installs = installsFor(props.installs, provider)
  const chosen = installs.find((install) => install.id === props.binding?.installId)
  const installId = chosen?.id ?? installs.at(0)?.id ?? ""
  const invalid = props.problem === undefined ? undefined : true
  return (
    <Field data-invalid={invalid} className="gap-2">
      {installs.length > 1 ? (
        <AccountSelect
          provider={provider}
          installs={installs}
          value={installId}
          disabled={props.disabled}
          onChange={(value) => props.onChange({ installId: value, places: [] })}
        />
      ) : null}
      <PlacePicker
        provider={provider}
        installId={installId}
        value={chosen ? (props.binding?.places ?? []) : []}
        invalid={invalid}
        disabled={props.disabled}
        onChange={(places) => props.onChange({ installId, places })}
      />
      {props.problem ? <FieldError>{props.problem}</FieldError> : null}
    </Field>
  )
}

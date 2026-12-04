import type { ChannelInstallInfo, ChannelPlaceInfo } from "@ren/client"
import { useMutation, useQuery } from "@tanstack/react-query"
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
import { Field, FieldDescription, FieldError, FieldLabel, FieldLegend, FieldSet, FieldTitle } from "@ren/ui/field"
import { Input } from "@ren/ui/input"
import { Popover, PopoverContent, PopoverTrigger } from "@ren/ui/popover"
import { RadioGroup, RadioGroupItem } from "@ren/ui/radio-group"
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@ren/ui/select"
import { Spinner } from "@ren/ui/spinner"
import { toast } from "@ren/ui/sonner"
import { Switch } from "@ren/ui/switch"
import { cn } from "cn"
import type { ComponentType, ReactNode } from "react"
import { GitHubMark, SlackMark } from "../../icons/brands.js"
import { Channels } from "../../lib/channels.js"
import { errorMessage } from "../../lib/errors.js"
import { RouterContext } from "../../lib/router-context.js"
import { installsFor, placeLabel, type Binding, type Entry, type SetupSetting } from "./installer.js"

export type Icon = ComponentType<{ className?: string }>

type Provider = "github" | "slack"

const marks = { github: GitHubMark, slack: SlackMark } as const

const categoryIcons: Readonly<Record<string, ReactNode>> = {
  engineering: <IconCode className="size-6" />,
  support: <IconLifebuoy className="size-6" />,
  sales: <IconChartLine className="size-6" />,
  marketing: <IconNews className="size-6" />,
  research: <IconWorldSearch className="size-6" />,
  design: <IconPalette className="size-6" />,
}

function ProviderMark(props: { provider: Provider; className?: string }) {
  const Mark = marks[props.provider]
  return <Mark className={props.className} />
}

const templateGlyph = (entry: Entry) =>
  Object.values(entry.listing.categories)
    .flat()
    .map((category) => categoryIcons[category.toLowerCase()])
    .find((icon) => icon !== undefined) ??
  (entry.fragment.factory ? <IconBuildingFactory2 className="size-6" /> : <IconAgent className="size-6" />)

export function TemplateIcon(props: { entry: Entry; className?: string }) {
  const provider = Object.values(props.entry.fragment.channels).at(0)?.kind
  return (
    <span
      className={cn(
        "relative grid size-12 shrink-0 place-items-center rounded-2xl bg-muted text-foreground shadow-xs ring-1 ring-foreground/10",
        props.className,
      )}
      aria-hidden="true"
    >
      {templateGlyph(props.entry)}
      {provider ? (
        <span className="absolute -right-1.5 -bottom-1.5 grid size-6 place-items-center rounded-full bg-background ring-1 ring-foreground/10">
          <ProviderMark provider={provider} className="size-3.5" />
        </span>
      ) : null}
    </span>
  )
}

export function IncludedRow(props: {
  icon: Icon
  title: ReactNode
  description?: string | null | undefined
  control?: ReactNode
}) {
  const Glyph = props.icon
  return (
    <li className={cn("flex min-h-8 gap-3", props.description ? "items-start" : "items-center")}>
      {props.control}
      <span
        className="grid size-8 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground"
        aria-hidden="true"
      >
        <Glyph className="size-4" />
      </span>
      <div className={cn("flex min-w-0 flex-1 flex-col gap-0.5", props.description && "pt-px")}>
        <div className="min-w-0 text-sm font-medium break-words">{props.title}</div>
        {props.description ? <p className="text-xs/5 text-pretty text-muted-foreground">{props.description}</p> : null}
      </div>
    </li>
  )
}

export function ProviderRow(props: { provider: Provider; status: string; action?: ReactNode }) {
  return (
    <div className="flex min-h-8 items-center gap-3">
      <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-muted" aria-hidden="true">
        <ProviderMark provider={props.provider} className="size-4.5" />
      </span>
      <div className="flex min-w-0 flex-1 flex-col">
        <p className="text-sm font-medium">{Channels.byId[props.provider].title}</p>
        <p className="truncate text-xs/5 text-muted-foreground">{props.status}</p>
      </div>
      {props.action}
    </div>
  )
}

const connected = (tab: Window | null, check: () => Promise<boolean>) =>
  new Promise<void>((resolve) => {
    let tries = 0
    const timer = setInterval(() => {
      tries += 1
      void check().then((done) => {
        if (!done && tab?.closed === false && tries < 150) return
        clearInterval(timer)
        if (done) tab?.close()
        resolve()
      })
    }, 2000)
  })

export function ConnectButton(props: { provider: Provider }) {
  const context = RouterContext.useRouterContext()
  const api = context.api
  const check = async () => {
    const installs = await context.queryClient.query({ ...Channels.installsOptions(api), staleTime: 0 })
    return installsFor(installs.items, props.provider).length > 0
  }
  const start = useMutation(api["channel-connect"]["channel-install"].start.mutationOptions())
  const wait = useMutation({ mutationFn: (tab: Window | null) => connected(tab, check) })
  const title = Channels.byId[props.provider].title
  const busy = start.isPending || wait.isPending
  return (
    <Button
      size="sm"
      type="button"
      className="shrink-0"
      disabled={busy}
      onClick={() => {
        const tab = context.platform.blankPopup?.() ?? context.platform.blankTab?.() ?? null
        start.mutate(
          { provider: props.provider },
          {
            onSuccess: (result) => {
              if (tab) tab.location.href = result.redirectUrl
              else context.platform.openExternal(result.redirectUrl)
              wait.mutate(tab)
            },
            onError: (error) => {
              tab?.close()
              toast.error(`Couldn’t connect ${title}`, { description: errorMessage(error), duration: Infinity })
            },
          },
        )
      }}
    >
      {busy ? <Spinner data-icon="inline-start" /> : null}
      {busy ? "Connecting…" : "Connect"}
    </Button>
  )
}

type SetupProps = {
  settingKey: string
  setting: SetupSetting
  value: string
  disabled: boolean
  onChange: (value: string) => void
}

const optionsOf = (setting: SetupSetting) =>
  Object.entries(setting.options ?? {}).map(([key, option]) => ({ value: key, label: option.label }))

function TimezoneField(props: SetupProps) {
  const id = `setup-${props.settingKey}`
  return (
    <Field>
      <FieldLabel htmlFor={id}>{props.setting.label}</FieldLabel>
      <Input
        id={id}
        value={props.value}
        disabled={props.disabled}
        placeholder="Europe/London"
        onChange={(event) => props.onChange(event.target.value)}
      />
      <FieldDescription>Use an IANA time zone, such as Europe/London.</FieldDescription>
    </Field>
  )
}

function ChoiceCards(props: SetupProps) {
  const id = `setup-${props.settingKey}`
  return (
    <FieldSet className="gap-2.5">
      <FieldLegend variant="label" className="mb-0">
        {props.setting.label}
      </FieldLegend>
      <RadioGroup
        value={props.value}
        disabled={props.disabled}
        className="gap-2"
        onValueChange={(value) => {
          if (typeof value === "string") props.onChange(value)
        }}
      >
        {optionsOf(props.setting).map((option) => (
          <FieldLabel key={option.value} htmlFor={`${id}-${option.value}`} className="bg-background">
            <Field orientation="horizontal" className="gap-2.5">
              <RadioGroupItem id={`${id}-${option.value}`} value={option.value} />
              <FieldTitle className="font-normal">{option.label}</FieldTitle>
            </Field>
          </FieldLabel>
        ))}
      </RadioGroup>
    </FieldSet>
  )
}

function ChoiceSelect(props: SetupProps) {
  const id = `setup-${props.settingKey}`
  const options = optionsOf(props.setting)
  return (
    <Field>
      <FieldLabel htmlFor={id}>{props.setting.label}</FieldLabel>
      <Select
        items={options}
        value={props.value || null}
        onValueChange={(value) => {
          if (typeof value === "string") props.onChange(value)
        }}
        disabled={props.disabled}
      >
        <SelectTrigger id={id} className="w-full">
          <SelectValue placeholder="Choose an option" />
        </SelectTrigger>
        <SelectContent>
          <SelectGroup>
            {options.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
    </Field>
  )
}

const toggleOf = (setting: SetupSetting) => {
  const options = Object.entries(setting.options ?? {})
  const off = options.find(([, option]) => Array.isArray(option.value) && option.value.length === 0)
  const on = options.find(([, option]) => Array.isArray(option.value) && option.value.length > 0)
  return setting.target.kind === "channel.triggers" && options.length === 2 && off && on ? { on, off } : undefined
}

function TriggerSwitch(props: SetupProps & { provider: Provider }) {
  const { api } = RouterContext.useRouterContext()
  const offered = useQuery(api["channel-connect"]["channel-provider"].list.queryOptions())
  const toggle = toggleOf(props.setting)
  if (!toggle) return null
  const onValue = toggle.on[1].value
  const trigger = offered.data?.items
    .find((each) => each.id === props.provider)
    ?.triggers.find((each) => Array.isArray(onValue) && each.id === onValue.at(0))
  const id = `setup-${props.settingKey}`
  return (
    <Field orientation="horizontal" className="items-start gap-3">
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <FieldLabel htmlFor={id}>{trigger?.title ?? toggle.on[1].label}</FieldLabel>
        <FieldDescription className="text-xs/5">Off: {toggle.off[1].label.toLowerCase()}.</FieldDescription>
      </div>
      <Switch
        id={id}
        className="mt-0.5"
        checked={props.value === toggle.on[0]}
        disabled={props.disabled}
        onCheckedChange={(checked) => props.onChange(checked ? toggle.on[0] : toggle.off[0])}
      />
    </Field>
  )
}

export function SetupField(props: SetupProps & { provider?: Provider }) {
  if (props.setting.type === "timezone") return <TimezoneField {...props} />
  if (props.provider && toggleOf(props.setting)) return <TriggerSwitch {...props} provider={props.provider} />
  if (optionsOf(props.setting).length <= 4) return <ChoiceCards {...props} />
  return <ChoiceSelect {...props} />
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
      <SelectTrigger aria-label={`${title} account`} className="w-full bg-background">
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
  id: string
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
          id={props.id}
          disabled={props.disabled || !places.isSuccess}
          aria-invalid={props.invalid}
          render={
            <Button
              variant="outline"
              className="w-full justify-start gap-2 border-input bg-card px-2.5 font-normal aria-invalid:border-destructive"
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
  slug: string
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
    <Field data-invalid={invalid}>
      <FieldLabel htmlFor={`channel-${props.slug}`}>{provider === "github" ? "Repositories" : "Channels"}</FieldLabel>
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
        id={`channel-${props.slug}`}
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

import { useRef, useState, type KeyboardEvent, type ReactNode } from "react"
import { IconCheck, IconChevronDown, IconChevronRight } from "@tabler/icons-react"
import { ModelChoice } from "@ren/chat"
import type { SessionModel as ModelSetting } from "@ren/client"
import { ModelTypes } from "@ren/schema/model-types"
import type { Models } from "@ren/schema/models"
import type { Provider } from "@ren/schema/provider"
import type { SessionModel } from "@ren/schema/session/model"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@ren/ui/dropdown-menu"
import { Button } from "@ren/ui/button"
import { InputGroupButton } from "@ren/ui/input-group"
import { Popover, PopoverContent } from "@ren/ui/popover"
import { Separator } from "@ren/ui/separator"
import { Loading } from "@ren/ui/loading"
import { cn } from "cn"
import { ChatPreferences } from "../lib/chat-preferences.js"
import { formatPrice, modelKey } from "../lib/format.js"
import { Preference } from "../lib/preference.js"
import { PaletteDialog, PaletteEmpty, PaletteHeading } from "./palette.js"
import { ProviderMark } from "./provider-mark.js"
import { useProviderLogos } from "../lib/use-provider-logo.js"

type Choice = SessionModel.Choice & Partial<Pick<Provider.Choice, "payer" | "problem">>

export const modelRef = (model: ModelSetting): SessionModel.Ref => ({
  id: model.modelId,
  providerID: model.endpointId,
  ...(model.variant && { variant: model.variant }),
})

export const modelSetting = (model: SessionModel.Ref): ModelSetting => ({
  endpointId: model.providerID,
  modelId: model.id,
  ...(model.variant && { variant: model.variant }),
})

const capitalize = (word: string) => word.charAt(0).toUpperCase() + word.slice(1)

const providerOf = (model: Choice) => model.providerName ?? capitalize(model.providerID)

const providerLabel = (model: Choice) =>
  model.method
    ? `${providerOf(model)} (${model.method === "subscription" ? "subscription" : "key"})`
    : providerOf(model)

const unsupported = (model: Choice) => model.problem?.status === "unsupported"

export const payerLabel = (model: Choice) => {
  if (model.payer === "ren") return "Ren credits"
  if (model.method === "subscription") return `The ${providerOf(model)} plan`
  return `Your ${providerOf(model)} account`
}

const units: Readonly<Record<Models.Rate["per"], string>> = {
  image: "image",
  second: "second",
  minute: "minute",
  character_million: "1M characters",
  token_million: "1M tokens",
}

export const rateLabel = (rate: Models.Rate) => `${formatPrice(rate.usd)} / ${units[rate.per]}`

export const priceLabel = (model: Choice) => {
  if (model.free) return "Free"
  if (model.payer && model.method === "subscription") return "In the plan"
  if (model.rate) return rateLabel(model.rate)
  return model.price && `${formatPrice(model.price.input)} / ${formatPrice(model.price.output)}`
}

const normalize = (value: string) =>
  value
    .toLowerCase()
    .replaceAll(/[^\p{Letter}\p{Number}]+/gu, " ")
    .trim()
    .replaceAll(/\s+/gu, " ")

const matches = (query: string, model: Choice) => {
  const words = normalize(query).split(" ").filter(Boolean)
  const text = normalize([model.name, model.id, providerLabel(model)].join(" "))
  const compact = text.replaceAll(" ", "")
  return words.every((word) => text.includes(word) || compact.includes(word))
}

interface Group {
  readonly key: string
  readonly title: string
  readonly providerID?: string
  readonly section: boolean
  readonly models: ReadonlyArray<Choice>
  readonly more: number
}

const groupsOf = (
  models: ReadonlyArray<Choice>,
  input: { readonly query: string; readonly recent: ReadonlyArray<string>; readonly expanded: ReadonlySet<string> },
): ReadonlyArray<Group> => {
  const shown = models
    .filter((model) => matches(input.query, model))
    .toSorted(
      (a, b) =>
        (a.rank ?? Number.MAX_SAFE_INTEGER) - (b.rank ?? Number.MAX_SAFE_INTEGER) || a.name.localeCompare(b.name),
    )
  const byKey = new Map(shown.map((model) => [modelKey(model), model]))
  const searching = input.query.trim() !== ""
  const recent = searching ? [] : input.recent.flatMap((key) => byKey.get(key) ?? [])
  const listed = new Set(recent.map(modelKey))
  const byProvider = Map.groupBy(
    shown.filter((model) => !listed.has(modelKey(model))),
    providerLabel,
  )
  const providers = [...byProvider.keys()]
  return [
    ...(recent.length ? [{ key: "recent", title: "Recent", section: true, models: recent, more: 0 }] : []),
    ...providers.flatMap((provider) => {
      const own = byProvider.get(provider) ?? []
      const first = own.at(0)
      const featured = own.filter((model) => model.featured)
      const folded = !searching && featured.length > 0 && !input.expanded.has(provider)
      const models = folded ? featured : own
      return first
        ? [
            {
              key: provider,
              title: provider,
              providerID: first.providerID,
              section: false,
              models,
              more: own.length - models.length,
            },
          ]
        : []
    }),
  ]
}

function Highlight(props: { text: string; query: string }) {
  const words = props.query
    .toLowerCase()
    .split(/\s+/u)
    .filter(Boolean)
    .map((word) => word.replaceAll(/[.*+?^${}()|[\]\\]/gu, "\\$&"))
  if (words.length === 0) return props.text
  const parts = props.text.split(new RegExp(`(${words.join("|")})`, "iu"))
  // oxlint-disable-next-line ren/no-comments -- Odd parts are the matches; each part's key is where it starts in the text.
  const starts = parts.map((_, index) => parts.slice(0, index).join("").length)
  return parts.map((part, index) =>
    index % 2 === 1 ? (
      <span key={`match-${starts[index]}`} className="text-link">
        {part}
      </span>
    ) : (
      part
    ),
  )
}

interface Picker {
  readonly current: Choice | undefined
  readonly listed: boolean
  readonly variant: string | undefined
  readonly isCurrent: (model: Choice) => boolean
  readonly variantOf: (model: Choice) => string | undefined
  readonly pick: (model: Choice, variant?: string) => void
}

const usePicker = (
  models: ReadonlyArray<Choice>,
  value: SessionModel.Ref | undefined,
  onChange: (model: SessionModel.Ref) => void,
  options: { readonly remember: boolean },
): Picker => {
  const recent = Preference.usePreference(ChatPreferences.modelRecent)
  const setPreference = Preference.useSetPreference()
  const shown = ModelChoice.chip(models, value)
  const key = shown && modelKey(shown.model)
  const variant = value?.variant ?? shown?.model.variants.at(0)?.id
  return {
    current: shown?.model,
    listed: shown?.listed ?? true,
    variant,
    isCurrent: (model) => modelKey(model) === key,
    variantOf: (model) => (modelKey(model) === key ? variant : ModelChoice.defaultEffort(model, undefined)),
    pick: (model, next) => {
      if (options.remember)
        setPreference(
          ChatPreferences.modelRecent,
          [modelKey(model), ...recent.filter((each) => each !== modelKey(model))].slice(0, 5),
        )
      onChange(ModelChoice.choose(model, next ?? (modelKey(model) === key ? variant : undefined)))
    },
  }
}

const chipClass = "min-w-0 justify-start font-normal text-muted-foreground"

function ModelChip(props: { picker: Picker; disabled?: boolean | undefined; onOpen: () => void }) {
  const current = props.picker.current
  if (!current) return null
  return (
    <InputGroupButton
      size="sm"
      disabled={props.disabled}
      title={props.picker.listed ? providerLabel(current) : `${current.name} isn’t available anymore`}
      aria-label={`Choose model, ${current.name}${props.picker.listed ? "" : ", not available"}`}
      aria-haspopup="dialog"
      className={cn(chipClass, "max-w-72 shrink")}
      onMouseDown={(event) => event.preventDefault()}
      onClick={props.onOpen}
    >
      {/* oxlint-disable-next-line ren/no-comments -- Provider / Model: the provider shrinks first, so the model's name stays whole on a narrow composer. */}
      <span className="flex min-w-0 items-center whitespace-nowrap">
        <bdi className="min-w-0 shrink-2 truncate text-muted-foreground/60">{providerOf(current)}</bdi>
        <span aria-hidden className="mx-1 text-muted-foreground/40">
          /
        </span>
        <bdi className="min-w-0 truncate text-foreground/90">
          {current.name}
          {current.free ? " · Free" : ""}
        </bdi>
        {props.picker.listed ? null : <span className="ml-1 shrink-0 text-destructive">· Not available</span>}
      </span>
      <IconChevronDown className="-mr-1 -ml-0.5" />
    </InputGroupButton>
  )
}

function EffortChip(props: { picker: Picker; disabled?: boolean | undefined }) {
  const current = props.picker.current
  const efforts = current ? ModelChoice.efforts(current) : []
  const variant = props.picker.variant
  if (!current || efforts.length === 0) return null
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        disabled={props.disabled}
        render={<InputGroupButton size="sm" aria-label="Choose effort" className={chipClass} />}
      >
        <span className="truncate">{variant ? ModelChoice.effortLabel(variant) : "Default"}</span>
        <IconChevronDown className="-mr-1 -ml-0.5" />
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="start" className="w-auto min-w-36">
        <DropdownMenuRadioGroup
          value={variant ?? ""}
          onValueChange={(value: string) => props.picker.pick(current, value)}
        >
          {efforts.map((effort) => (
            <DropdownMenuRadioItem key={effort} value={effort} closeOnClick>
              {ModelChoice.effortLabel(effort)}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

interface Row {
  readonly key: string
  readonly model: Choice
  readonly group: Group
}

const aimDelay = 120

function FlyoutItem(props: { checked?: boolean | undefined; onClick: () => void; children: ReactNode }) {
  return (
    // oxlint-disable-next-line react/forbid-elements -- a menu row in the model flyout, laid out as OpenCode's
    <button
      type="button"
      role={props.checked === undefined ? "menuitem" : "menuitemradio"}
      aria-checked={props.checked}
      className="flex h-7 w-full items-center justify-between gap-2 rounded-sm px-2 text-left text-sm outline-none hover:bg-muted focus-visible:bg-muted"
      onClick={props.onClick}
    >
      {props.children}
    </button>
  )
}

const tokens = (count: number) =>
  count >= 1_000_000 ? `${Math.round(count / 100_000) / 10}M` : `${Math.round(count / 1000)}K`

function Details(props: { model: Choice | SessionModel.Info }) {
  const model = props.model
  const context = "limit" in model ? model.limit.context : 0
  const input = "input" in model ? model.input.map(capitalize).join(", ") : ""
  return (
    <div className="flex flex-col px-2 py-1.5 text-xs/4 text-muted-foreground select-none">
      <span className="truncate">
        {providerLabel(model)}
        {priceLabel(model) ? ` · ${priceLabel(model)}` : ""}
        {context > 0 ? ` · ${tokens(context)} context` : ""}
      </span>
      {input ? <span className="truncate">{input}</span> : null}
      {"description" in model && model.description ? <span className="line-clamp-2">{model.description}</span> : null}
    </div>
  )
}

function Flyout(props: {
  row: Row
  anchor: HTMLElement
  staged: string | undefined
  onPick: (variant: string | undefined) => void
  onEnter: () => void
  onLeave: () => void
}) {
  const efforts = ModelChoice.efforts(props.row.model)
  return (
    <Popover open>
      <PopoverContent
        anchor={props.anchor}
        side="right"
        align="start"
        alignOffset={-2}
        sideOffset={10}
        initialFocus={false}
        finalFocus={false}
        aria-label={`${props.row.model.name} options`}
        className="w-44 gap-0 p-0.5 duration-0"
        onPointerEnter={props.onEnter}
        onPointerLeave={props.onLeave}
      >
        {efforts.map((effort) => (
          <FlyoutItem key={effort} checked={props.staged === effort} onClick={() => props.onPick(effort)}>
            {ModelChoice.effortLabel(effort)}
            {props.staged === effort ? <IconCheck className="size-3.5" /> : null}
          </FlyoutItem>
        ))}
        {efforts.length ? <Separator className="my-0.5" /> : null}
        <Details model={props.row.model} />
      </PopoverContent>
    </Popover>
  )
}

function ModelRow(props: {
  row: Row
  logo: string | undefined
  query: string
  active: boolean
  selected: boolean
  effort: string | undefined
  onHover: (row: Row, element: HTMLElement, options: { aiming: boolean }) => void
  onPick: () => void
}) {
  const row = props.row
  const note = row.model.problem?.reason ?? priceLabel(row.model)
  return (
    // oxlint-disable-next-line react/forbid-elements -- a row of the model list, laid out as OpenCode's
    <button
      type="button"
      data-row={row.key}
      data-active={props.active || undefined}
      aria-current={props.selected || undefined}
      aria-disabled={unsupported(row.model) || undefined}
      tabIndex={-1}
      className="flex h-7 w-full shrink-0 scroll-mt-8 items-center gap-1.5 rounded-md pr-0.75 pl-1.5 text-left text-sm outline-none focus-visible:bg-foreground/6 aria-disabled:cursor-not-allowed data-active:bg-foreground/6"
      onMouseMove={(event) => {
        if (event.movementX !== 0 || event.movementY !== 0)
          props.onHover(row, event.currentTarget, { aiming: event.movementX > Math.abs(event.movementY) })
      }}
      onClick={props.onPick}
    >
      <span className="flex w-4 shrink-0 justify-center">
        {props.selected ? <IconCheck className="size-3 text-muted-foreground" /> : null}
      </span>
      <span className="flex min-w-0 flex-1 items-center gap-1.5">
        <span className={cn("min-w-0 truncate", { "text-muted-foreground": row.model.problem })}>
          <Highlight text={row.model.name} query={props.query} />
        </span>
        {row.group.section ? (
          <span className="flex min-w-0 shrink-999 items-center gap-1 truncate text-muted-foreground">
            <ProviderMark provider={providerOf(row.model)} logo={props.logo} letter className="size-3" />
            <span className="truncate">{providerLabel(row.model)}</span>
          </span>
        ) : null}
        {note ? (
          <span className="max-w-60 shrink-0 truncate text-xs text-muted-foreground tabular-nums">{note}</span>
        ) : null}
      </span>
      {props.active && props.effort ? (
        <span className="flex max-w-30 shrink-0 items-center gap-1 text-foreground/85">
          <span className="truncate">{ModelChoice.effortLabel(props.effort)}</span>
          <IconChevronRight className="size-3 text-muted-foreground/70" />
        </span>
      ) : null}
    </button>
  )
}

function MoreModels(props: { count: number; onClick: () => void }) {
  return (
    // oxlint-disable-next-line react/forbid-elements -- a row of the model list, laid out as the model rows beside it
    <button
      type="button"
      className="flex h-7 w-full shrink-0 items-center gap-1.5 rounded-md pr-0.75 pl-1.5 text-left text-sm text-muted-foreground outline-none hover:bg-foreground/6 focus-visible:bg-foreground/6"
      onClick={props.onClick}
    >
      <span className="w-4 shrink-0" />
      More models ({props.count})
    </button>
  )
}

interface None {
  readonly selected: boolean
  readonly note: string
  readonly onPick: () => void
}

// oxlint-disable-next-line ren/no-comments -- With None selected, Enter on an untouched list must not choose a model that someone then pays for.
const firstOf = (rows: ReadonlyArray<Row>, none: None | undefined) => (none?.selected ? undefined : rows.at(0))

function NoneRow(props: { none: None | undefined; onPicked: () => void }) {
  const none = props.none
  if (!none) return null
  return (
    // oxlint-disable-next-line react/forbid-elements -- a row of the model list, laid out as the model rows beside it
    <button
      type="button"
      aria-current={none.selected || undefined}
      className="mt-1.5 flex h-7 w-full shrink-0 items-center gap-1.5 rounded-md pr-0.75 pl-1.5 text-left text-sm outline-none hover:bg-foreground/6 focus-visible:bg-foreground/6"
      onClick={() => {
        none.onPick()
        props.onPicked()
      }}
    >
      <span className="flex w-4 shrink-0 justify-center">
        {none.selected ? <IconCheck className="size-3 text-muted-foreground" /> : null}
      </span>
      None
      <span className="text-xs text-muted-foreground">{none.note}</span>
    </button>
  )
}

function ModelDialog(props: {
  models: ReadonlyArray<Choice>
  picker: Picker
  remember: boolean
  open: boolean
  onOpenChange: (open: boolean) => void
  title?: string | undefined
  loading?: boolean | undefined
  none?: None | undefined
}) {
  const remembered = Preference.usePreference(ChatPreferences.modelRecent)
  const chosen = props.picker.current
  const recent = props.remember ? remembered : []
  const logos = useProviderLogos()
  const [query, setQuery] = useState("")
  const [navigated, setNavigated] = useState(false)
  const [active, setActive] = useState<string>()
  const [staged, setStaged] = useState<Readonly<Record<string, string>>>({})
  const [flyout, setFlyout] = useState<{ readonly row: Row; readonly anchor: HTMLElement }>()
  const list = useRef<HTMLDivElement>(null)
  const timer = useRef<number>(undefined)
  const keyboard = useRef(false)
  const pending = useRef<HTMLElement>(undefined)
  const pointer = useRef<{ readonly x: number; readonly y: number }>(undefined)
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set())
  const groups = groupsOf(props.models, {
    query,
    recent: chosen ? [modelKey(chosen), ...recent.filter((key) => key !== modelKey(chosen))] : recent,
    expanded,
  })
  const rows = groups.flatMap((group) => group.models.map((model): Row => ({ key: modelKey(model), model, group })))
  const current =
    rows.find((row) => row.key === active) ??
    rows.find((row) => props.picker.isCurrent(row.model)) ??
    firstOf(rows, query ? undefined : props.none)
  const effortOf = (model: Choice) => staged[modelKey(model)] ?? props.picker.variantOf(model)
  const close = () => {
    window.clearTimeout(timer.current)
    setFlyout(undefined)
  }
  const choose = (row: Row, variant?: string) => {
    if (unsupported(row.model)) return
    close()
    props.picker.pick(row.model, variant ?? effortOf(row.model))
    props.onOpenChange(false)
  }
  const reveal = (row: Row) =>
    requestAnimationFrame(() => {
      const element = list.current?.querySelector<HTMLElement>(`[data-row="${CSS.escape(row.key)}"]`)
      element?.scrollIntoView({ block: "nearest" })
      if (element) setFlyout({ row, anchor: element })
    })
  const move = (delta: number) => {
    if (rows.length === 0) return
    const index = current ? rows.indexOf(current) : Math.min(-delta, 0)
    const next = rows.at((index + delta + rows.length) % rows.length)
    if (!next) return
    setActive(next.key)
    setNavigated(true)
    keyboard.current = true
    window.clearTimeout(timer.current)
    reveal(next)
  }
  const step = (direction: 1 | -1) => {
    const efforts = current ? ModelChoice.efforts(current.model) : []
    if (!current || efforts.length === 0) return false
    const index = efforts.indexOf(effortOf(current.model) ?? "")
    const next = efforts.at((index + direction + efforts.length) % efforts.length)
    if (next) setStaged({ ...staged, [current.key]: next })
    return true
  }
  const keys: Readonly<Record<string, (event: KeyboardEvent<HTMLInputElement>) => boolean>> = {
    ArrowDown: () => (move(1), true),
    ArrowUp: () => (move(-1), true),
    Enter: (event) => Boolean(current && !event.nativeEvent.isComposing && (choose(current), true)),
    ArrowRight: () => (!query || navigated) && step(1),
    ArrowLeft: () => (!query || navigated) && step(-1),
  }
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (keys[event.key]?.(event)) event.preventDefault()
  }
  const hover = (row: Row, element: HTMLElement, options: { aiming: boolean }) => {
    keyboard.current = false
    if (pending.current === element) return
    window.clearTimeout(timer.current)
    pending.current = undefined
    const show = () => {
      pending.current = undefined
      setActive(row.key)
      setFlyout({ row, anchor: element })
    }
    if (flyout && flyout.anchor !== element && options.aiming) {
      pending.current = element
      timer.current = window.setTimeout(show, aimDelay)
      return
    }
    if (flyout?.anchor !== element) show()
  }
  const follow = () => {
    if (keyboard.current || !pointer.current) return
    const element = document.elementFromPoint(pointer.current.x, pointer.current.y)?.closest<HTMLElement>("[data-row]")
    const row = rows.find((each) => each.key === element?.dataset.row)
    if (!element || !row) return
    setActive(row.key)
    setFlyout({ row, anchor: element })
  }
  const leave = () => {
    window.clearTimeout(timer.current)
    pending.current = undefined
    timer.current = window.setTimeout(() => setFlyout(undefined), 150)
  }
  return (
    <PaletteDialog
      open={props.open}
      onOpenChange={(open) => {
        if (!open) close()
        if (open) {
          setQuery("")
          setActive(undefined)
          setStaged({})
          setExpanded(new Set())
        }
        props.onOpenChange(open)
      }}
      title={props.title ?? "Choose model"}
      search={{
        value: query,
        label: "Search models or providers",
        onChange: (value) => {
          setQuery(value)
          setNavigated(false)
          setActive(undefined)
          close()
        },
        onKeyDown,
      }}
      className="h-[min(--spacing(120),calc(100dvh-(--spacing(24))))]"
    >
      <div
        ref={list}
        className="flex min-h-0 flex-1 scrollbar-thin flex-col gap-1 overflow-y-auto overscroll-contain px-1.5 pb-1.5"
        onScroll={follow}
        onMouseMove={(event) => {
          pointer.current = { x: event.clientX, y: event.clientY }
        }}
        onMouseLeave={() => {
          pointer.current = undefined
          leave()
        }}
      >
        <NoneRow
          none={query ? undefined : props.none}
          onPicked={() => {
            close()
            props.onOpenChange(false)
          }}
        />
        {rows.length === 0 ? (
          <PaletteEmpty>{props.loading ? "Loading models…" : "No models found"}</PaletteEmpty>
        ) : null}
        {groups.map((group) => (
          <div key={group.key} className="flex flex-col gap-1">
            <PaletteHeading>
              {group.section ? (
                group.title
              ) : (
                <span className="flex items-center gap-1.5 text-sm font-medium text-foreground">
                  <ProviderMark
                    provider={group.title}
                    logo={logos.get(ModelTypes.connectionOf(group.providerID ?? "").providerId)}
                    letter
                    className="-ml-5.5 size-4"
                  />
                  {group.title}
                  <span className="text-xs font-normal text-muted-foreground tabular-nums">{group.models.length}</span>
                  {group.models[0]?.payer ? (
                    <span className="text-xs font-normal text-muted-foreground">
                      · {payerLabel(group.models[0])} pays
                    </span>
                  ) : null}
                </span>
              )}
            </PaletteHeading>
            {group.models.map((model) => {
              const row: Row = { key: modelKey(model), model, group }
              return (
                <ModelRow
                  key={`${group.key}:${row.key}`}
                  row={row}
                  logo={logos.get(ModelTypes.connectionOf(model.providerID).providerId)}
                  query={query}
                  active={current?.key === row.key && current.group.key === group.key}
                  selected={props.picker.isCurrent(model)}
                  effort={effortOf(model)}
                  onHover={hover}
                  onPick={() => choose(row)}
                />
              )
            })}
            {group.more > 0 ? (
              <MoreModels count={group.more} onClick={() => setExpanded(new Set([...expanded, group.key]))} />
            ) : null}
          </div>
        ))}
      </div>
      {flyout ? (
        <Flyout
          row={flyout.row}
          anchor={flyout.anchor}
          staged={effortOf(flyout.row.model)}
          onPick={(variant) => choose(flyout.row, variant)}
          onEnter={() => window.clearTimeout(timer.current)}
          onLeave={leave}
        />
      ) : null}
    </PaletteDialog>
  )
}

// oxlint-disable-next-line ren/no-comments -- For a place that offers another model outside of a composer.
export function ModelButton(props: {
  models: ReadonlyArray<Choice>
  value: SessionModel.Ref | undefined
  disabled?: boolean | undefined
  onChange: (model: SessionModel.Ref) => void
  children: ReactNode
}) {
  const picker = usePicker(props.models, props.value, props.onChange, { remember: true })
  const [open, setOpen] = useState(false)
  if (!picker.current) return null
  return (
    <>
      <Button variant="ghost" size="sm" disabled={props.disabled} aria-haspopup="dialog" onClick={() => setOpen(true)}>
        {props.children}
      </Button>
      <ModelDialog models={props.models} picker={picker} remember open={open} onOpenChange={setOpen} />
    </>
  )
}

export function ModelPicker(props: {
  models: ReadonlyArray<Choice>
  value: SessionModel.Ref | undefined
  loading?: boolean | undefined
  disabled?: boolean | undefined
  onChange: (model: SessionModel.Ref) => void
  open?: boolean | undefined
  onOpenChange?: ((open: boolean) => void) | undefined
}) {
  const picker = usePicker(props.models, props.value, props.onChange, { remember: true })
  const [own, setOwn] = useState(false)
  const open = props.open ?? own
  const setOpen = (next: boolean) => {
    setOwn(next)
    props.onOpenChange?.(next)
  }
  if (props.loading)
    return (
      <Loading label="Loading models" className="ml-auto">
        <InputGroupButton disabled>
          Choose model
          <IconChevronDown />
        </InputGroupButton>
      </Loading>
    )
  if (!picker.current) return null
  return (
    <span className="ml-auto flex min-w-0 items-center gap-0.5">
      <ModelChip picker={picker} disabled={props.disabled} onOpen={() => setOpen(true)} />
      <EffortChip picker={picker} disabled={props.disabled} />
      <ModelDialog models={props.models} picker={picker} remember open={open} onOpenChange={setOpen} />
    </span>
  )
}

export function ModelPalette(props: {
  title: string
  models: ReadonlyArray<Choice>
  value: SessionModel.Ref | undefined
  loading: boolean
  none: None
  open: boolean
  onOpenChange: (open: boolean) => void
  onChange: (model: SessionModel.Ref) => void
}) {
  const picker = usePicker(props.models, props.value, props.onChange, { remember: false })
  return (
    <ModelDialog
      title={props.title}
      models={props.models}
      picker={picker}
      remember={false}
      loading={props.loading}
      none={props.none}
      open={props.open}
      onOpenChange={props.onOpenChange}
    />
  )
}

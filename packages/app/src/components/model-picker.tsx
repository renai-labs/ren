import { useId, useRef, useState, type MouseEvent } from "react"
import { Link } from "@tanstack/react-router"
import { Checkbox } from "@ren/ui/checkbox"
import { Field, FieldLabel } from "@ren/ui/field"
import { Cancel } from "./form-dialog-content.js"
import { Button, buttonVariants } from "@ren/ui/button"
import { DialogFooter, DialogPanel, OpenDialog } from "@ren/ui/dialog"
import { ModelChoice } from "@ren/chat"
import { IconCheck, IconChevronDown, IconChevronRight } from "@tabler/icons-react"
import type { SessionModel as ModelSetting } from "@ren/client"
import { SessionModel } from "@ren/schema/session/model"
import { Dropdown, DropdownChoices } from "@ren/ui/dropdown-menu"
import { InputGroupButton } from "@ren/ui/input-group"
import { Popover, PopoverContent } from "@ren/ui/popover"
import { Separator } from "@ren/ui/separator"
import { Loading } from "@ren/ui/loading"
import { cn } from "cn"
import { ChatPreferences } from "../lib/chat-preferences.js"
import { cycle, usePalette } from "../lib/use-palette.js"
import { Preference } from "../lib/preference.js"
import { subscription, paidByRen, useModelAccess } from "../lib/use-models.js"
import { useCanAdminister } from "../lib/use-organization.js"
import { ProviderMark } from "./provider-mark.js"
import { useProviderLogos } from "../lib/use-provider-logo.js"
import { PaletteDialog, PaletteList } from "./palette.js"

type Choice = SessionModel.Choice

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

export const defaultModel = (models: readonly Choice[], ...defaults: Array<ModelSetting | undefined>) =>
  ModelChoice.pick(
    models,
    defaults.map((model) => model && modelRef(model)),
  )

const capitalize = (word: string) => word.charAt(0).toUpperCase() + word.slice(1)

const rank = (order: readonly string[]) => {
  const ranks = new Map(order.map((id, index) => [id, index]))
  return (id: string) => ranks.get(id) ?? order.length
}
const effortRank = rank(["none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra"])

const effortsOf = (model: Choice) =>
  model.variants.map((each) => each.id).toSorted((a, b) => effortRank(a) - effortRank(b))

const defaultEffort = (model: Choice) => ModelChoice.defaultEffort(model, undefined)
const reference = (model: Choice, variant = defaultEffort(model)) => ({
  id: model.id,
  providerID: model.providerID,
  ...(variant && { variant }),
})

const vendorNames: Readonly<Record<string, string>> = {
  openai: "OpenAI",
  "x-ai": "xAI",
  "z-ai": "Z.ai",
  deepseek: "DeepSeek",
  moonshotai: "Moonshot AI",
  "meta-llama": "Meta",
  mistralai: "Mistral",
  minimax: "MiniMax",
  nvidia: "NVIDIA",
  "bytedance-seed": "ByteDance",
}

const vendorOf = (model: Pick<Choice, "id" | "providerID">) => {
  const path = model.id.split("/")
  if (path.length > 2 && (path[0] === "seat" || path[0] === "ren")) return path[1] ?? model.providerID
  return path.length > 1 ? (path[0] ?? model.providerID) : model.providerID
}

const vendorName = (vendor: string) => vendorNames[vendor] ?? capitalize(vendor)
const compact = (value: string) => value.toLowerCase().replaceAll(/[^\p{Letter}\p{Number}]+/gu, "")

const groupOf = (model: Choice) => {
  if (model.free) return "Free models"
  if (subscription(model)) return `${vendorName(vendorOf(model))} subscription`
  return paidByRen(model) ? "Ren credits" : "API keys"
}

function groupsOf(access: PickerProps["access"], query: string, recent: readonly string[]) {
  const search = compact(query)
  const priority = rank(search ? [] : recent)
  const shown = access.listed
    .filter(
      (model) =>
        !search ||
        [model.name, model.id, groupOf(model), vendorName(vendorOf(model))].some((value) =>
          compact(value).includes(search),
        ),
    )
    .toSorted(
      (a, b) =>
        priority(SessionModel.key(a)) - priority(SessionModel.key(b)) ||
        (a.rank ?? Number.MAX_SAFE_INTEGER) - (b.rank ?? Number.MAX_SAFE_INTEGER) ||
        a.name.localeCompare(b.name),
    )
  const order = access.available.some(paidByRen)
    ? ["Ren credits", "Free models", "API keys"]
    : ["Free models", "API keys", "Ren credits"]
  return [...Map.groupBy(shown, groupOf)].toSorted(
    ([a], [b]) => order.indexOf(a) - order.indexOf(b) || a.localeCompare(b),
  )
}

function Highlight(props: { text: string; query: string }) {
  const query = props.query.trim().toLowerCase()
  const at = query ? props.text.toLowerCase().indexOf(query) : -1
  if (at === -1) return props.text
  return (
    <>
      {props.text.slice(0, at)}
      <span className="text-link">{props.text.slice(at, at + query.length)}</span>
      {props.text.slice(at + query.length)}
    </>
  )
}

type Picker = ReturnType<typeof usePicker>

function usePicker(props: PickerProps) {
  const [open, setOpen] = useState(false)
  const [recent, setRecent] = Preference.useSetting(ChatPreferences.modelRecent)
  const access = props.access
  const chip = ModelChoice.chip(access.listed, props.value)
  const current = chip?.model
  const prioritize = (key: string) => [key, ...recent.filter((each) => each !== key)]
  return {
    current,
    unavailable: chip && (!chip.listed || access.disabled(chip.model)) ? "This model is unavailable" : undefined,
    canChangeEffort: Boolean(current?.variants.length && !access.disabled(current)),
    open: props.open ?? open,
    setOpen: (next: boolean) => {
      setOpen(next)
      props.onOpenChange?.(next)
      if (next) void access.refresh()
    },
    access,
    recent: current ? prioritize(SessionModel.key(current)) : recent,
    variant: chip && ModelChoice.defaultEffort(chip.model, props.value?.variant),
    pick: (model: Choice, variant?: string) => {
      if (!access.available.includes(model)) return
      setRecent(prioritize(SessionModel.key(model)).slice(0, 5))
      props.onChange(reference(model, variant))
    },
  }
}

const chipClass = "min-w-0 justify-start font-normal text-muted-foreground"
const chevron = <IconChevronDown className="-mr-1 -ml-0.5" />

const tokens = (count: number) =>
  count >= 1_000_000 ? `${Math.round(count / 100_000) / 10}M` : `${Math.round(count / 1000)}K`

type Flyout = { model: Choice | SessionModel.Info; anchor: HTMLElement }

function ModelDialog(picker: Picker) {
  const logos = useProviderLogos()
  const [query, setQuery] = useState("")
  const navigated = useRef(false)
  const [staged, setStaged] = useState<Readonly<Record<string, string>>>({})
  const [flyout, setFlyout] = useState<Flyout>()
  const pending = useRef<{ timer: number; anchor?: HTMLElement }>(undefined)
  const pointer = useRef<{ readonly x: number; readonly y: number }>(undefined)
  const selected = picker.current && SessionModel.key(picker.current)
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set())
  const groups = groupsOf(picker.access, query, picker.recent).map(([group, all]) => {
    const fold = !query.trim() && !expanded.has(group) && all.some((model) => model.featured)
    const models = fold
      ? all.filter(
          (model) =>
            model.featured || picker.recent.includes(SessionModel.key(model)) || SessionModel.key(model) === selected,
        )
      : all
    return { group, models, more: all.length - models.length }
  })
  const rows = groups.flatMap((group) => group.models).filter((model) => !picker.access.disabled(model))
  const effortOf = (model: Choice) =>
    staged[SessionModel.key(model)] ?? (SessionModel.key(model) === selected ? picker.variant : defaultEffort(model))
  const cancel = () => {
    window.clearTimeout(pending.current?.timer)
    pending.current = undefined
  }
  const close = () => {
    cancel()
    setFlyout(undefined)
  }
  const choose = (model: Choice, variant = effortOf(model)) => {
    close()
    picker.pick(model, variant)
    picker.setOpen(false)
  }
  const palette = usePalette("Search models", rows, {
    value: query,
    key: SessionModel.key,
    selected,
    pick: choose,
    onKey: (key, model) => {
      if ((query && !navigated.current) || (key !== "ArrowLeft" && key !== "ArrowRight")) return false
      const next = cycle(effortsOf(model), effortOf(model) ?? "", key === "ArrowRight" ? 1 : -1)
      if (next) setStaged((previous) => ({ ...previous, [SessionModel.key(model)]: next }))
      return next !== undefined
    },
    reveal: (model, anchor) => setFlyout({ model, anchor }),
    onMove: () => {
      pointer.current = undefined
      navigated.current = true
      cancel()
    },
    onChange: (value) => {
      setQuery(value)
      navigated.current = false
      close()
    },
  })
  const show = (model: Choice, anchor: HTMLElement) => {
    palette.setActive(SessionModel.key(model))
    setFlyout({ model, anchor })
  }
  const hover = (model: Choice, event: MouseEvent<HTMLButtonElement>) => {
    const anchor = event.currentTarget
    if (pending.current?.anchor === anchor) return
    cancel()
    if (flyout?.anchor === anchor) return
    if (!flyout || event.movementX <= Math.abs(event.movementY)) return show(model, anchor)
    const timer = window.setTimeout(() => {
      pending.current = undefined
      show(model, anchor)
    }, 120)
    pending.current = { timer, anchor }
  }
  const follow = () => {
    if (!pointer.current) return
    const element = document.elementFromPoint(pointer.current.x, pointer.current.y)?.closest<HTMLElement>("[data-row]")
    const model = rows.find((each) => SessionModel.key(each) === element?.dataset.row)
    if (element && model) {
      cancel()
      show(model, element)
    }
  }
  const leave = () => {
    cancel()
    pending.current = { timer: window.setTimeout(close, 150) }
  }
  const preview = ({ model, anchor }: Flyout) => {
    const efforts = effortsOf(model)
    const active = effortOf(model)
    const context = "limit" in model ? model.limit.context : 0
    const input = "input" in model ? model.input.map(capitalize).join(", ") : ""
    if (!efforts.length && !context && !input) return null
    return (
      <Popover open>
        <PopoverContent
          anchor={anchor}
          side="right"
          align="start"
          alignOffset={-2}
          sideOffset={10}
          initialFocus={false}
          finalFocus={false}
          aria-label={`${model.name} options`}
          className="w-44 gap-0 p-0.5 duration-0"
          onPointerEnter={cancel}
          onPointerLeave={leave}
        >
          {efforts.map((effort) => (
            // oxlint-disable-next-line react/forbid-elements -- a menu row in the model flyout, laid out as OpenCode's
            <button
              key={effort}
              type="button"
              role="menuitemradio"
              aria-checked={active === effort}
              className="flex h-7 w-full items-center justify-between gap-2 rounded-sm px-2 text-left text-sm outline-none hover:bg-muted focus-visible:bg-muted"
              onClick={() => choose(model, effort)}
            >
              {ModelChoice.effortLabel(effort)}
              {active === effort ? <IconCheck className="size-3.5" /> : null}
            </button>
          ))}
          {efforts.length ? <Separator className="my-0.5" /> : null}
          <div className="flex flex-col px-2 py-1.5 text-xs/4 text-muted-foreground select-none">
            <span className="truncate">
              {vendorName(vendorOf(model))}
              {context > 0 ? ` · ${tokens(context)} context` : ""}
            </span>
            {input ? <span className="truncate">{input}</span> : null}
          </div>
        </PopoverContent>
      </Popover>
    )
  }
  const result = (model: Choice, group: string) => {
    const row = palette.row(model)
    const effort = row.active && effortOf(model)
    const disabled = picker.access.disabled(model)
    const creditHint = picker.access.failed
      ? "Couldn’t check Ren credits. Reopen the picker to retry."
      : `Add Ren credits to use ${model.name}.`
    return {
      ...row,
      disabledReason: disabled ? creditHint : undefined,
      onPoint: (event: MouseEvent<HTMLButtonElement>) => (disabled ? close() : hover(model, event)),
      children: (
        <>
          <ProviderMark provider={model.providerID} logo={logos.get(model.providerID)} />
          <span className="min-w-0 truncate">
            <Highlight text={model.name} query={query} />
          </span>
          {group === "API keys" ? (
            <span className="min-w-0 shrink-999 truncate text-muted-foreground">{vendorName(vendorOf(model))}</span>
          ) : null}
        </>
      ),
      end: effort ? (
        <span className="flex max-w-30 shrink-0 items-center gap-1 text-foreground/85">
          <span className="truncate">{ModelChoice.effortLabel(effort)}</span>
          <IconChevronRight className="size-3 text-muted-foreground/70" />
        </span>
      ) : null,
    }
  }
  return (
    <PaletteDialog
      open={picker.open}
      onOpenChange={(open) => {
        if (!open) close()
        picker.setOpen(open)
      }}
      title="Choose model"
      search={palette.input}
    >
      {picker.unavailable ? (
        <p className="px-8.5 pt-3 text-sm text-pretty text-muted-foreground">
          {picker.unavailable}. Choose another to continue.
        </p>
      ) : null}
      <PaletteList
        groups={groups.map(({ group, models, more }) => [
          group,
          [
            ...models.map((model) => result(model, group)),
            ...(more
              ? [
                  {
                    id: `more-${group}`,
                    active: false,
                    selected: false,
                    children: `More models (${more})`,
                    onPoint: close,
                    onPick: () => setExpanded(new Set([...expanded, group])),
                  },
                ]
              : []),
          ],
        ])}
        empty={!groups.length && "No models found"}
        onScroll={follow}
        onMouseMove={(event) => {
          pointer.current = { x: event.clientX, y: event.clientY }
          if (event.target instanceof Element && event.target.closest("h3")) close()
        }}
        onMouseLeave={() => {
          pointer.current = undefined
          leave()
        }}
      />
      {flyout && preview(flyout)}
    </PaletteDialog>
  )
}

function ModelSetup(props: { onClose: () => void; subscribed: boolean; retry?: (() => unknown) | undefined }) {
  const admin = useCanAdminister()
  const connect = useRef<HTMLAnchorElement>(null)
  const description = admin
    ? "You have no connected subscription or Ren credits."
    : "Connect a subscription to chat, or ask an admin to add Ren credits."
  return (
    <OpenDialog onClose={props.onClose}>
      {props.retry ? (
        <DialogPanel
          layout="confirm"
          title="Couldn’t check model access"
          description="Try again to see which models you can use."
        >
          <DialogFooter>
            <Button onClick={() => void props.retry?.()}>Try again</Button>
          </DialogFooter>
        </DialogPanel>
      ) : (
        <DialogPanel
          layout="confirm"
          title="No models available"
          initialFocus={connect}
          description={props.subscribed ? "Your subscription can’t run any of these models right now." : description}
        >
          <DialogFooter>
            {admin ? (
              <Link
                data-slot="button"
                to="/settings/billing"
                className={buttonVariants({ variant: "secondary" })}
                onClick={props.onClose}
              >
                Add Ren credits
              </Link>
            ) : null}
            <Link
              ref={connect}
              data-slot="button"
              to="/settings/providers"
              className={buttonVariants()}
              onClick={props.onClose}
            >
              {props.subscribed ? "View subscriptions" : "Add subscription"}
            </Link>
          </DialogFooter>
        </DialogPanel>
      )}
    </OpenDialog>
  )
}

type Warning = { name: string; answer: (result: { send: boolean; remember?: boolean }) => void }

function CreditWarning(props: Warning) {
  const id = useId()
  const [remember, setRemember] = useState(false)
  return (
    <OpenDialog onClose={() => props.answer({ send: false })}>
      <DialogPanel
        layout="confirm"
        title="Use Ren credits?"
        description={
          <>
            You’ll pay for <bdi className="font-medium text-foreground">{props.name}</bdi> with your Ren credits at
            API&nbsp;rates. Your connected subscription won’t be used.
          </>
        }
      >
        <Field orientation="horizontal">
          <FieldLabel htmlFor={id} className="min-h-6 cursor-pointer">
            <Checkbox id={id} checked={remember} onCheckedChange={setRemember} />
            Don’t ask me again
          </FieldLabel>
        </Field>
        <DialogFooter>
          <Cancel />
          <Button onClick={() => props.answer({ send: true, remember })}>Send with credits</Button>
        </DialogFooter>
      </DialogPanel>
    </OpenDialog>
  )
}

type PickerProps = {
  access: ReturnType<typeof useModelAccess>
  value: SessionModel.Ref | undefined
  loading?: boolean | undefined
  error?: (() => unknown) | undefined
  warning?: Warning | undefined
  disabled?: boolean | undefined
  onChange: (model: SessionModel.Ref) => void
  open?: boolean | undefined
  onOpenChange?: ((open: boolean) => void) | undefined
}

export function ModelPicker(props: Omit<PickerProps, "access"> & { models: ReadonlyArray<Choice> }) {
  return <ModelSelect {...props} access={useModelAccess(props.models)} />
}

export function ModelSelect(props: PickerProps) {
  const picker = usePicker(props)
  if (props.loading || picker.access.loading)
    return (
      <Loading label="Loading models" className="ml-auto overflow-hidden">
        <InputGroupButton data-composer-part="model" size="sm" disabled>
          Choose model
          <IconChevronDown />
        </InputGroupButton>
      </Loading>
    )
  const { current, variant } = picker
  return (
    <span data-slot="model-picker" className="ml-auto flex min-w-0 items-center gap-0.5">
      <InputGroupButton
        size="sm"
        disabled={props.disabled}
        data-composer-part="model"
        aria-label={current ? `Choose model, ${current.name}` : "Choose model"}
        aria-description={picker.unavailable}
        title={picker.unavailable}
        aria-haspopup="dialog"
        className={cn(chipClass, "max-w-72 shrink")}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => picker.setOpen(true)}
      >
        {current ? (
          <span className="flex min-w-0 whitespace-nowrap">
            <bdi
              data-model-part="vendor"
              className="min-w-0 shrink-2 truncate text-muted-foreground/60 @max-sm/composer:hidden"
            >
              {groupOf(current) === "API keys" ? vendorName(vendorOf(current)) : groupOf(current)}
              <span aria-hidden data-model-part="vendor" className="mx-1 text-muted-foreground/40">
                /
              </span>
            </bdi>
            <bdi className="min-w-0 truncate ui-ink-secondary group-hover/button:ui-ink-primary">{current.name}</bdi>
          </span>
        ) : (
          "Choose model"
        )}
        {chevron}
      </InputGroupButton>
      {current && picker.canChangeEffort ? (
        <Dropdown
          trigger={
            <InputGroupButton data-composer-part="effort" size="sm" aria-label="Choose effort" className={chipClass}>
              <span className="truncate">{variant ? ModelChoice.effortLabel(variant) : "Default"}</span>
              {chevron}
            </InputGroupButton>
          }
          disabled={props.disabled}
          side="top"
          className="w-auto min-w-36"
        >
          <DropdownChoices
            value={variant ?? ""}
            choices={effortsOf(current).map((value) => ({ value, label: ModelChoice.effortLabel(value) }))}
            onChange={(value) => picker.pick(current, value)}
          />
        </Dropdown>
      ) : null}
      {props.warning ? <CreditWarning {...props.warning} /> : null}
      {picker.open ? <ModelOptions picker={picker} error={props.error} /> : null}
    </span>
  )
}

function ModelOptions(props: { picker: Picker; error?: (() => unknown) | undefined }) {
  const picker = props.picker
  if (picker.access.available.length) return <ModelDialog {...picker} />
  return (
    <ModelSetup
      subscribed={picker.access.subscribed}
      onClose={() => picker.setOpen(false)}
      retry={props.error ?? (picker.access.failed ? picker.access.refresh : undefined)}
    />
  )
}

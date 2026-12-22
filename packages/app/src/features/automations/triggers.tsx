import { Struct } from "effect"
import type { WebhookInfo } from "@ren/client"
import {
  IconAlertTriangle,
  IconArrowsExchange,
  IconCalendar,
  IconChevronDown,
  IconClock,
  IconWebhook,
  IconCopy,
  IconPlus,
  IconRefresh,
  IconTrash,
} from "@tabler/icons-react"
import { Alert, AlertDescription } from "@ren/ui/alert"
import { actionButton, InputField, textInput } from "../../components/action-form.js"
import { Tip } from "@ren/ui/tooltip"
import { OptionSelect } from "../../components/option-select.js"
import { Picker } from "../../components/picker.js"
import { Button, IconButton } from "@ren/ui/button"
import { Calendar } from "@ren/ui/calendar"
import {
  Dropdown,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from "@ren/ui/dropdown-menu"
import { Input } from "@ren/ui/input"
import { Item, ItemActions, ItemContent, ItemGroup, ItemMedia, ItemSeparator } from "@ren/ui/item"
import { formatDate } from "@ren/ui/time"
import { Schedules, type Cadence, type Frequency } from "../../lib/schedules.js"
import { Automations } from "../../lib/automations.js"
import { feedback } from "../../lib/errors.js"
import { RouterContext } from "../../lib/router-context.js"
import type { AppPreset } from "../../lib/use-automations.js"
import { useCopy } from "../../lib/use-copy.js"
import { Webhooks } from "../../lib/webhooks.js"
import { useNow } from "../../lib/use-now.js"

const scheduleOptions = Struct.keys(Schedules.frequencies)
const invalidCron = "This expression never runs. Use five fields, for example 0 9 * * 1-5."
const small = { variant: "outline", size: "sm" } as const

export function DatePicker(props: {
  label: string
  placeholder: string
  value: string
  onChange: (date: string) => void
}) {
  const now = useNow()
  const selected = Schedules.dateOfKey(props.value)
  const label = selected ? formatDate(selected) : props.placeholder
  return (
    <Picker.Popup
      trigger={<Button {...small} className="font-normal" aria-label={`${props.label}: ${label}`} />}
      className="w-72 gap-2 p-3"
      onChange={props.onChange}
      content={(select) => (
        <Calendar
          mode="single"
          selected={selected}
          disabled={{ before: new Date(now) }}
          onSelect={(day: Date | undefined) => select(day ? Schedules.dateKey(day) : "")}
          className="w-full p-0"
        />
      )}
    >
      <IconCalendar data-icon="inline-start" />
      {label}
    </Picker.Popup>
  )
}

type ScheduleFields = { cadence: Cadence; onChange: (patch: Partial<Cadence>) => void }

function cronInput({ cadence, onChange }: ScheduleFields, runs: readonly string[]) {
  const content = () => (
    <InputField
      label={`Cron expression (${cadence.timeZone})`}
      id="automation-cron"
      value={cadence.cron}
      onValueChange={(cron) => onChange({ cron })}
      className="font-mono"
      aria-invalid={!runs.length}
      hint={runs.join(" · ") || invalidCron}
    />
  )
  return (
    <Picker.Popup trigger={<Button {...small} className="font-mono" />} className="w-72" content={content}>
      {cadence.cron || "Set cron"}
      <IconChevronDown data-icon="inline-end" />
    </Picker.Popup>
  )
}

const actionClass =
  "text-muted-foreground opacity-0 transition-opacity duration-150 group-focus-within/item:opacity-100 group-hover/item:opacity-100"

type Removable = { onRemove: (() => void) | undefined }

function TriggerRow(
  props: Removable & { kind: Automations.Trigger["kind"]; actions?: React.ReactNode; children: React.ReactNode },
) {
  const remove = `Remove ${props.kind}`
  return (
    <Item size="sm" className="min-h-10 py-1.5 hover:bg-muted/50">
      <ItemMedia variant="icon" className="text-muted-foreground">
        {props.kind === "schedule" ? <IconClock /> : <IconWebhook />}
      </ItemMedia>
      <ItemContent className="min-w-0 flex-row flex-wrap items-center gap-x-2 gap-y-1">{props.children}</ItemContent>
      <ItemActions>
        {props.actions}
        {props.onRemove ? (
          <Tip label={remove}>
            <IconButton icon={IconTrash} aria-label={remove} onClick={props.onRemove} className={actionClass} />
          </Tip>
        ) : null}
      </ItemActions>
    </Item>
  )
}

// oxlint-disable-next-line ren/no-comments -- The one trigger of an automation in a card, and the button that adds or changes it under a line.
export function TriggerList(props: { children: React.ReactNode; add: React.ReactNode }) {
  return (
    <ItemGroup surface="card" className="p-1">
      {props.children}
      {props.children ? <ItemSeparator className="my-1" /> : null}
      {props.add}
    </ItemGroup>
  )
}

export function ScheduleTrigger(props: ScheduleFields & Removable & { active: boolean }) {
  const { cadence, onChange } = props
  const { frequency, date, monthDay, weekday } = cadence
  const { phrase, day } = Schedules.frequencies[frequency]
  const runs = Schedules.preview(props, useNow())
  const next = props.active && runs[0]
  const picker = () => {
    if (!day) return null
    if (day === "date")
      return <DatePicker label="Date" placeholder="Pick a date" value={date} onChange={(date) => onChange({ date })} />
    const value = day.key === "weekday" ? (weekday.split(",")[0] ?? "1") : monthDay
    const change = (value: string) => onChange({ [day.key]: value })
    return <OptionSelect aria-label={day.label} items={day.items} value={value} onValueChange={change} size="sm" />
  }
  const time = textInput("Time", cadence.time, (time) => time && onChange({ time }))
  const custom = frequency === "custom"
  return (
    <TriggerRow kind="schedule" onRemove={props.onRemove}>
      <span>{phrase}</span>
      {picker()}
      {day ? <span>at</span> : null}
      {custom ? cronInput(props, runs) : null}
      {custom || frequency === "hourly" ? null : <Input type="time" {...time} className="h-8 w-auto" />}
      {next ? <span className="text-muted-foreground">Next run {next}</span> : null}
    </TriggerRow>
  )
}

export function WebhookTrigger(props: Removable & { webhook: WebhookInfo | undefined; label: string }) {
  const webhook = props.webhook
  const copy = useCopy()
  const rotate = RouterContext.useAction((api) => api.webhook.rotateUrl)
  const row = (body: React.ReactNode, actions?: React.ReactNode) => (
    <TriggerRow kind="webhook" onRemove={props.onRemove} actions={actions}>
      <span>{props.label}</span>
      {body}
    </TriggerRow>
  )
  if (!webhook) return row(<span className="text-muted-foreground">Save to get its URL</span>)
  const replace = () =>
    rotate.mutate(
      { id: webhook.id },
      feedback("URL replaced. Paste the new one in the other app.", "Couldn’t replace the URL"),
    )
  return row(
    <Button
      {...small}
      className="max-w-64 min-w-0 font-normal"
      title={`Copy ${webhook.url}`}
      disabled={!copy}
      onClick={() => copy?.(webhook.url, "URL copied")}
    >
      <span className="truncate">{webhook.url}</span>
      <IconCopy data-icon="inline-end" />
    </Button>,
    <Tip label="Rotate URL">
      <IconButton
        icon={IconRefresh}
        aria-label="Rotate URL"
        disabled={rotate.isPending}
        onClick={replace}
        className={actionClass}
      />
    </Tip>,
  )
}

const submenu = (label: string, items: React.ReactNode, className?: string) => (
  <DropdownMenuSub>
    <DropdownMenuSubTrigger>{label}</DropdownMenuSubTrigger>
    <DropdownMenuSubContent className={className}>{items}</DropdownMenuSubContent>
  </DropdownMenuSub>
)

// oxlint-disable-next-line ren/no-comments -- current is "schedule", "webhook" or the key of an app’s preset. A saved schedule passes only "schedule": its kind is set when it is made, and only how often it runs can change.
export function AddTrigger(props: {
  current: string | undefined
  only: "schedule" | undefined
  presets: ReadonlyArray<AppPreset>
  onSchedule: (frequency: Frequency) => void
  onWebhook: () => void
  onPreset: (preset: AppPreset) => void
}) {
  const label = props.current ? "Change trigger" : "Add trigger"
  const webhookOption = (preset?: AppPreset) => {
    const key = preset ? Automations.presetKey(preset) : "webhook"
    const status = key === props.current ? "Current" : preset?.turnedOn && "On"
    const onClick = preset ? () => props.onPreset(preset) : props.onWebhook
    const item = { disabled: Boolean(status), onClick, className: preset && "items-start gap-2.5" }
    return (
      // ast-grep-ignore: require-item-group -- both custom and preset webhooks render in the group below
      <DropdownMenuItem key={key} {...item}>
        {preset ? (
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="truncate">{Automations.presetLabel(preset)}</span>
            <span className="text-xs text-muted-foreground">{preset.description}</span>
          </span>
        ) : (
          "Webhook"
        )}
        {status ? <span className="ml-auto text-xs">{status}</span> : null}
      </DropdownMenuItem>
    )
  }
  const trigger = actionButton(props.only ? "Change schedule" : label, undefined, {
    icon: props.current ? IconArrowsExchange : IconPlus,
    className:
      "h-10 w-full justify-start gap-2.5 px-3 font-normal text-muted-foreground has-data-[icon=inline-start]:pl-3",
  })
  return (
    <Dropdown trigger={trigger} className="w-56">
      <DropdownMenuGroup>
        {submenu(
          "Schedule",
          scheduleOptions.map((frequency) => (
            <DropdownMenuItem key={frequency} onClick={() => props.onSchedule(frequency)}>
              {Schedules.frequencies[frequency].label}
            </DropdownMenuItem>
          )),
        )}
        {props.only ? null : webhookOption()}
        {props.presets.length > 0 && !props.only
          ? submenu("From an app", props.presets.map(webhookOption), "w-72")
          : null}
      </DropdownMenuGroup>
    </Dropdown>
  )
}

export function TriggerWarning(props: { webhook: WebhookInfo | undefined }) {
  const webhook = props.webhook
  if (!webhook) return null
  const reason = Webhooks.modeReason(webhook)
  const blocked = webhook.mode === "listening" && !Webhooks.canGoLive(webhook)
  if (!reason && !blocked) return null
  return (
    <Alert>
      <IconAlertTriangle />
      <AlertDescription>
        {reason ?? "The webhook needs its signing secret before it can run. Set it under Signature below."}
      </AlertDescription>
    </Alert>
  )
}

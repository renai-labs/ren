import { useState } from "react"
import type { ProviderInfo, ProviderModel, ProviderModelList, RenInferenceConnection } from "@ren/client"
import { useMutation, useQuery } from "@tanstack/react-query"
import { getRouteApi, Link } from "@tanstack/react-router"
import { IconArrowLeft, IconBrain, IconFileText, IconKey, IconPhoto, IconPlus, IconTrash } from "@tabler/icons-react"
import { Badge } from "@ren/ui/badge"
import { Button, buttonVariants } from "@ren/ui/button"
import { Card } from "@ren/ui/card"
import { Loading } from "@ren/ui/loading"
import { Alert, AlertDescription } from "@ren/ui/alert"
import { Field, FieldContent, FieldDescription, FieldLabel, FieldLegend, FieldSet } from "@ren/ui/field"
import { RadioGroup, RadioGroupItem } from "@ren/ui/radio-group"
import { toast } from "@ren/ui/sonner"
import { Switch } from "@ren/ui/switch"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@ren/ui/table"
import { Tabs, TabsList, TabsTrigger } from "@ren/ui/tabs"
import { formatUtcDate, formatUtcMonth, formatWeekdayTime } from "@ren/ui/time"
import { Tooltip, TooltipContent, TooltipTrigger } from "@ren/ui/tooltip"
import { ConfirmDialog } from "../../components/confirm-dialog.js"
import { EditableText } from "../../components/editable-text.js"
import { EmptyState } from "../../components/empty-state.js"
import { Page, RowsSample, useShapeId } from "../../components/page.js"
import { rateLabel } from "../../components/model-picker.js"
import { ProviderMark } from "../../components/provider-mark.js"
import { StatusBadge } from "../../components/status-badge.js"
import { SubscriptionLimits } from "../../components/subscription-limits.js"
import { errorMessage } from "../../lib/errors.js"
import { RouterContext } from "../../lib/router-context.js"
import { ConnectDialog, type Method } from "./connect-dialog.js"
import { ModelTypes } from "./model-types.js"
import { formatPrice } from "../../lib/format.js"

const route = getRouteApi("/_authed/_shell/settings/providers/$id/")

const filters = ["All", "On", "Free"] as const
type Filter = (typeof filters)[number]

const shownBy: Readonly<Record<Filter, (model: ProviderModel) => boolean>> = {
  All: () => true,
  On: (model) => model.enabled,
  Free: (model) => model.free,
}

const usd = (value: number | undefined) => (value === undefined ? "–" : formatPrice(value))

const tokens = (value: number | undefined) => {
  if (value === undefined) return "–"
  if (value >= 1_000_000) return `${Number((value / 1_000_000).toFixed(2))}M`
  return `${Math.round(value / 1000)}K`
}

const released = (value: string | undefined) => {
  if (!value) return "–"
  return value.length === 7 ? formatUtcMonth(`${value}-01`) : formatUtcDate(value)
}

const sample: ProviderModelList = {
  canManage: false,
  models: Array.from({ length: 8 }, (_, index) => ({
    id: `vendor/model-${index}`,
    name: "Model name",
    type: "chat",
    input: ["text"],
    reasoning: false,
    free: false,
    enabled: true,
  })),
}

const features = [
  { label: "Reasoning", icon: IconBrain, has: (model: ProviderModel) => model.reasoning },
  { label: "Reads images", icon: IconPhoto, has: (model: ProviderModel) => model.input.includes("image") },
  { label: "Reads PDFs", icon: IconFileText, has: (model: ProviderModel) => model.input.includes("pdf") },
]

function Features(props: { model: ProviderModel }) {
  return (
    <span className="flex items-center gap-1 text-muted-foreground">
      {features
        .filter((feature) => feature.has(props.model))
        .map((feature) => (
          <Tooltip key={feature.label}>
            <TooltipTrigger
              render={<Button variant="ghost" size="icon-sm" className="size-6" aria-label={feature.label} />}
            >
              <feature.icon className="size-4" />
            </TooltipTrigger>
            <TooltipContent>{feature.label}</TooltipContent>
          </Tooltip>
        ))}
    </span>
  )
}

function ModelName(props: { model: ProviderModel }) {
  return (
    <div className="flex flex-col">
      <span className="flex flex-wrap items-center gap-2 break-words">
        {props.model.name}
        {props.model.free ? <Badge variant="secondary">Free</Badge> : null}
        {props.model.unconfirmed ? <Badge variant="outline">Not available yet</Badge> : null}
      </span>
      <span className="font-mono text-xs break-all text-muted-foreground">{props.model.id}</span>
      {props.model.description ? (
        <span className="text-xs text-muted-foreground">{props.model.description}</span>
      ) : null}
    </div>
  )
}

const byToken = (type: string) => type === "chat" || type === "decision"

const priceText = (model: ProviderModel) => {
  if (model.rate) return rateLabel(model.rate)
  return model.price ? `${usd(model.price.input)} in, ${usd(model.price.output)} out / 1M tokens` : "–"
}

function ModelHeader(props: { subscription: boolean; type: string }) {
  return (
    <TableHeader>
      <TableRow>
        <TableHead>Model</TableHead>
        <TableHead>Features</TableHead>
        <TableHead className="text-right">Released</TableHead>
        {byToken(props.type) ? <TableHead className="text-right">Context</TableHead> : null}
        {props.subscription ? <TableHead>Plans</TableHead> : null}
        {!props.subscription && byToken(props.type) ? (
          <>
            <TableHead className="text-right">Input /1M</TableHead>
            <TableHead className="text-right">Output /1M</TableHead>
            <TableHead className="text-right">Cache read /1M</TableHead>
          </>
        ) : null}
        {props.subscription || byToken(props.type) ? null : <TableHead className="text-right">Price</TableHead>}
        {props.subscription ? null : <TableHead className="w-16">On</TableHead>}
      </TableRow>
    </TableHeader>
  )
}

function PriceCells(props: { model: ProviderModel; type: string }) {
  if (!byToken(props.type))
    return <TableCell className="text-right whitespace-nowrap tabular-nums">{priceText(props.model)}</TableCell>
  const price = props.model.price
  return (
    <>
      <TableCell className="text-right tabular-nums">{usd(price?.input)}</TableCell>
      <TableCell className="text-right tabular-nums">{usd(price?.output)}</TableCell>
      <TableCell className="text-right tabular-nums">{usd(price?.cacheRead)}</TableCell>
    </>
  )
}

function ModelRow(props: {
  model: ProviderModel
  type: string
  subscription: boolean
  onSwitch?: ((enabled: boolean) => void) | undefined
}) {
  const model = props.model
  return (
    <TableRow>
      <TableCell className="w-full max-w-0 whitespace-normal">
        <ModelName model={model} />
      </TableCell>
      <TableCell>
        <Features model={model} />
      </TableCell>
      <TableCell className="text-right whitespace-nowrap tabular-nums">{released(model.released)}</TableCell>
      {byToken(props.type) ? <TableCell className="text-right tabular-nums">{tokens(model.context)}</TableCell> : null}
      {props.subscription ? (
        <TableCell className="whitespace-nowrap">{model.plans?.join(", ") ?? "–"}</TableCell>
      ) : null}
      {props.subscription ? null : <PriceCells model={model} type={props.type} />}
      {props.subscription ? null : (
        <TableCell>
          <Switch
            aria-label={`${model.name} on`}
            checked={model.enabled}
            disabled={!props.onSwitch}
            onCheckedChange={(enabled) => props.onSwitch?.(enabled)}
          />
        </TableCell>
      )}
    </TableRow>
  )
}

const emptyText = (name: string, type: string, filter: Filter) => {
  const kind = ModelTypes.labelOf(type).toLowerCase()
  return filter === "All" ? `${name} has no ${kind} models.` : `No ${kind} models match “${filter}”.`
}

function ModelFilters(props: {
  filter: Filter
  type: string
  types: ReadonlyArray<readonly [string, string]>
  onFilter: (filter: Filter) => void
  onType: (type: string) => void
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <Tabs
        value={props.filter}
        onValueChange={(value) => props.onFilter(filters.find((each) => each === value) ?? "All")}
      >
        <TabsList aria-label="Filter models">
          {filters.map((each) => (
            <TabsTrigger key={each} value={each}>
              {each}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
      {props.types.length > 1 ? (
        <Tabs value={props.type} onValueChange={(value) => props.onType(String(value))}>
          <TabsList aria-label="Model type">
            {props.types.map((each) => (
              <TabsTrigger key={each[0]} value={each[0]}>
                {each[1]}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
      ) : (
        <Badge variant="outline">{ModelTypes.labelOf(props.type)}</Badge>
      )}
    </div>
  )
}

const connections = (provider: ProviderInfo): ReadonlyArray<Method | undefined> => {
  if (provider.builtIn) return [undefined]
  const ready = provider.methods.filter((method) =>
    method === "key" ? provider.key !== null : provider.subscriptions.length > 0,
  )
  return ready.length > 0 ? ready.toSorted((method) => (method === provider.method ? -1 : 1)) : [provider.method]
}

const listNames: Readonly<Record<Method, string>> = { key: "API key", subscription: "subscription" }

function ModelTable(props: {
  provider: ProviderInfo
  method: Method | undefined
  type: string
  label: string
  list: ProviderModelList
}) {
  const { api } = RouterContext.useRouterContext()
  const update = useMutation(api.provider.models.update.mutationOptions())
  const change = (model: { readonly id: string; readonly enabled: boolean }) =>
    update.mutate(
      { id: props.provider.id, models: [model] },
      { onError: (error) => toast.error("Couldn’t change the models", { description: errorMessage(error) }) },
    )
  const subscription = props.method === "subscription"
  return (
    <Table aria-label={props.label}>
      <ModelHeader subscription={subscription} type={props.type} />
      <TableBody>
        {props.list.models.map((model) => (
          <ModelRow
            key={model.id}
            model={model}
            type={props.type}
            subscription={subscription}
            onSwitch={
              props.list.canManage && !subscription ? (enabled) => change({ id: model.id, enabled }) : undefined
            }
          />
        ))}
      </TableBody>
    </Table>
  )
}

const typeIn = (models: ReadonlyArray<ProviderModel>, chosen: string | undefined) => {
  const types = ModelTypes.labels.filter((each) => models.some((model) => model.type === each[0]))
  const type = types.find((each) => each[0] === chosen) ?? types.at(0)
  return { types, type: type?.[0] ?? "chat" }
}

function Models(props: { provider: ProviderInfo; method: Method | undefined; name: string | undefined }) {
  const provider = props.provider
  const subscription = props.method === "subscription"
  const { api } = RouterContext.useRouterContext()
  const list = useQuery(
    api.provider.models.list.queryOptions({ id: provider.id, ...(props.method && { method: props.method }) }),
  )
  const [filter, setFilter] = useState<Filter>("All")
  const [typeChoice, setTypeChoice] = useState<string>()
  const shapeId = useShapeId(`provider-models-${props.method ?? "built-in"}`)
  const data = list.data ?? sample
  const { types, type } = typeIn(data.models, typeChoice)
  const shown = data.models.filter((model) => model.type === type && shownBy[filter](model))
  const title = subscription ? "Models your subscriptions serve" : "Models on your API key"
  return (
    <section aria-label={props.name ?? `${provider.name} models`} className="flex flex-col gap-3">
      {subscription || props.name ? (
        <h2 className="text-sm font-medium">
          {title} ({data.models.length})
        </h2>
      ) : null}
      <ModelFilters filter={filter} type={type} types={types} onFilter={setFilter} onType={setTypeChoice} />
      <Loading id={shapeId} loading={list.isPending} label="Loading models">
        {shown.length === 0 && !list.isPending ? (
          <EmptyState>{list.isError ? errorMessage(list.error) : emptyText(provider.name, type, filter)}</EmptyState>
        ) : (
          <ModelTable
            provider={provider}
            method={props.method}
            type={type}
            label={props.name ?? "Models"}
            list={{ canManage: data.canManage, models: shown }}
          />
        )}
      </Loading>
    </section>
  )
}

function KeySection(props: { provider: ProviderInfo; onConnect: () => void; onRemove: () => void }) {
  const key = props.provider.key
  return (
    <section aria-label="API key" className="flex flex-col gap-2">
      <h2 className="text-sm font-medium">API key</h2>
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        {key ? (
          <span>
            <span className="font-mono">…{key.last4}</span>
            {key.savedBy?.name ? ` · ${key.savedBy.name}` : ""}
          </span>
        ) : (
          <span>No key. Your organization pays {props.provider.name} for these models.</span>
        )}
        {props.provider.canManage ? (
          <span className="flex gap-1">
            <Button size="sm" variant="outline" onClick={props.onConnect}>
              <IconKey />
              {key ? "Replace key" : "Add key"}
            </Button>
            {key ? (
              <Button size="sm" variant="ghost" onClick={props.onRemove}>
                Remove key
              </Button>
            ) : null}
          </span>
        ) : null}
      </div>
    </section>
  )
}

function SeatCard(props: {
  connection: RenInferenceConnection
  onReconnect: () => void
  onRename: (label: string) => Promise<unknown>
  onRemove: () => void
}) {
  const connection = props.connection
  return (
    <Card className="relative gap-3 border px-4 ring-0">
      <div
        className={connection.canReconnect ? "flex min-w-0 flex-col gap-1 pr-36" : "flex min-w-0 flex-col gap-1 pr-8"}
      >
        <span className="truncate text-sm font-medium">
          {connection.canManage ? (
            <EditableText value={connection.label} label="subscription name" required onCommit={props.onRename} />
          ) : (
            connection.label
          )}
        </span>
        <span className="flex items-center gap-2 text-xs text-muted-foreground">
          <StatusBadge tone={connection.status.tone}>{connection.status.label}</StatusBadge>
          {connection.plan ? <span>· {connection.plan}</span> : null}
          {connection.availability === "limited" &&
          connection.availableAt &&
          !connection.limits.some((limit) => (limit.percent ?? 0) >= 100) ? (
            <span>· free again {formatWeekdayTime(connection.availableAt)}</span>
          ) : null}
        </span>
      </div>
      {connection.canManage ? (
        <div className="absolute top-3 right-3 z-10 flex items-center gap-1">
          {connection.canReconnect ? (
            <Button variant="secondary" size="sm" onClick={props.onReconnect}>
              Sign in again
            </Button>
          ) : null}
          <Button
            variant="ghost"
            size="icon-sm"
            className="text-muted-foreground"
            aria-label={`Remove ${connection.label}`}
            onClick={props.onRemove}
          >
            <IconTrash />
          </Button>
        </div>
      ) : null}
      {connection.limits.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          {connection.canReconnect ? "Sign in again to keep using it." : "Usage isn’t available yet."}
        </p>
      ) : (
        <SubscriptionLimits limits={connection.limits} />
      )}
    </Card>
  )
}

function Subscriptions(props: {
  provider: ProviderInfo
  onSignIn: () => void
  onRename: (id: string, label: string) => Promise<unknown>
  onRemove: (connection: RenInferenceConnection) => void
}) {
  const provider = props.provider
  return (
    <section aria-label="Subscriptions" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-medium">Subscriptions</h2>
        <Button size="sm" variant="outline" onClick={() => props.onSignIn()}>
          <IconPlus />
          {provider.signIn ?? `Connect your ${provider.name}`}
        </Button>
      </div>
      {provider.subscriptions.length === 0 ? (
        <p className="text-xs text-muted-foreground">No subscription yet. Any member can connect theirs.</p>
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {provider.subscriptions.map((connection) => (
            <SeatCard
              key={connection.id}
              connection={connection}
              onReconnect={props.onSignIn}
              onRename={(label) => props.onRename(connection.id, label)}
              onRemove={() => props.onRemove(connection)}
            />
          ))}
        </div>
      )}
    </section>
  )
}

function ProviderControls(props: { provider: ProviderInfo }) {
  const { api } = RouterContext.useRouterContext()
  const provider = props.provider
  // oxlint-disable-next-line ren/no-comments -- One provider's changes run in click order (a mutation scope), so a quick Off then On ends On.
  const update = useMutation({ ...api.provider.update.mutationOptions(), scope: { id: `provider-${provider.id}` } })
  const failed = (error: unknown) => toast.error("Couldn’t change the provider", { description: errorMessage(error) })
  const enabled = update.isPending ? (update.variables.enabled ?? provider.enabled) : provider.enabled
  return (
    <div className="flex flex-wrap items-center gap-3">
      <ProviderMark provider={provider.name} logo={provider.logo} letter className="size-6" />
      <label className="flex items-center gap-2 text-sm">
        <Switch
          aria-label={`${provider.name} on`}
          checked={enabled}
          disabled={!provider.canManage}
          onCheckedChange={(next) => update.mutate({ id: provider.id, enabled: next }, { onError: failed })}
        />
        {enabled ? "On" : "Off"}
      </label>
    </div>
  )
}

function ChatsUse(props: { provider: ProviderInfo }) {
  const { api } = RouterContext.useRouterContext()
  const update = useMutation(api.provider.update.mutationOptions())
  const provider = props.provider
  const usable = provider.subscriptions.filter(
    (seat) => seat.availability === "ready" || seat.availability === "limited",
  )
  const full = usable.length > 0 && usable.every((seat) => seat.availability === "limited")
  const freeAgain = usable.reduce<string | undefined>(
    (soonest, seat) => (seat.availableAt && (!soonest || seat.availableAt < soonest) ? seat.availableAt : soonest),
    undefined,
  )
  const ready: Record<Method, boolean> = { subscription: usable.length > 0, key: provider.key !== null }
  const seatsSummary = () => {
    if (provider.subscriptions.length === 0) return "None connected"
    if (usable.length < provider.subscriptions.length)
      return `${usable.length} of ${provider.subscriptions.length} ready`
    if (full)
      return `${usable.length} connected · at its limit${freeAgain ? ` until ${formatWeekdayTime(freeAgain)}` : ""}`
    return `${provider.subscriptions.length} connected`
  }
  const problem: Partial<Record<string, string>> = {
    needs_sign_in: "needs a new sign-in",
    blocked: `is blocked by ${provider.name}`,
  }
  const unusable = provider.subscriptions.flatMap((seat) => {
    const why = problem[seat.availability]
    return why ? [`${seat.label} ${why}`] : []
  })
  const options = [
    {
      value: "subscription" as const,
      title: "Subscriptions",
      summary: seatsSummary(),
    },
    { value: "key" as const, title: "API key", summary: provider.key ? `…${provider.key.last4}` : "Not added" },
  ]
  const active = provider.method === "key" ? "key" : "subscription"
  return (
    <FieldSet>
      <FieldLegend variant="label">Chats use</FieldLegend>
      <RadioGroup
        value={active}
        className="grid-cols-1 sm:grid-cols-2"
        disabled={!provider.canManage || update.isPending}
        onValueChange={(value) => {
          const method = value === "key" ? "key" : "subscription"
          update.mutate(
            { id: provider.id, method },
            { onError: (error) => toast.error("Couldn’t change it", { description: errorMessage(error) }) },
          )
        }}
      >
        {options.map((option) => (
          <Field
            key={option.value}
            orientation="horizontal"
            className="rounded-lg border p-3"
            data-disabled={(!ready[option.value] && option.value !== active) || undefined}
          >
            <RadioGroupItem
              value={option.value}
              id={`chats-use-${option.value}`}
              disabled={!ready[option.value] && option.value !== active}
            />
            <FieldContent>
              <FieldLabel htmlFor={`chats-use-${option.value}`}>
                {option.title}
                {option.value === active ? <Badge variant="secondary">In use</Badge> : null}
              </FieldLabel>
              <FieldDescription>{option.summary}</FieldDescription>
            </FieldContent>
          </Field>
        ))}
      </RadioGroup>
      {ready[active] ? null : (
        <Alert>
          <AlertDescription>
            {active === "subscription" && unusable.length > 0
              ? `Chats can’t use ${provider.name} now: ${unusable.join(", ")}.`
              : `Chats can’t use ${provider.name} yet: ${active === "key" ? "add a key" : "connect a subscription"}, or switch to the other once it is connected.`}
          </AlertDescription>
        </Alert>
      )}
    </FieldSet>
  )
}

function ProviderConnection(props: { provider: ProviderInfo }) {
  const { api } = RouterContext.useRouterContext()
  const removeKey = useMutation(api.provider.key.remove.mutationOptions())
  const rename = useMutation(api["ren-inference"].connection.rename.mutationOptions())
  const removeSeat = useMutation(api["ren-inference"].connection.remove.mutationOptions())
  const [connecting, setConnecting] = useState<Method>()
  const [removing, setRemoving] = useState<{ title: string; run: () => Promise<unknown> }>()
  const provider = props.provider
  const failed = (action: string) => (error: unknown) => toast.error(action, { description: errorMessage(error) })
  return (
    <div className="flex flex-col gap-6">
      {provider.methods.length > 1 ? <ChatsUse provider={provider} /> : null}
      {provider.methods.includes("key") ? (
        <KeySection
          provider={provider}
          onConnect={() => setConnecting("key")}
          onRemove={() =>
            setRemoving({
              title: `Remove the ${provider.name} key?`,
              run: () => removeKey.mutateAsync({ id: provider.id }, { onError: failed("Couldn’t remove the key") }),
            })
          }
        />
      ) : null}
      {provider.methods.includes("subscription") ? (
        <Subscriptions
          provider={provider}
          onSignIn={() => setConnecting("subscription")}
          onRename={(seat, label) => rename.mutateAsync({ id: seat, label }, { onError: failed("Couldn’t rename") })}
          onRemove={(connection) =>
            setRemoving({
              title: `Remove ${connection.label}?`,
              run: () => removeSeat.mutateAsync({ id: connection.id }, { onError: failed("Couldn’t remove") }),
            })
          }
        />
      ) : null}
      {connecting ? (
        <ConnectDialog
          provider={provider}
          method={connecting}
          onOpenChange={(open) => {
            if (!open) setConnecting(undefined)
          }}
          onConnected={() => setConnecting(undefined)}
        />
      ) : null}
      {removing ? (
        <ConfirmDialog
          open
          onOpenChange={(open) => {
            if (!open) setRemoving(undefined)
          }}
          confirmation={{
            title: removing.title,
            description: "New requests stop using it right away.",
            action: "Remove",
          }}
          onConfirm={removing.run}
        />
      ) : null}
    </div>
  )
}

function ProviderDetails(props: { provider: ProviderInfo }) {
  const provider = props.provider
  const methods = connections(provider)
  return (
    <>
      {provider.builtIn ? null : <ProviderConnection provider={provider} />}
      {provider.enabled ? null : (
        <p className="text-sm text-muted-foreground">Off. Its models are not in your team’s pickers.</p>
      )}
      {methods.map((method) => (
        <Models
          key={method ?? "built-in"}
          provider={provider}
          method={method}
          name={methods.length > 1 && method ? `${provider.name} ${listNames[method]} models` : undefined}
        />
      ))}
    </>
  )
}

export function ProviderPage() {
  const { api } = RouterContext.useRouterContext()
  const id = route.useParams({ select: (params) => params.id })
  const list = useQuery({ ...api.provider.list.queryOptions(), retry: false })
  const provider = list.data?.providers.find((each) => each.id === id)
  const name = provider?.name ?? "Provider"
  const shapeId = useShapeId("provider")
  return (
    <Page
      title={name}
      description={
        provider?.builtIn
          ? "Built in: your organization uses these models without a key."
          : "Turn the provider and each of its models on or off. Only models that are on reach chats."
      }
      width="wide"
      back={
        <Link
          to="/settings/providers"
          className={buttonVariants({
            variant: "ghost",
            size: "sm",
            className: "px-0 text-muted-foreground has-[>svg]:px-0",
          })}
        >
          <IconArrowLeft />
          Back to models
        </Link>
      }
      aside={provider ? <ProviderControls provider={provider} /> : null}
    >
      {list.isError ? <EmptyState>{errorMessage(list.error)}</EmptyState> : null}
      {list.isPending ? (
        <Loading id={shapeId} loading label="Loading models">
          <RowsSample count={8} />
        </Loading>
      ) : null}
      {provider ? <ProviderDetails provider={provider} /> : null}
    </Page>
  )
}

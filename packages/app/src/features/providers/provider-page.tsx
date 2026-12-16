import { useState } from "react"
import type { ModelsPrice, ProviderInfo, ProviderModel, ProviderModelList, RenInferenceConnection } from "@ren/client"
import { useMutation, useQuery } from "@tanstack/react-query"
import { getRouteApi, Link } from "@tanstack/react-router"
import {
  IconArrowLeft,
  IconBrain,
  IconFileText,
  IconKey,
  IconMicrophone,
  IconPhoto,
  IconPlus,
  IconTrash,
  IconVideo,
} from "@tabler/icons-react"
import { Badge } from "@ren/ui/badge"
import { Button, buttonVariants } from "@ren/ui/button"
import { Card } from "@ren/ui/card"
import { Loading } from "@ren/ui/loading"
import { Alert, AlertDescription, AlertTitle } from "@ren/ui/alert"
import { toast } from "@ren/ui/sonner"
import { Switch } from "@ren/ui/switch"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@ren/ui/table"
import { Tabs, TabsList, TabsTrigger } from "@ren/ui/tabs"
import { formatUtcDate, formatUtcMonth, formatWeekdayTime } from "@ren/ui/time"
import { Tooltip, TooltipContent, TooltipTrigger } from "@ren/ui/tooltip"
import { ConfirmDialog } from "../../components/confirm-dialog.js"
import { EditableText } from "../../components/editable-text.js"
import { EmptyState } from "../../components/empty-state.js"
import { Page, Row, Rows, Section, useShapeId } from "../../components/page.js"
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
  { label: "Reads video", icon: IconVideo, has: (model: ProviderModel) => model.input.includes("video") },
  { label: "Reads audio", icon: IconMicrophone, has: (model: ProviderModel) => model.input.includes("audio") },
]

const prices = (
  type: string,
): ReadonlyArray<{ readonly label: string; readonly of: (price: ModelsPrice) => number | undefined }> => {
  if (type === "image") return [{ label: "Per image", of: (price) => price.image }]
  if (type === "video") return [{ label: "Per second", of: (price) => price.second }]
  return [
    { label: "Input /1M", of: (price) => price.input },
    { label: "Output /1M", of: (price) => price.output },
    { label: "Cache read /1M", of: (price) => price.cacheRead },
  ]
}

const hasContext = (type: string) => type !== "image" && type !== "video"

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
      </span>
      <span className="font-mono text-xs break-all text-muted-foreground">{props.model.id}</span>
      {props.model.description ? (
        <span className="text-xs text-muted-foreground">{props.model.description}</span>
      ) : null}
    </div>
  )
}

function ModelHeader(props: { subscription: boolean; type: string }) {
  return (
    <TableHeader>
      <TableRow>
        <TableHead>Model</TableHead>
        <TableHead>Features</TableHead>
        <TableHead className="text-right">Released</TableHead>
        {hasContext(props.type) ? <TableHead className="text-right">Context</TableHead> : null}
        {props.subscription ? (
          <TableHead>Plans</TableHead>
        ) : (
          prices(props.type).map((column) => (
            <TableHead key={column.label} className="text-right">
              {column.label}
            </TableHead>
          ))
        )}
        {props.subscription ? null : <TableHead className="w-16">On</TableHead>}
      </TableRow>
    </TableHeader>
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
      {hasContext(props.type) ? (
        <TableCell className="text-right tabular-nums">{tokens(model.context)}</TableCell>
      ) : null}
      {props.subscription ? (
        <TableCell className="whitespace-nowrap">{model.plans?.join(", ") ?? "–"}</TableCell>
      ) : (
        prices(props.type).map((column) => (
          <TableCell key={column.label} className="text-right tabular-nums">
            {usd(model.price ? column.of(model.price) : undefined)}
          </TableCell>
        ))
      )}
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

const subscriptionsOnly = (provider: ProviderInfo) =>
  provider.methods.includes("subscription") && !provider.allowed.includes("key")

function Models(props: { providerId: string; name: string; provider: ProviderInfo | undefined }) {
  const subscription = props.provider ? subscriptionsOnly(props.provider) : false
  const { api } = RouterContext.useRouterContext()
  const list = useQuery(api.provider.models.list.queryOptions({ id: props.providerId }))
  const update = useMutation(api.provider.models.update.mutationOptions())
  const [filter, setFilter] = useState<Filter>("All")
  const [typeChoice, setTypeChoice] = useState<string>()
  const shapeId = useShapeId("provider-models")
  const data = list.data ?? sample
  const types = ModelTypes.labels.filter((each) => data.models.some((model) => model.type === each[0]))
  const type = typeChoice && types.some((each) => each[0] === typeChoice) ? typeChoice : (types.at(0)?.[0] ?? "chat")
  const shown = data.models.filter((model) => model.type === type && shownBy[filter](model))
  const failed = (error: unknown) => toast.error("Couldn’t change the models", { description: errorMessage(error) })
  return (
    <section aria-label={`${props.name} models`} className="flex flex-col gap-3">
      {subscription ? (
        <h2 className="text-sm font-medium">Models your subscriptions serve ({data.models.length})</h2>
      ) : null}
      <ModelFilters filter={filter} type={type} types={types} onFilter={setFilter} onType={setTypeChoice} />
      <Loading id={shapeId} loading={list.isPending} label="Loading models">
        {(list.isError || shown.length === 0) && !list.isPending ? (
          <EmptyState>{list.isError ? errorMessage(list.error) : emptyText(props.name, type, filter)}</EmptyState>
        ) : (
          <Table aria-label="Models">
            <ModelHeader subscription={subscription} type={type} />
            <TableBody>
              {shown.map((model) => (
                <ModelRow
                  key={model.id}
                  model={model}
                  type={type}
                  subscription={subscription}
                  onSwitch={
                    data.canManage && !subscription
                      ? (enabled) =>
                          update.mutate(
                            { id: props.providerId, models: [{ id: model.id, enabled }] },
                            { onError: failed },
                          )
                      : undefined
                  }
                />
              ))}
            </TableBody>
          </Table>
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
          {connection.canReconnect ? "Sign in again to keep using it." : "Usage appears after the first request."}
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

const usableSeats = (provider: ProviderInfo) =>
  provider.subscriptions.filter((seat) => seat.availability === "ready" || seat.availability === "limited")

const seatsSummary = (provider: ProviderInfo) => {
  const usable = usableSeats(provider)
  if (provider.subscriptions.length === 0) return "None connected"
  if (usable.length < provider.subscriptions.length) return `${usable.length} of ${provider.subscriptions.length} ready`
  if (!usable.every((seat) => seat.availability === "limited")) return `${provider.subscriptions.length} connected`
  const freeAgain = usable.reduce<string | undefined>(
    (soonest, seat) => (seat.availableAt && (!soonest || seat.availableAt < soonest) ? seat.availableAt : soonest),
    undefined,
  )
  return `${usable.length} connected · at its limit${freeAgain ? ` until ${formatWeekdayTime(freeAgain)}` : ""}`
}

function AllowedConnections(props: { provider: ProviderInfo }) {
  const { api } = RouterContext.useRouterContext()
  const provider = props.provider
  const update = useMutation({ ...api.provider.update.mutationOptions(), scope: { id: `provider-${provider.id}` } })
  const allowed = update.isPending ? (update.variables.allowed ?? provider.allowed) : provider.allowed
  const usable = usableSeats(provider)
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
      value: "key" as const,
      title: provider.key ? `API key …${provider.key.last4}` : "API key",
      summary: provider.key ? `Your ${provider.name} account pays` : "Not added",
    },
    {
      value: "subscription" as const,
      title: "Subscriptions",
      summary: `${seatsSummary(provider)} · The plan pays`,
    },
  ].filter((option) => provider.methods.includes(option.value))
  const label: Record<Method, string> = { key: "the API key", subscription: "the subscriptions" }
  const only = provider.allowed.at(0)
  return (
    <Section
      title="Allowed connections"
      description="Chats and defaults can use only allowed connections. Turning one off doesn’t move work elsewhere: defaults that use it stop with a reason."
    >
      {provider.upgraded && only ? (
        <Alert>
          <AlertTitle>
            Only {label[only]} {only === "key" ? "is" : "are"} allowed
          </AlertTitle>
          <AlertDescription>
            Chats used {only === "key" ? "it" : "them"} before this change. Allow the other connection to choose it for
            chats and defaults.
          </AlertDescription>
        </Alert>
      ) : null}
      <Rows>
        {options.map((option) => (
          <Row key={option.value} title={option.title} description={option.summary}>
            <Switch
              aria-label={`Allow ${label[option.value]}`}
              checked={allowed.includes(option.value)}
              disabled={!provider.canManage}
              onCheckedChange={(next) =>
                update.mutate(
                  {
                    id: provider.id,
                    allowed: next
                      ? [...allowed.filter((each) => each !== option.value), option.value]
                      : allowed.filter((each) => each !== option.value),
                  },
                  { onError: (error) => toast.error("Couldn’t change it", { description: errorMessage(error) }) },
                )
              }
            />
          </Row>
        ))}
      </Rows>
      {allowed.includes("subscription") && unusable.length > 0 && usable.length === 0 ? (
        <Alert>
          <AlertDescription>{`Agents can’t use the ${provider.name} subscriptions now: ${unusable.join(", ")}.`}</AlertDescription>
        </Alert>
      ) : null}
    </Section>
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
      {provider.methods.length > 1 ? <AllowedConnections provider={provider} /> : null}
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

export function ProviderPage() {
  const { api } = RouterContext.useRouterContext()
  const id = route.useParams({ select: (params) => params.id })
  const list = useQuery({ ...api.provider.list.queryOptions(), retry: false })
  const provider = list.data?.providers.find((each) => each.id === id)
  const name = provider?.name ?? "Provider"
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
          Back to providers
        </Link>
      }
      aside={provider ? <ProviderControls provider={provider} /> : null}
    >
      {list.isError ? <EmptyState>{errorMessage(list.error)}</EmptyState> : null}
      {provider && !provider.builtIn ? <ProviderConnection provider={provider} /> : null}
      {provider && !provider.enabled ? (
        <p className="text-sm text-muted-foreground">Off. Its models are not in your team’s pickers.</p>
      ) : null}
      <Models providerId={id} name={name} provider={provider} />
    </Page>
  )
}

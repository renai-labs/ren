import { useDeferredValue, useRef, useState } from "react"
import type { ProviderInfo, ProviderPage } from "@ren/client"
import type { ModelTypes as OperationTypes } from "@ren/schema/model-types"
import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { IconKey, IconSearch } from "@tabler/icons-react"
import { Badge } from "@ren/ui/badge"
import { Button, buttonVariants } from "@ren/ui/button"
import { InputGroup, InputGroupAddon, InputGroupInput } from "@ren/ui/input-group"
import { Loading } from "@ren/ui/loading"
import { EmptyState } from "../../components/empty-state.js"
import { Page, Section, useShapeId } from "../../components/page.js"
import { ProviderMark } from "../../components/provider-mark.js"
import { RouterContext } from "../../lib/router-context.js"
import { ConnectDialog } from "./connect-dialog.js"
import { DefaultsSection } from "./defaults-section.js"
import { Work } from "./work.js"
import { ModelTypes } from "./model-types.js"
import { errorMessage } from "../../lib/errors.js"

const sample: ProviderPage = {
  providers: Array.from({ length: 6 }, (_, index) => ({
    id: `sample-${index}`,
    name: "Provider",
    payer: "customer",
    builtIn: false,
    added: false,
    enabled: true,
    methods: [],
    fields: [],
    key: null,
    subscriptions: [],
    modelTypes: { chat: 10 },
    offers: [],
    canManage: false,
  })),
}

const normalized = (value: string) => value.trim().toLowerCase()

const connected = (provider: ProviderInfo) =>
  provider.builtIn || provider.subscriptions.length > 0 || provider.key !== null

function Connection(props: { provider: ProviderInfo }) {
  const provider = props.provider
  if (provider.builtIn) return <span>Built in</span>
  const seats = provider.subscriptions.length
  const parts = [
    ...(seats > 0 ? [seats === 1 ? "1 subscription" : `${seats} subscriptions`] : []),
    ...(provider.key ? [`Key …${provider.key.last4}`] : []),
  ]
  return <span>{parts.join(" · ")}</span>
}

function ProviderCard(props: { provider: ProviderInfo; onConnect: () => void }) {
  const provider = props.provider
  const count = ModelTypes.total(provider.modelTypes)
  return (
    <li
      aria-label={provider.name}
      className="relative flex min-w-0 flex-col gap-3 rounded-xl border bg-card p-4 transition-colors hover:bg-accent/40"
    >
      <div className="flex min-w-0 items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <ProviderMark provider={provider.name} logo={provider.logo} letter className="size-6" />
          <Link
            to="/settings/providers/$id"
            params={{ id: provider.id }}
            className="truncate text-sm font-medium after:absolute after:inset-0 after:rounded-xl"
          >
            {provider.name}
          </Link>
        </div>
        {connected(provider) ? (
          <Badge variant={provider.enabled ? "secondary" : "outline"}>{provider.enabled ? "On" : "Off"}</Badge>
        ) : null}
        {!connected(provider) &&
        (provider.methods.includes("subscription") || (provider.canManage && provider.fields.length > 0)) ? (
          <Button
            size="sm"
            variant="outline"
            className="relative z-10"
            aria-label={`Connect ${provider.name}`}
            onClick={props.onConnect}
          >
            Connect
          </Button>
        ) : null}
      </div>
      <p className="text-xs text-muted-foreground">
        <span className="underline decoration-dotted underline-offset-2">{ModelTypes.countText(count)}</span>
        {connected(provider) ? (
          <>
            {" · "}
            <Connection provider={provider} />
          </>
        ) : null}
      </p>
    </li>
  )
}

export function ProvidersPage() {
  const { api } = RouterContext.useRouterContext()
  const list = useQuery({ ...api.provider.list.queryOptions(), retry: false })
  const [query, setQuery] = useState("")
  const [needed, setNeeded] = useState<OperationTypes.Type>()
  const providers = useRef<HTMLDivElement>(null)
  const searchInput = useRef<HTMLInputElement>(null)
  const [connecting, setConnecting] = useState<ProviderInfo>()
  const shapeId = useShapeId("providers")
  const search = normalized(useDeferredValue(query))
  const shown = (list.data ?? sample).providers.filter(
    (provider) =>
      (!search || normalized(provider.name).includes(search) || normalized(provider.id).includes(search)) &&
      (!needed || (!provider.builtIn && provider.offers.includes(needed))),
  )
  const showAll = () => {
    setQuery("")
    setNeeded(undefined)
  }
  return (
    <Page
      title="Models"
      description="The models your team’s agents run on: Ren’s, your own keys and your team’s subscriptions."
      width="wide"
      aside={
        <Link to="/settings/providers/keys" className={buttonVariants({ variant: "outline" })}>
          <IconKey />
          Inference keys
        </Link>
      }
    >
      <DefaultsSection
        onConnect={(operation) => {
          setQuery("")
          setNeeded(operation)
          providers.current?.scrollIntoView({ block: "start" })
          searchInput.current?.focus({ preventScroll: true })
        }}
      />
      <div ref={providers} className="scroll-mt-8">
        <Section title="Providers" description="Turn providers on, add keys and connect subscriptions.">
          <InputGroup>
            <InputGroupAddon>
              <IconSearch />
            </InputGroupAddon>
            <InputGroupInput
              ref={searchInput}
              aria-label="Search providers"
              placeholder="Search for provider…"
              value={query}
              onChange={(event) => setQuery(event.currentTarget.value)}
            />
          </InputGroup>
          {needed ? (
            <output className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
              Providers for “{Work.titleOf(needed)}”.
              <Button variant="ghost" size="sm" onClick={showAll}>
                Show all providers
              </Button>
            </output>
          ) : null}
          <Loading id={shapeId} loading={list.isPending} label="Loading providers">
            {list.isError ? <EmptyState>{errorMessage(list.error)}</EmptyState> : null}
            {!list.isError && shown.length === 0 && !list.isPending ? (
              <EmptyState
                action={
                  <Button variant="outline" onClick={showAll}>
                    Show all providers
                  </Button>
                }
              >
                {search ? `No provider matches “${query}”` : "No compatible providers available"}
              </EmptyState>
            ) : null}
            {!list.isError && shown.length > 0 ? (
              <ul aria-label="Providers" className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {shown.map((provider) => (
                  <ProviderCard key={provider.id} provider={provider} onConnect={() => setConnecting(provider)} />
                ))}
              </ul>
            ) : null}
          </Loading>
        </Section>
      </div>
      {connecting ? (
        <ConnectDialog
          provider={connecting}
          choose
          onOpenChange={(open) => {
            if (!open) setConnecting(undefined)
          }}
          onConnected={() => setConnecting(undefined)}
        />
      ) : null}
    </Page>
  )
}

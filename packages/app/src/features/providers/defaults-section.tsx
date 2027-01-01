import { useState, type ReactNode } from "react"
import type { ProviderChoice, ProviderDefault, ProviderStatus } from "@ren/client"
import { ModelTypes } from "@ren/schema/model-types"
import { useMutation, useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { IconAlertTriangle, IconChevronDown } from "@tabler/icons-react"
import { Alert, AlertDescription, AlertTitle } from "@ren/ui/alert"
import { Button, buttonVariants } from "@ren/ui/button"
import { Loading } from "@ren/ui/loading"
import { toast } from "@ren/ui/sonner"
import { ModelPalette, payerLabel, priceLabel } from "../../components/model-picker.js"
import { Row, Rows, Section, useShapeId } from "../../components/page.js"
import { EmptyState } from "../../components/empty-state.js"
import { ProviderMark } from "../../components/provider-mark.js"
import { StatusBadge, type StatusTone } from "../../components/status-badge.js"
import { errorMessage } from "../../lib/errors.js"
import { RouterContext } from "../../lib/router-context.js"
import { Work } from "./work.js"

const statuses: Readonly<Record<ProviderStatus, { readonly label: string; readonly tone: StatusTone }>> = {
  limited: { label: "At its limit", tone: "warn" },
  revoked: { label: "Sign-in needed", tone: "error" },
  unconfirmed: { label: "Not confirmed", tone: "neutral" },
  unsupported: { label: "Not supported", tone: "error" },
  gone: { label: "Not offered", tone: "error" },
  off: { label: "Not connected", tone: "error" },
}

const connectionOf = (choice: ProviderChoice) => {
  const provider = choice.providerName ?? choice.providerID
  if (choice.payer === "ren") return "Ren credits"
  if (choice.method === "subscription") return `${provider} subscription`
  if (choice.method === "key") return `${provider} key`
  return provider
}

const payLine = (choice: ProviderChoice) =>
  [`${payerLabel(choice)} pays`, priceLabel(choice)].filter(Boolean).join(" · ")

const describe = (found: ProviderDefault) => {
  if (found.problem) return `${found.problem.reason} Ren won’t use another model or connection.`
  if (found.choice) return payLine(found.choice)
  return found.offered > 0 || found.off
    ? "Off. Agents don’t do this work."
    : "Off. None of your connections has a model for it."
}

function useLabel(found: ProviderDefault) {
  const { api } = RouterContext.useRouterContext()
  const list = useQuery({ ...api.provider.list.queryOptions(), retry: false })
  if (!found.chosen) return
  const { providerId, method } = ModelTypes.connectionOf(found.chosen.providerId)
  const provider =
    found.choice?.providerName ?? list.data?.providers.find((each) => each.id === providerId)?.name ?? providerId
  return {
    provider,
    connection: found.choice ? connectionOf(found.choice) : [provider, method].filter(Boolean).join(" "),
    model: found.choice?.name ?? found.chosen.modelId,
  }
}

function RouteChip(props: { found: ProviderDefault; disabled?: boolean; onOpen: () => void }) {
  const label = useLabel(props.found)
  return (
    <Button
      variant="outline"
      size="sm"
      disabled={props.disabled}
      aria-haspopup="dialog"
      className="max-w-full gap-1.5 font-normal max-sm:w-72 max-sm:justify-between sm:max-w-80"
      onClick={props.onOpen}
    >
      {label ? (
        <>
          <ProviderMark provider={label.provider} letter className="size-4" />
          <span className="flex min-w-0 items-center whitespace-nowrap">
            <span className="min-w-0 truncate text-muted-foreground">{label.connection}</span>
            <span aria-hidden className="mx-1 text-muted-foreground/40">
              /
            </span>
            <span className="truncate">{label.model}</span>
          </span>
        </>
      ) : (
        "None"
      )}
      <IconChevronDown className="text-muted-foreground" />
    </Button>
  )
}

const providerFixes: Partial<Record<ProviderStatus, string>> = { revoked: "Sign in again", off: "Open provider" }

const chooseAgain: ReadonlySet<ProviderStatus> = new Set(["unsupported", "gone"])

function FixAction(props: { status: ProviderStatus; found: ProviderDefault; onChoose: () => void }) {
  const label = providerFixes[props.status]
  if (label)
    return (
      <Link
        to="/settings/providers/$id"
        params={{ id: ModelTypes.connectionOf(props.found.chosen?.providerId ?? "").providerId }}
        className={buttonVariants({ variant: "ghost", size: "sm" })}
      >
        {label}
      </Link>
    )
  if (!chooseAgain.has(props.status)) return null
  return (
    <Button variant="ghost" size="sm" onClick={props.onChoose}>
      Choose another
    </Button>
  )
}

function DefaultRow(props: { found: ProviderDefault; children: ReactNode }) {
  const found = props.found
  const row = Work.kinds[found.operation]
  if (!row) return null
  const Icon = row.icon
  const status = found.problem && statuses[found.problem.status]
  return (
    <Row
      title={row.title}
      render={<section aria-label={row.title} />}
      badge={status ? <StatusBadge tone={status.tone}>{status.label}</StatusBadge> : null}
      description={describe(found)}
      media={
        <span className="flex size-8 items-center justify-center rounded-lg bg-muted text-muted-foreground">
          <Icon className="size-4" />
        </span>
      }
    >
      {props.children}
    </Row>
  )
}

function DefaultControls(props: { found: ProviderDefault; onConnect: (operation: ModelTypes.Type) => void }) {
  const { api } = RouterContext.useRouterContext()
  const [open, setOpen] = useState(false)
  const set = useMutation(api.provider.defaults.set.mutationOptions())
  const choices = useQuery({
    ...api.provider.choices.queryOptions({ operation: props.found.operation }),
    enabled: open,
  })
  const found = props.found
  const title = Work.titleOf(found.operation)
  const save = (model: ModelTypes.ModelRef | null) =>
    set.mutate(
      { operation: found.operation, model },
      { onError: (error) => toast.error(`${title}: the change didn’t finish`, { description: errorMessage(error) }) },
    )
  return (
    <>
      {found.problem ? <FixAction status={found.problem.status} found={found} onChoose={() => setOpen(true)} /> : null}
      {found.offered === 0 && !found.chosen ? (
        <>
          <span className="text-sm text-muted-foreground">None</span>
          <Button
            variant="outline"
            size="sm"
            aria-label={`Connect a provider to ${title.toLowerCase()}`}
            onClick={() => props.onConnect(found.operation)}
          >
            Connect a provider
          </Button>
        </>
      ) : (
        <RouteChip found={found} disabled={set.isPending} onOpen={() => setOpen(true)} />
      )}
      <ModelPalette
        title={`Choose a model: ${title}`}
        models={choices.data?.models ?? []}
        loading={choices.isPending}
        none={{ selected: !found.chosen, note: "Agents don’t do this work", onPick: () => save(null) }}
        value={found.chosen && { providerID: found.chosen.providerId, id: found.chosen.modelId }}
        open={open}
        onOpenChange={setOpen}
        onChange={(model) => save({ providerId: model.providerID, modelId: model.id })}
      />
    </>
  )
}

const sample = ModelTypes.released.map((operation): ProviderDefault => ({ operation, off: false, offered: 0 }))

export function DefaultsSection(props: { onConnect: (operation: ModelTypes.Type) => void }) {
  const { api } = RouterContext.useRouterContext()
  const defaults = useQuery({ ...api.provider.defaults.list.queryOptions(), retry: false })
  const shapeId = useShapeId("defaults")
  const all = defaults.data?.defaults ?? sample
  const troubled = all.filter((found) => found.problem).length
  return (
    <Section
      title="Defaults"
      description="The one model agents use for each kind of work, and who pays for it. Ren never switches to another."
    >
      <Loading id={shapeId} loading={defaults.isPending} label="Loading defaults">
        {defaults.isError ? (
          <EmptyState>{errorMessage(defaults.error)}</EmptyState>
        ) : (
          <div className="flex flex-col gap-3">
            {troubled > 0 ? (
              <Alert>
                <IconAlertTriangle />
                <AlertTitle>
                  {troubled === 1 ? "1 default can’t run now" : `${troubled} defaults can’t run now`}
                </AlertTitle>
                <AlertDescription>
                  Agents get a clear error for that work. Nothing moves to another model, connection or payer until you
                  change it.
                </AlertDescription>
              </Alert>
            ) : null}
            <Rows>
              {all.map((found) => (
                <DefaultRow key={found.operation} found={found}>
                  {defaults.data?.canManage ? (
                    <DefaultControls found={found} onConnect={props.onConnect} />
                  ) : (
                    <RouteChip found={found} disabled onOpen={() => {}} />
                  )}
                </DefaultRow>
              ))}
            </Rows>
          </div>
        )}
      </Loading>
    </Section>
  )
}

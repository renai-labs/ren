import { useState, type ReactNode } from "react"
import type { ProviderChoice, ProviderDefault, ProviderStatus } from "@ren/client"
import type { ModelTypes } from "@ren/schema/model-types"
import { useMutation, useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import {
  IconAlertTriangle,
  IconChevronDown,
  IconListCheck,
  IconMicrophone,
  IconMovie,
  IconPhoto,
  IconPhotoEdit,
  IconScissors,
  IconVolume,
  IconX,
} from "@tabler/icons-react"
import { Alert, AlertDescription, AlertTitle } from "@ren/ui/alert"
import { Button, buttonVariants } from "@ren/ui/button"
import { Loading } from "@ren/ui/loading"
import { toast } from "@ren/ui/sonner"
import { ModelPalette, payerLabel, priceLabel } from "../../components/model-picker.js"
import { Row, Rows, Section, useShapeId } from "../../components/page.js"
import { ProviderMark } from "../../components/provider-mark.js"
import { StatusBadge, type StatusTone } from "../../components/status-badge.js"
import { errorMessage } from "../../lib/errors.js"
import { RouterContext } from "../../lib/router-context.js"

const operations: ReadonlyArray<{
  readonly operation: ModelTypes.Type
  readonly title: string
  readonly icon: typeof IconPhoto
}> = [
  { operation: "image_generation", title: "Make images", icon: IconPhoto },
  { operation: "image_edit", title: "Edit images", icon: IconPhotoEdit },
  { operation: "video_generation", title: "Make videos", icon: IconMovie },
  { operation: "video_edit", title: "Edit videos", icon: IconScissors },
  { operation: "audio_speech", title: "Make speech", icon: IconVolume },
  { operation: "audio_transcription", title: "Transcribe audio", icon: IconMicrophone },
  { operation: "decisions", title: "Decisions", icon: IconListCheck },
]

const statuses: Readonly<Record<ProviderStatus, { readonly label: string; readonly tone: StatusTone }>> = {
  limited: { label: "At its limit", tone: "warn" },
  revoked: { label: "Sign-in needed", tone: "error" },
  unconfirmed: { label: "Not confirmed", tone: "neutral" },
  unsupported: { label: "Not supported", tone: "error" },
  gone: { label: "Not offered", tone: "error" },
  off: { label: "Not allowed", tone: "error" },
}

const connectionOf = (choice: ProviderChoice) => {
  const provider = choice.providerName ?? choice.providerID
  if (choice.payer === "ren") return "Ren credits"
  if (choice.method === "subscription") return `${provider} subscription`
  if (choice.method === "key") return `${provider} key`
  return provider
}

const providerOf = (providerId: string) => providerId.split(":")[0] ?? providerId

const payLine = (choice: ProviderChoice) =>
  [`${payerLabel(choice)} pays`, priceLabel(choice)].filter(Boolean).join(" · ")

const describe = (found: ProviderDefault) => {
  if (found.problem) return `${found.problem.reason} Ren won’t use another model or connection.`
  if (!found.choice) return "Not set. Agents pick any available model, and its connection pays."
  return found.byRen ? `Ren’s choice · ${payLine(found.choice)}` : payLine(found.choice)
}

function RouteChip(props: { found: ProviderDefault; disabled?: boolean; onOpen: () => void }) {
  const choice = props.found.choice
  const chosen = props.found.chosen
  if (!chosen)
    return (
      <Button variant="outline" size="sm" disabled={props.disabled} onClick={props.onOpen}>
        Choose model
        <IconChevronDown />
      </Button>
    )
  return (
    <Button
      variant="outline"
      size="sm"
      disabled={props.disabled}
      aria-haspopup="dialog"
      className="max-w-80 gap-1.5 font-normal"
      onClick={props.onOpen}
    >
      <ProviderMark provider={choice?.providerName ?? providerOf(chosen.providerId)} letter className="size-4" />
      <span className="flex min-w-0 items-center whitespace-nowrap">
        <span className="min-w-0 truncate text-muted-foreground">
          {choice ? connectionOf(choice) : chosen.providerId}
        </span>
        <span aria-hidden className="mx-1 text-muted-foreground/40">
          /
        </span>
        <span className="truncate">{choice?.name ?? chosen.modelId}</span>
      </span>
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
        params={{ id: providerOf(props.found.chosen?.providerId ?? "") }}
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

const titleOf = (operation: ModelTypes.Type) =>
  operations.find((each) => each.operation === operation)?.title ?? operation

function DefaultRow(props: { found: ProviderDefault; children: ReactNode }) {
  const found = props.found
  const row = operations.find((each) => each.operation === found.operation)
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

function DefaultControls(props: { found: ProviderDefault }) {
  const { api } = RouterContext.useRouterContext()
  const [open, setOpen] = useState(false)
  const set = useMutation(api.provider.defaults.set.mutationOptions())
  const clear = useMutation(api.provider.defaults.clear.mutationOptions())
  const choices = useQuery({
    ...api.provider.choices.queryOptions({ operation: props.found.operation }),
    enabled: open,
  })
  const found = props.found
  const title = titleOf(found.operation)
  const failed = (error: unknown) => toast.error(`${title} wasn’t saved`, { description: errorMessage(error) })
  return (
    <>
      {found.problem ? <FixAction status={found.problem.status} found={found} onChoose={() => setOpen(true)} /> : null}
      <span className="flex min-w-0 items-center gap-0.5">
        <RouteChip found={found} onOpen={() => setOpen(true)} />
        {found.chosen && !found.byRen ? (
          <Button
            variant="ghost"
            size="icon-sm"
            className="text-muted-foreground"
            aria-label={`Clear the model for ${title.toLowerCase()}`}
            disabled={clear.isPending}
            onClick={() => clear.mutate({ operation: found.operation }, { onError: failed })}
          >
            <IconX />
          </Button>
        ) : null}
      </span>
      <ModelPalette
        title={`Choose a model to ${title.toLowerCase()}`}
        models={choices.data?.models ?? []}
        loading={choices.isPending}
        value={found.chosen && { providerID: found.chosen.providerId, id: found.chosen.modelId }}
        open={open}
        onOpenChange={setOpen}
        onChange={(model) =>
          set.mutate(
            { operation: found.operation, providerId: model.providerID, modelId: model.id },
            { onError: failed },
          )
        }
      />
    </>
  )
}

export function DefaultsSection() {
  const { api } = RouterContext.useRouterContext()
  const defaults = useQuery({ ...api.provider.defaults.list.queryOptions(), retry: false })
  const shapeId = useShapeId("defaults")
  const all = (defaults.data?.defaults ?? []).filter((found) => found.chosen !== undefined || found.offered > 0)
  const troubled = all.filter((found) => found.problem).length
  if (defaults.isError || (defaults.data && all.length === 0)) return null
  return (
    <Section
      title="Defaults"
      description="What agents use for each kind of work. Each request runs on the connection you choose, and that connection pays. Ren never switches to another."
    >
      <Loading id={shapeId} loading={defaults.isPending} label="Loading defaults">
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
          {all.length > 0 ? (
            <Rows>
              {all.map((found) => (
                <DefaultRow key={found.operation} found={found}>
                  {defaults.data?.canManage ? (
                    <DefaultControls found={found} />
                  ) : (
                    <RouteChip found={found} disabled onOpen={() => {}} />
                  )}
                </DefaultRow>
              ))}
            </Rows>
          ) : null}
        </div>
      </Loading>
    </Section>
  )
}

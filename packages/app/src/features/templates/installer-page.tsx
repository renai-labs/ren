import { useMutation, useQuery } from "@tanstack/react-query"
import type { ChannelInstallInfo } from "@ren/client"
import { getRouteApi, useNavigate } from "@tanstack/react-router"
import {
  IconAlertCircle,
  IconApps,
  IconBrain,
  IconBuildingFactory2,
  IconCalendarEvent,
  IconChevronLeft,
  IconCube,
  IconLink,
  IconPlus,
  IconWebhook,
} from "@tabler/icons-react"
import { IconAgent } from "@ren/ui/heroicons"
import { Badge } from "@ren/ui/badge"
import { Button } from "@ren/ui/button"
import { Checkbox } from "@ren/ui/checkbox"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@ren/ui/dialog"
import { Field, FieldError, FieldLabel } from "@ren/ui/field"
import { Input } from "@ren/ui/input"
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@ren/ui/select"
import { Skeleton } from "@ren/ui/skeleton"
import { Spinner } from "@ren/ui/spinner"
import { toast } from "@ren/ui/sonner"
import { Session } from "@ren/schema/session"
import { SessionMessage } from "@ren/schema/session/message"
import { Space } from "@ren/schema/space"
import { Template } from "@ren/schema/template"
import { Schema } from "effect"
import { useState, type ReactNode } from "react"
import { Platform } from "../../platform/platform.js"
import { startChat } from "../../lib/chat.js"
import { Channels } from "../../lib/channels.js"
import { errorMessage } from "../../lib/errors.js"
import { RouterContext } from "../../lib/router-context.js"
import { useMe } from "../../lib/use-me.js"
import { useSpaces } from "../../lib/use-spaces.js"
import {
  ChannelBindingField,
  ConnectButton,
  ProviderRow,
  IncludedRow,
  SetupField,
  TemplateIcon,
  type Icon,
} from "./installer-fields.js"
import {
  addsOneAgent,
  boundOf,
  chosenAgentsOf,
  defaultAnswer,
  initialDraft,
  installsFor,
  invalidOf,
  isStraightInstall,
  linkingOf,
  missingAgentsOf,
  nameErrorOf,
  payloadOf,
  selectedChannels,
  selectedSettings,
  setupMessageOf,
  slugOf,
  type Draft,
  type Entry,
  type PreviewOutput,
} from "./installer.js"

const route = getRouteApi("/_authed/_shell/add-template/$slug")
const decode = Schema.decodeUnknownSync(Template.Entry)

const changeIcons: Readonly<Record<string, Icon>> = {
  space: IconCube,
  agent: IconAgent,
  factory: IconBuildingFactory2,
  schedule: IconCalendarEvent,
  webhook: IconWebhook,
  channel: IconLink,
  memory: IconBrain,
  app: IconApps,
}

const changeBadges = {
  create: { label: "New", variant: "secondary" },
  reuse: { label: "Existing", variant: "outline" },
  skip: { label: "Skipped", variant: "outline" },
} as const

type Update = (change: (state: Draft) => Draft) => void

type FormProps = {
  entry: Entry
  draft: Draft
  busy: boolean
  submitted: boolean
  update: Update
}

function InstallDialog(props: { busy?: boolean; onClose: () => void; children: ReactNode }) {
  return (
    <Dialog open onOpenChange={(open) => !open && !props.busy && props.onClose()} disablePointerDismissal={props.busy}>
      <DialogContent // ast-grep-ignore: require-overlay-title -- every child renders its DialogTitle through Header
        className="flex flex-col gap-0 p-0 motion-reduce:animate-none sm:max-w-md"
        showCloseButton={!props.busy}
      >
        {props.children}
      </DialogContent>
    </Dialog>
  )
}

function Header(props: { icon: ReactNode; title: string; description: ReactNode }) {
  return (
    <header className="flex items-start gap-4 px-6 pt-6 pr-10">
      {props.icon}
      <div className="flex min-w-0 flex-col gap-1">
        <DialogTitle className="text-lg/6 font-semibold tracking-heading">{props.title}</DialogTitle>
        <DialogDescription className="text-pretty">{props.description}</DialogDescription>
      </div>
    </header>
  )
}

function Footer(props: { children: ReactNode }) {
  return <footer className="flex items-center justify-between gap-2 border-t px-6 py-3.5">{props.children}</footer>
}

function LoadingTemplate() {
  return (
    <output className="flex flex-col gap-6 p-6" aria-label="Loading template">
      <DialogTitle className="sr-only">Loading template</DialogTitle>
      <div className="flex items-start gap-4">
        <Skeleton className="size-12 rounded-2xl" />
        <div className="flex flex-1 flex-col gap-2 pt-1">
          <Skeleton className="h-4 w-32" />
          <Skeleton className="h-3.5 w-56" />
        </div>
      </div>
      <Skeleton className="h-8 w-full" />
      <Skeleton className="h-20 w-full rounded-xl" />
    </output>
  )
}

function TemplateUnavailable(props: { onClose: () => void; onRetry: () => void }) {
  return (
    <>
      <Header
        icon={
          <span className="grid size-12 shrink-0 place-items-center rounded-2xl bg-destructive/10 text-destructive">
            <IconAlertCircle className="size-6" aria-hidden="true" />
          </span>
        }
        title="Template unavailable"
        description="Ren couldn’t load this template. Check your connection and try again."
      />
      <div className="h-6" />
      <Footer>
        <Button variant="ghost" onClick={props.onClose}>
          Cancel
        </Button>
        <Button onClick={props.onRetry}>Load template again</Button>
      </Footer>
    </>
  )
}

export function TemplateInstallerPage() {
  const slug = route.useParams().slug
  const { api } = RouterContext.useRouterContext()
  const navigate = useNavigate()
  const entry = useQuery(api["template-catalog"].get.queryOptions({ slug }))
  const close = () => void navigate({ to: "/", replace: true })
  if (entry.data !== undefined) return <Installer key={entry.data.slug} entry={decode(entry.data)} onClose={close} />
  return (
    <InstallDialog onClose={close}>
      {entry.isError ? (
        <TemplateUnavailable onClose={close} onRetry={() => void entry.refetch()} />
      ) : (
        <LoadingTemplate />
      )}
    </InstallDialog>
  )
}

function SpaceField(props: FormProps) {
  const spaces = useSpaces()
  const draft = props.draft
  const destination = draft.destination === "new" ? "new" : draft.spaceId || null
  const nameError = props.submitted && nameErrorOf(draft)
  const SpaceGlyph = draft.destination === "new" ? IconPlus : IconCube
  return (
    <div className="flex flex-col gap-3">
      <Field>
        <FieldLabel htmlFor="template-destination">Add to</FieldLabel>
        <Select
          items={[
            ...spaces.joined.map((space) => ({ value: space.id, label: space.name })),
            { value: "new", label: "New space" },
          ]}
          value={destination}
          disabled={props.busy}
          onValueChange={(value) => {
            if (typeof value !== "string") return
            props.update((current) =>
              value === "new"
                ? { ...current, destination: "new" }
                : { ...current, destination: "existing", spaceId: value },
            )
          }}
        >
          <SelectTrigger
            id="template-destination"
            className="w-full"
            aria-invalid={(props.submitted && !destination) || undefined}
          >
            <span className="flex min-w-0 items-center gap-2">
              <SpaceGlyph className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              <SelectValue placeholder="Choose a space" />
            </span>
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              {spaces.joined.map((space) => (
                <SelectItem key={space.id} value={space.id}>
                  <IconCube className="text-muted-foreground" aria-hidden="true" />
                  {space.name}
                </SelectItem>
              ))}
              <SelectItem value="new">
                <IconPlus className="text-muted-foreground" aria-hidden="true" />
                New space
              </SelectItem>
            </SelectGroup>
          </SelectContent>
        </Select>
        {props.submitted && !destination ? <FieldError>Choose a space.</FieldError> : null}
      </Field>
      {draft.destination === "new" ? (
        <Field>
          <FieldLabel htmlFor="template-space-name" className="sr-only">
            New space name
          </FieldLabel>
          <Input
            id="template-space-name"
            maxLength={256}
            value={draft.newName}
            disabled={props.busy}
            placeholder="Engineering"
            aria-invalid={nameError || undefined}
            onChange={(event) =>
              props.update((current) => ({
                ...current,
                newName: event.target.value,
                newSlug: slugOf(event.target.value),
              }))
            }
          />
          {nameError ? <FieldError>Enter a space name with letters or digits.</FieldError> : null}
        </Field>
      ) : null}
    </div>
  )
}

function SettingFields(
  props: FormProps & { settings: ReturnType<typeof selectedSettings>; provider?: "github" | "slack" },
) {
  return props.settings.map(([key, setting]) => (
    <SetupField
      key={key}
      {...(props.provider && { provider: props.provider })}
      settingKey={key}
      setting={setting}
      value={props.draft.answers[key] ?? defaultAnswer(props.entry, setting)}
      disabled={props.busy}
      onChange={(value) => props.update((current) => ({ ...current, answers: { ...current.answers, [key]: value } }))}
    />
  ))
}

function ChannelBindings(props: FormProps & { installs: ReadonlyArray<ChannelInstallInfo> }) {
  const settings = selectedSettings(props.entry, props.draft)
  return selectedChannels(props.entry, props.draft).map(([slug, channel]) => (
    <div key={slug} className="flex flex-col gap-4">
      <ChannelBindingField
        slug={slug}
        channel={channel}
        installs={props.installs}
        binding={props.draft.bindings[slug]}
        problem={
          props.submitted && !boundOf(props.draft, slug) && linkingOf(props.entry, props.draft)
            ? `Choose a ${Channels.byId[channel.kind].noun}.`
            : undefined
        }
        disabled={props.busy}
        onChange={(binding) =>
          props.update((current) => ({ ...current, bindings: { ...current.bindings, [slug]: binding } }))
        }
      />
      <SettingFields
        {...props}
        provider={channel.kind}
        settings={settings.filter(
          ([, setting]) => setting.target.kind === "channel.triggers" && setting.target.resource === slug,
        )}
      />
    </div>
  ))
}

function ChannelSection(props: FormProps) {
  const { api } = RouterContext.useRouterContext()
  const installs = useQuery(Channels.installsOptions(api))
  const offered = useQuery(api["channel-connect"]["channel-provider"].list.queryOptions())
  const first = selectedChannels(props.entry, props.draft).at(0)?.[1]
  if (!first || !installs.isSuccess || !offered.isSuccess) return null
  const install = installsFor(installs.data.items, first.kind).at(0)
  if (!install && !offered.data.items.some((provider) => provider.id === first.kind)) return null
  return (
    <section className="flex flex-col gap-4" aria-label={Channels.byId[first.kind].title}>
      <ProviderRow
        provider={first.kind}
        status={install ? `Connected as ${install.name}` : "Not connected"}
        action={install ? undefined : <ConnectButton provider={first.kind} />}
      />
      {install ? <ChannelBindings {...props} installs={installs.data.items} /> : null}
    </section>
  )
}

function AgentRow(props: FormProps & { name: string; renaming: boolean }) {
  const name = props.name
  const chosen = chosenAgentsOf(props.entry, props.draft).includes(name)
  const selectable = props.draft.destination === "existing" && Object.keys(props.entry.fragment.agents).length > 1
  const label = props.draft.names[name]?.trim() || name
  return (
    <IncludedRow
      icon={IconAgent}
      control={
        selectable ? (
          <Checkbox
            className="mt-2"
            aria-label={`Include ${label}`}
            disabled={props.busy}
            checked={props.draft.agents.has(name)}
            onCheckedChange={(checked) =>
              props.update((current) => {
                const agents = new Set(current.agents)
                if (checked) agents.add(name)
                else agents.delete(name)
                return { ...current, agents }
              })
            }
          />
        ) : undefined
      }
      title={
        props.renaming && chosen ? (
          <Input
            aria-label={`Name for ${name}`}
            className="-my-1 h-7"
            value={props.draft.names[name] ?? name}
            disabled={props.busy}
            onChange={(event) =>
              props.update((current) => ({ ...current, names: { ...current.names, [name]: event.target.value } }))
            }
          />
        ) : (
          <span className={chosen ? undefined : "text-muted-foreground"}>{label}</span>
        )
      }
      description={props.entry.fragment.agents[name]?.description}
    />
  )
}

function ExtrasRows(props: { entry: Entry; draft: Draft }) {
  const fresh = props.draft.destination === "new"
  const schedules = Object.keys(props.entry.fragment.schedules).length
  const apps = props.entry.fragment.uses.apps ?? []
  return (
    <>
      {props.entry.fragment.factory ? (
        <IncludedRow
          icon={IconBuildingFactory2}
          title="Factory"
          description={fresh ? "Hands work between the agents above." : "This space keeps its own factory."}
        />
      ) : null}
      {schedules && fresh ? (
        <IncludedRow
          icon={IconCalendarEvent}
          title={schedules === 1 ? "1 schedule" : `${schedules} schedules`}
          description="Starts paused. Turn it on when you’re ready."
        />
      ) : null}
      {apps.length ? <IncludedRow icon={IconApps} title="Apps" description={`Uses ${apps.join(", ")}.`} /> : null}
    </>
  )
}

function IncludesSection(props: FormProps & { renaming: boolean }) {
  const agentNames = Object.keys(props.entry.fragment.agents)
  if (!agentNames.length && !props.entry.fragment.factory) return null
  return (
    <section className="flex flex-col gap-3" aria-labelledby="template-includes">
      <h3 id="template-includes" className="text-sm font-medium">
        Includes
      </h3>
      <ul className="flex flex-col gap-3">
        {agentNames.map((name) => (
          <AgentRow key={name} {...props} name={name} />
        ))}
        <ExtrasRows entry={props.entry} draft={props.draft} />
      </ul>
      {props.submitted && missingAgentsOf(props.entry, props.draft) ? (
        <FieldError>Choose at least one agent.</FieldError>
      ) : null}
    </section>
  )
}

function ReviewList(props: { changes: PreviewOutput["changes"] }) {
  return (
    <ul className="flex flex-col gap-3" aria-label="Changes">
      {props.changes.map((change) => (
        <IncludedRow
          key={`${change.action}:${change.kind}:${change.name}`}
          icon={changeIcons[change.kind] ?? IconPlus}
          title={
            <span className="flex items-center justify-between gap-3">
              <span className={change.action === "skip" ? "text-muted-foreground" : undefined}>{change.name}</span>
              <Badge variant={changeBadges[change.action].variant} className="shrink-0 font-normal">
                {changeBadges[change.action].label}
              </Badge>
            </span>
          }
          description={change.description}
        />
      ))}
    </ul>
  )
}

function ProblemList(props: { problems: ReadonlyArray<string>; error: Error | null }) {
  const problems = props.error
    ? [...props.problems, errorMessage(props.error, "Ren couldn’t add this template. Try again.")]
    : props.problems
  if (!problems.length) return null
  return (
    <ul role="alert" className="flex flex-col gap-1.5 rounded-lg bg-destructive/10 px-3 py-2.5 text-destructive">
      {problems.map((problem) => (
        <li key={problem} className="flex items-start gap-2 text-xs/5">
          <IconAlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          {problem}
        </li>
      ))}
    </ul>
  )
}

function PrimaryAction(props: { label: string; busy: boolean }) {
  return (
    <Button type="submit" disabled={props.busy}>
      {props.busy ? <Spinner data-icon="inline-start" /> : null}
      {props.label}
    </Button>
  )
}

const primaryLabelOf = (state: { applying: boolean; checking: boolean; failed: boolean; ready: boolean }) => {
  if (state.applying) return "Adding…"
  if (state.checking) return "Checking…"
  if (state.failed) return "Check again"
  return state.ready ? "Add template" : "Continue"
}

type ApplyResult = { spaceId: string; created: ReadonlyArray<{ kind: string; id: string }> }

const firstAgentOf = (result: ApplyResult) => result.created.find((item) => item.kind === "agent")?.id
const hasFactory = (result: ApplyResult) => result.created.some((item) => item.kind === "factory")

const destinationOf = (result: ApplyResult) => {
  const agentId = firstAgentOf(result)
  if (hasFactory(result)) return { to: "/spaces/$spaceId/factory", params: { spaceId: result.spaceId } } as const
  if (agentId) return { to: "/spaces/$spaceId/agents/$agentId", params: { spaceId: result.spaceId, agentId } } as const
  return { to: "/spaces/$spaceId", params: { spaceId: result.spaceId } } as const
}

const spaceLabelOf = (draft: Draft, existing: string | undefined) =>
  (draft.destination === "new" ? draft.newName.trim() : existing) || "this space"

function Installer(props: { entry: Entry; onClose: () => void }) {
  const { api } = RouterContext.useRouterContext()
  const spaces = useSpaces()
  const preview = useMutation(api["template-install"].preview.mutationOptions())
  const apply = useMutation(api["template-install"].apply.mutationOptions())
  const chat = useMutation(api.session.create.mutationOptions())
  const platform = Platform.usePlatform()
  const me = useMe()
  const navigate = useNavigate()
  const entry = props.entry
  const [draft, setDraft] = useState(() => initialDraft(entry, spaces.joined.at(0)?.id))
  const [plan, setPlan] = useState<PreviewOutput>()
  const [submitted, setSubmitted] = useState(false)
  const [renaming, setRenaming] = useState(false)
  const busy = [preview, apply].some((mutation) => mutation.isPending)
  const spaceName = spaceLabelOf(draft, spaces.space(draft.spaceId)?.name)
  const straightInstall = isStraightInstall(entry, draft)
  const update: Update = (change) => {
    setDraft(change)
    setPlan(undefined)
    preview.reset()
    apply.reset()
  }
  const openChat = (result: ApplyResult, reviewed: PreviewOutput) => {
    const agentId = firstAgentOf(result)
    if (hasFactory(result) || !agentId) return void navigate({ ...destinationOf(result), replace: true })
    const sessionId = Session.ID.create()
    const message = { id: SessionMessage.ID.create(), text: setupMessageOf(entry, reviewed) }
    const created = chat.mutateAsync({ id: sessionId, spaceId: Space.ID.make(result.spaceId), agentId, message })
    startChat(platform, me.user.id, sessionId, { spaceId: result.spaceId, created, message })
    void navigate({ to: "/sessions/$sessionId", params: { sessionId }, replace: true })
    created.catch((error: unknown) => {
      toast.error("Couldn’t start the chat", { description: errorMessage(error) })
      void navigate({ ...destinationOf(result), replace: true })
    })
  }
  const install = (reviewed: PreviewOutput) =>
    apply.mutate(
      { ...payloadOf(entry, draft), digest: reviewed.digest },
      {
        onSuccess: (result) => {
          toast.success(`${entry.name} added`)
          openChat(result, reviewed)
        },
      },
    )
  const submit = () => {
    setSubmitted(true)
    if (invalidOf(entry, draft)) return
    apply.reset()
    if (plan && !plan.problems.length && !apply.error) return install(plan)
    setPlan(undefined)
    preview.mutate(payloadOf(entry, draft), {
      onSuccess: (result) => {
        setPlan(result)
        if (result.problems.some((problem) => problem.startsWith("Agent name "))) setRenaming(true)
        if (straightInstall && addsOneAgent(result)) install(result)
      },
    })
  }
  const review = plan?.problems.length === 0 ? plan : undefined
  const form = { entry, draft, busy, submitted, update }
  return (
    <InstallDialog busy={apply.isPending} onClose={props.onClose}>
      <form
        className="flex min-h-0 flex-1 flex-col"
        onSubmit={(event) => {
          event.preventDefault()
          if (!busy) submit()
        }}
      >
        {review ? (
          <Header
            icon={<TemplateIcon entry={entry} />}
            title="Review changes"
            description={`Ren adds these to ${spaceName}. Nothing changes until you confirm.`}
          />
        ) : (
          <Header icon={<TemplateIcon entry={entry} />} title={entry.name} description={entry.description} />
        )}
        <div className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto overscroll-contain p-6">
          {review ? (
            <ReviewList changes={review.changes} />
          ) : (
            <>
              <SpaceField {...form} />
              <ChannelSection {...form} />
              <SettingFields
                {...form}
                settings={selectedSettings(entry, draft).filter(
                  ([, setting]) => setting.target.kind !== "channel.triggers",
                )}
              />
              <IncludesSection {...form} renaming={renaming} />
            </>
          )}
          <ProblemList problems={plan?.problems ?? []} error={apply.error ?? preview.error} />
        </div>
        <Footer>
          {review ? (
            <Button
              variant="ghost"
              type="button"
              disabled={busy}
              onClick={() => {
                setPlan(undefined)
                apply.reset()
              }}
            >
              <IconChevronLeft data-icon="inline-start" />
              Back
            </Button>
          ) : (
            <Button variant="ghost" type="button" disabled={busy} onClick={props.onClose}>
              Cancel
            </Button>
          )}
          <PrimaryAction
            busy={busy}
            label={primaryLabelOf({
              applying: apply.isPending,
              checking: preview.isPending,
              failed: apply.isError,
              ready: review !== undefined || straightInstall,
            })}
          />
        </Footer>
      </form>
    </InstallDialog>
  )
}

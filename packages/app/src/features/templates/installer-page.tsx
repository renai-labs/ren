import type {
  TemplateInstallPreview,
  TemplateInstallPreviewInput,
  TemplateInstallProblem,
  TemplateInstallReceipt,
} from "@ren/client"
import { keepPreviousData, queryOptions, useMutation, useQuery } from "@tanstack/react-query"
import { SpaceApps } from "@ren/client/react"
import { getRouteApi, useNavigate } from "@tanstack/react-router"
import { IconAlertCircle, IconChevronDown, IconCube, IconPlus } from "@tabler/icons-react"
import { Button } from "@ren/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@ren/ui/dialog"
import { FieldError } from "@ren/ui/field"
import { Skeleton } from "@ren/ui/skeleton"
import { Spinner } from "@ren/ui/spinner"
import { toast } from "@ren/ui/sonner"
import { localTimeZone } from "@ren/ui/time"
import { Session } from "@ren/schema/session"
import { SessionMessage } from "@ren/schema/session/message"
import { Space } from "@ren/schema/space"
import { Template } from "@ren/schema/template"
import { cn } from "cn"
import { DateTime, Schema } from "effect"
import { useCallback, useId, useState, type ReactNode } from "react"
import { AppIcon } from "../../components/app-icon.js"
import { ConnectButton } from "../../components/channel-connect-button.js"
import { ChannelMark } from "../../components/channel-mark.js"
import { ProfileFlow } from "../../components/profile-dialog.js"
import { SpacePicker } from "../../components/space-picker.js"
import { Platform } from "../../platform/platform.js"
import { startChat } from "../../lib/chat.js"
import { Channels } from "../../lib/channels.js"
import { errorMessage, errorStatus } from "../../lib/errors.js"
import { RouterContext } from "../../lib/router-context.js"
import { describe } from "../../lib/schedules.js"
import { useMe } from "../../lib/use-me.js"
import { usePersonalSpace, useSpaces } from "../../lib/use-spaces.js"
import { ChannelBindingField, GridRow, Item, SwitchItem, TemplateGlyph } from "./installer-fields.js"
import { TemplateInstaller } from "./installer.js"

const route = getRouteApi("/_authed/_shell/add-template/$slug")
const decode = Schema.decodeUnknownSync(Template.Entry)

type Update = (change: (state: TemplateInstaller.Draft) => TemplateInstaller.Draft) => void

type FormProps = {
  entry: TemplateInstaller.Entry
  draft: TemplateInstaller.Draft
  plan: TemplateInstallPreview | undefined
  spaceName: string
  busy: boolean
  submitted: boolean
  update: Update
}

function InstallDialog(props: { busy?: boolean; small?: boolean; onClose: () => void; children: ReactNode }) {
  return (
    <Dialog open onOpenChange={(open) => !open && !props.busy && props.onClose()} disablePointerDismissal={props.busy}>
      <DialogContent // ast-grep-ignore: require-overlay-title -- every child renders its DialogTitle
        className={cn(
          "flex flex-col gap-0 p-0 motion-reduce:animate-none",
          props.small
            ? "sm:max-w-md"
            : "max-h-[calc(100dvh-2rem)] sm:h-[min(46rem,calc(100dvh-2rem))] sm:max-w-[62rem] sm:flex-row sm:overflow-hidden",
        )}
        showCloseButton={!props.busy}
      >
        {props.children}
      </DialogContent>
    </Dialog>
  )
}

function Aside(props: { children: ReactNode }) {
  return (
    <aside className="flex shrink-0 flex-col gap-4 border-b bg-popover p-7 sm:w-72 sm:border-r sm:border-b-0 sm:p-8">
      {props.children}
    </aside>
  )
}

function Footer(props: { children: ReactNode }) {
  return <footer className="flex items-center justify-end gap-2 px-6 pt-3.5 pb-5">{props.children}</footer>
}

function LoadingTemplate() {
  return (
    <output className="contents" aria-label="Loading template">
      <DialogTitle className="sr-only">Loading template</DialogTitle>
      <Aside>
        <Skeleton className="aspect-[4/3] w-full rounded-xl" />
        <Skeleton className="h-5 w-36" />
        <div className="flex flex-col gap-1.5">
          <Skeleton className="h-3 w-48" />
          <Skeleton className="h-3 w-40" />
        </div>
        <Skeleton className="mt-auto h-7 w-32 rounded-full" />
      </Aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="grid flex-1 grid-cols-1 content-start gap-y-10 p-9 sm:grid-cols-[9rem_1fr]">
          {["agents", "app", "memory", "schedule"].map((row) => (
            <div key={row} className="contents">
              <Skeleton className="h-3 w-16" />
              <div className="flex flex-col gap-1.5">
                <Skeleton className="h-3.5 w-36" />
                <Skeleton className="h-3 w-56" />
              </div>
            </div>
          ))}
        </div>
        <Footer>
          <Button variant="ghost" disabled>
            Cancel
          </Button>
          <Button disabled>Add template</Button>
        </Footer>
      </div>
    </output>
  )
}

function TemplateUnavailable(props: { missing: boolean; onClose: () => void; onRetry: () => void }) {
  return (
    <div className="flex flex-col gap-2 px-6 pt-7">
      <DialogTitle className="text-base/6 font-semibold">
        {props.missing ? "Ren can’t find this template" : "Ren couldn’t load this template"}
      </DialogTitle>
      <DialogDescription className="text-pretty">
        {props.missing
          ? "It’s no longer in the template catalog. Check the link, or choose another template."
          : "The template catalog didn’t answer. Check your connection and try again."}
      </DialogDescription>
      <Footer>
        <Button variant={props.missing ? "default" : "ghost"} onClick={props.onClose}>
          Close
        </Button>
        {props.missing ? null : <Button onClick={props.onRetry}>Try again</Button>}
      </Footer>
    </div>
  )
}

export function TemplateInstallerPage() {
  const slug = route.useParams().slug
  const api = RouterContext.useRouterContext().api
  const navigate = useNavigate()
  const entry = useQuery(api["template-catalog"].get.queryOptions({ slug }))
  const close = () => void navigate({ to: "/", replace: true })
  if (entry.data !== undefined) return <Installer key={entry.data.slug} entry={decode(entry.data)} onClose={close} />
  return (
    <InstallDialog small={entry.isError} onClose={close}>
      {entry.isError ? (
        <TemplateUnavailable
          missing={errorStatus(entry.error) === 404}
          onClose={close}
          onRetry={() => void entry.refetch()}
        />
      ) : (
        <LoadingTemplate />
      )}
    </InstallDialog>
  )
}

function Destination(props: FormProps & { spaceProblem: TemplateInstallProblem | undefined }) {
  const draft = props.draft
  const fresh = draft.destination === "new"
  const nameError = props.submitted ? TemplateInstaller.nameErrorOf(draft) : undefined
  const label = fresh ? draft.newName.trim() : props.spaceName
  const errorId = useId()
  return (
    <div className="mt-auto flex flex-col gap-2.5 pt-6">
      <span className="text-sm font-medium">Add to</span>
      <SpacePicker
        value={fresh ? "" : draft.spaceId}
        heading="Add to a space"
        newSpace={{
          checked: fresh,
          name: draft.newName.trim() || props.entry.name,
          onSelect: (name) =>
            props.update((current) => ({
              ...current,
              destination: "new",
              newName: name,
              newSlug: TemplateInstaller.slugOf(name),
            })),
        }}
        onChange={(spaceId) => props.update((current) => ({ ...current, destination: "existing", spaceId }))}
        trigger={
          <Button
            variant="ghost"
            type="button"
            disabled={props.busy}
            aria-invalid={nameError !== undefined || props.spaceProblem !== undefined || undefined}
            aria-describedby={nameError !== undefined || props.spaceProblem !== undefined ? errorId : undefined}
            className="-mx-2.5 h-12 justify-start gap-3 px-2.5 text-base font-medium text-foreground aria-invalid:text-destructive"
            aria-label={`Add to: ${fresh ? `new space ${label}` : label}`}
          />
        }
      >
        <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-muted" aria-hidden="true">
          {fresh ? <IconPlus className="size-4" /> : <IconCube className="size-4" />}
        </span>
        <span className="min-w-0 truncate">{label}</span>
        {fresh ? <span className="font-normal text-muted-foreground">New</span> : null}
        <IconChevronDown className="ml-auto text-muted-foreground" />
      </SpacePicker>
      {nameError ? <FieldError id={errorId}>{nameError}</FieldError> : null}
      {!nameError && props.spaceProblem ? (
        <FieldError id={errorId}>
          A space with this name already exists. Type another name in the list, then choose New space.
        </FieldError>
      ) : null}
    </div>
  )
}

function AgentsRow(props: FormProps) {
  const sources = Object.entries(props.entry.fragment.agents)
  const installed = new Map(
    props.plan?.changes
      .filter((change) => change.kind === "agent" && change.action === "create")
      .map((change) => [change.source, change.name]),
  )
  if (!sources.length) return null
  return (
    <GridRow label={sources.length === 1 ? "Agent" : "Agents"}>
      {sources.map(([source, agent]) => {
        const name = installed.get(source) ?? source
        return (
          <Item
            key={source}
            name={name}
            meta={
              name === source
                ? [agent.isSubagent ? "Subagent." : undefined, agent.description].filter(Boolean).join(" ")
                : `An agent named ${source} already exists, so Ren adds this one as ${name}.`
            }
          />
        )
      })}
    </GridRow>
  )
}

function FactoryRow(props: { entry: TemplateInstaller.Entry }) {
  const factory = props.entry.fragment.factory
  if (!factory) return null
  const routes = factory.agents.flatMap((node) => (node.to ?? []).map((edge) => `${node.agent} → ${edge.agent}`))
  return (
    <GridRow label="Factory">
      <Item
        name={routes.length ? routes.join(", ") : factory.agents.map((node) => node.agent).join(", ")}
        meta={`Hands work between the agents, up to ${factory.maxHandoffs} handoffs a task.`}
      />
    </GridRow>
  )
}

function UsesRow(
  props: FormProps & {
    apps: ReturnType<typeof SpaceApps.useApps>
    onManage: (appId: string, opener: HTMLElement) => void
  },
) {
  const slugs = TemplateInstaller.requiredAppsOf(props.entry, props.draft)
  const apps = props.apps
  const own = Object.values(props.entry.fragment.apps)
  if (!slugs.length && !own.length) return null
  const changeOf = (slug: string) => props.plan?.changes.find((change) => change.kind === "app" && change.name === slug)
  const statusOf = (slug: string) =>
    props.plan?.problems.some((problem) => problem.code === "app-unlisted" && problem.subject === slug)
      ? "No longer in Ren’s app registry"
      : undefined
  return (
    <GridRow label={slugs.length + own.length === 1 ? "App" : "Apps"}>
      {own.map((app) => (
        <Item
          key={app.name}
          name={
            <>
              <AppIcon name={app.name} description={app.description} icon={app.icon} />
              {app.name}
            </>
          }
        />
      ))}
      {slugs.map((slug) => {
        const app = apps.of(slug)
        const action = changeOf(slug)?.action
        return (
          <Item
            key={slug}
            name={
              <>
                <AppIcon name={app?.name ?? slug} description={app?.description} icon={app?.icon} />
                {app?.name ?? slug}
              </>
            }
            action={
              app && (action === "skip" || action === "reuse") ? (
                <Button
                  type="button"
                  className="h-9 px-4"
                  variant={action === "skip" ? "default" : "outline"}
                  disabled={props.busy}
                  aria-label={`${action === "skip" ? "Connect" : "Manage"} ${app.name}`}
                  onClick={(event) => props.onManage(app.id, event.currentTarget)}
                >
                  {action === "skip" ? "Connect" : "Manage"}
                </Button>
              ) : null
            }
            meta={statusOf(slug)}
          />
        )
      })}
    </GridRow>
  )
}

function NewSpaceRows(props: { entry: TemplateInstaller.Entry }) {
  const fragment = props.entry.fragment
  const files = Object.keys(fragment.memory)
  const settings = [
    fragment.settings.instructions ? "Instructions" : undefined,
    fragment.settings.model ? "A model" : undefined,
    fragment.settings.permissions.length
      ? `${fragment.settings.permissions.length} ${fragment.settings.permissions.length === 1 ? "permission" : "permissions"}`
      : undefined,
    fragment.settings.references.length
      ? `${fragment.settings.references.length} ${fragment.settings.references.length === 1 ? "reference" : "references"}`
      : undefined,
  ].filter((part) => part !== undefined)
  return (
    <>
      {files.length ? (
        <GridRow label="Memory">
          <Item name={files.join(", ")} meta="Memory for the new space" />
        </GridRow>
      ) : null}
      {settings.length ? (
        <GridRow label="Settings">
          <Item name={settings.join(", ")} meta="Copied into the new space" />
        </GridRow>
      ) : null}
    </>
  )
}

function ChannelRow(props: FormProps & { kind: Channels.Provider; onConnected: () => void }) {
  const api = RouterContext.useRouterContext().api
  const installs = useQuery(Channels.installsOptions(api))
  const offered = useQuery(api["channel-connect"]["channel-provider"].list.queryOptions())
  const channels = TemplateInstaller.channelsOf(props.entry).filter(([, channel]) => channel.kind === props.kind)
  const first = channels.at(0)?.[1]
  if (first && (installs.isError || offered.isError))
    return (
      <GridRow label="Channel">
        <Item
          name={
            <>
              <ChannelMark provider={first.kind} className="size-8" />
              {Channels.byId[first.kind].title}
            </>
          }
          meta={`Couldn’t check ${Channels.byId[first.kind].title}.`}
          action={
            <Button
              variant="outline"
              type="button"
              className="h-9 px-4"
              onClick={() => {
                void installs.refetch()
                void offered.refetch()
              }}
            >
              Try again
            </Button>
          }
        />
      </GridRow>
    )
  if (!first || !installs.isSuccess || !offered.isSuccess) return null
  const install = TemplateInstaller.installsFor(installs.data.items, first.kind).at(0)
  if (!install && !offered.data.items.some((provider) => provider.id === first.kind)) return null
  const info = Channels.byId[first.kind]
  return (
    <GridRow label="Channel">
      {install ? (
        <Item
          name={
            <>
              <ChannelMark provider={first.kind} className="size-8" />
              {info.title}
            </>
          }
          meta={`Connected as ${install.name}`}
          action={channels.map(([slug, channel]) => (
            <ChannelBindingField
              key={slug}
              channel={channel}
              installs={installs.data.items}
              binding={props.draft.bindings[slug]}
              problem={
                props.submitted &&
                !TemplateInstaller.boundOf(props.draft, slug) &&
                TemplateInstaller.linkingOf(props.entry, props.draft)
                  ? `Choose a ${info.noun}.`
                  : undefined
              }
              disabled={props.busy}
              onChange={(binding) =>
                props.update((current) => ({ ...current, bindings: { ...current.bindings, [slug]: binding } }))
              }
            />
          ))}
        />
      ) : (
        <Item
          name={
            <>
              <ChannelMark provider={first.kind} className="size-8" />
              {info.title}
            </>
          }
          action={
            <ConnectButton provider={first.kind} size="default" className="h-9 px-4" onConnected={props.onConnected} />
          }
        />
      )}
    </GridRow>
  )
}

function AutomationRows(props: FormProps & { appName: (slug: string) => string }) {
  const fragment = props.entry.fragment
  const schedules = Object.entries(fragment.schedules)
  const webhooks = Object.entries(fragment.webhooks)
  const zone = localTimeZone()
  const startable = (slug: string) =>
    props.plan?.changes.find((change) => change.kind === "webhook" && change.name === slug)?.startable
  const toggle = (key: "schedules" | "webhooks", slug: string, on: boolean) =>
    props.update((current) => {
      const next = new Set(current[key])
      if (on) next.add(slug)
      else next.delete(slug)
      return { ...current, [key]: next }
    })
  if (!schedules.length && !webhooks.length) return null
  return (
    <>
      {schedules.length ? (
        <GridRow label={schedules.length === 1 ? "Schedule" : "Schedules"}>
          {schedules.map(([slug, schedule]) => (
            <SwitchItem
              key={slug}
              name={schedule.name ?? slug}
              meta={[
                describe({ cron: schedule.cron, timeZone: schedule.timeZone }, zone),
                schedule.agent,
                schedule.until ? `until ${DateTime.formatIsoDate(schedule.until)}` : undefined,
              ]
                .filter(Boolean)
                .join(" · ")}
              checked={props.draft.schedules.has(slug)}
              disabled={props.busy}
              onChange={(on) => toggle("schedules", slug, on)}
            />
          ))}
        </GridRow>
      ) : null}
      {webhooks.length ? (
        <GridRow label={webhooks.length === 1 ? "Webhook" : "Webhooks"}>
          {webhooks.map(([slug, hook]) => {
            const ready = startable(slug) ?? (!("app" in hook) && hook.signature.kind === "none")
            return (
              <SwitchItem
                key={slug}
                name={"app" in hook ? slug : (hook.name ?? slug)}
                meta={[
                  "app" in hook ? `${props.appName(hook.app)} preset` : "Custom",
                  hook.agent,
                  "You get its URL after the install",
                ]
                  .filter(Boolean)
                  .join(" · ")}
                note={ready ? undefined : "Needs its signing secret first. Turn it on after the install."}
                checked={ready && props.draft.webhooks.has(slug)}
                disabled={props.busy || !ready}
                onChange={(on) => toggle("webhooks", slug, on)}
              />
            )
          })}
        </GridRow>
      ) : null}
      <dd className="-mt-7 text-sm text-pretty text-muted-foreground sm:col-start-2">
        Off means paused, or debug mode for a webhook. Turn on what should start right after the install.
      </dd>
    </>
  )
}

function ProblemList(props: { problems: ReadonlyArray<string> }) {
  if (!props.problems.length) return null
  return (
    <ul role="alert" className="flex flex-col gap-1.5 px-9 pt-3">
      {props.problems.map((problem) => (
        <li key={problem} className="flex items-start gap-2 text-sm/5 text-destructive">
          <IconAlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          {problem}
        </li>
      ))}
    </ul>
  )
}

const firstAgentOf = (result: TemplateInstallReceipt) => result.created.find((item) => item.kind === "agent")
const hasFactory = (result: TemplateInstallReceipt) => result.created.some((item) => item.kind === "factory")

const destinationOf = (result: TemplateInstallReceipt) => {
  const agentId = firstAgentOf(result)?.id
  if (hasFactory(result)) return { to: "/spaces/$spaceId/factory", params: { spaceId: result.spaceId } } as const
  if (agentId) return { to: "/spaces/$spaceId/agents/$agentId", params: { spaceId: result.spaceId, agentId } } as const
  return { to: "/spaces/$spaceId", params: { spaceId: result.spaceId } } as const
}

function Installer(props: { entry: TemplateInstaller.Entry; onClose: () => void }) {
  const context = RouterContext.useRouterContext()
  const spaces = useSpaces()
  const apply = useMutation(context.api["template-install"].apply.mutationOptions())
  const chat = useMutation(context.api.session.create.mutationOptions())
  const platform = Platform.usePlatform()
  const me = useMe()
  const navigate = useNavigate()
  const entry = props.entry
  const personal = usePersonalSpace()
  const [chosen, setDraft] = useState<TemplateInstaller.Draft>(() => ({
    destination: "existing",
    spaceId: "",
    newName: entry.name,
    newSlug: TemplateInstaller.slugOf(entry.name),
    bindings: {},
    schedules: new Set(),
    webhooks: new Set(),
  }))
  const draft: TemplateInstaller.Draft =
    chosen.destination === "existing" && !chosen.spaceId && !personal.pending
      ? personal.space
        ? { ...chosen, spaceId: personal.space.id }
        : { ...chosen, destination: "new" }
      : chosen
  const [submitted, setSubmitted] = useState(false)
  const [panel, setPanel] = useState<{ appId: string; opener: HTMLElement; open: boolean }>()
  const focusPanel = useCallback((node: HTMLDivElement | null) => node?.focus(), [])
  const [checking, setChecking] = useState(false)
  const apps = SpaceApps.useApps(context.api, TemplateInstaller.requiredAppsOf(entry, draft))
  const channels = TemplateInstaller.channelsOf(entry)
  const fresh = draft.destination === "new"
  const bindings = Object.fromEntries(
    channels.flatMap(([slug]) => {
      const binding = draft.bindings[slug]
      const first = binding?.places.at(0)
      return binding && first !== undefined
        ? ([[slug, { installId: binding.installId, places: [first, ...binding.places.slice(1)] }]] as const)
        : []
    }),
  )
  const schedules = fresh ? Object.keys(entry.fragment.schedules).filter((slug) => draft.schedules.has(slug)) : []
  const webhooks = fresh ? Object.keys(entry.fragment.webhooks).filter((slug) => draft.webhooks.has(slug)) : []
  const payload: TemplateInstallPreviewInput = {
    slug: entry.slug,
    destination: fresh
      ? { kind: "new", name: draft.newName.trim(), slug: draft.newSlug.trim() }
      : { kind: "existing", spaceId: draft.spaceId },
    ...(Object.keys(bindings).length > 0 && { bindings }),
    ...(channels.length > 0 && Object.keys(bindings).length === 0 && { chatOnly: true }),
    ...((schedules.length > 0 || webhooks.length > 0) && {
      start: {
        ...(schedules.length > 0 && { schedules }),
        ...(webhooks.length > 0 && { webhooks }),
      },
    }),
  }
  const linking = TemplateInstaller.linkingOf(entry, draft)
  const invalid =
    (draft.destination === "existing" && !draft.spaceId) ||
    TemplateInstaller.nameErrorOf(draft) !== undefined ||
    (linking && channels.some(([slug]) => !TemplateInstaller.boundOf(draft, slug)))
  const previewOptions = queryOptions({
    queryKey: ["template-install", "preview", payload] as const,
    queryFn: () => context.client["template-install"].preview(payload),
    retry: false,
  })
  const preview = useQuery({ ...previewOptions, enabled: !invalid, placeholderData: keepPreviousData })
  const plan = invalid ? undefined : preview.data
  const adding = apply.isPending || apply.isSuccess
  const busy = checking || adding
  const spaceName = fresh ? draft.newName.trim() || "the new space" : spaces.spaceName(draft.spaceId)
  const spaceProblem = fresh ? plan?.problems.find((problem) => problem.code === "space-slug-taken") : undefined
  const update: Update = (change) => {
    setDraft(change)
    apply.reset()
  }
  const channel = channels.at(0)?.[1]
  const openChat = (result: TemplateInstallReceipt, approved: TemplateInstallPreview) => {
    const tasks = result.created.filter((item) => item.kind === "task")
    const link =
      channel && !linking ? `${Channels.byId[channel.kind].title} ${Channels.byId[channel.kind].noun}` : undefined
    const places = approved.changes.filter((change) => change.kind === "channel" && change.action !== "skip")
    const agentId = tasks.length ? undefined : firstAgentOf(result)?.id
    if (!tasks.length && !link && (hasFactory(result) || !agentId))
      return void navigate({ ...destinationOf(result), replace: true })
    const sessionId = Session.ID.create()
    const message = {
      id: SessionMessage.ID.create(),
      text:
        tasks.length || link
          ? [
              ...(link ? [`First, help me link a ${link} for the ${entry.name} template.`] : []),
              ...(link && tasks.length ? [""] : []),
              ...(tasks.length
                ? [
                    `Onboard me to the ${entry.name} template with these tasks:`,
                    "",
                    ...tasks.map(
                      (task) => `- [${task.name.replaceAll(/[[\]\\]/gu, "\\$&")}](${platform.appUrl}/tasks/${task.id})`,
                    ),
                  ]
                : []),
            ].join("\n")
          : places.length
            ? `Set up ${entry.name} for ${places.map((change) => change.name).join(", ")}.`
            : `Set up ${entry.name}.`,
    }
    const created = chat.mutateAsync({
      id: sessionId,
      spaceId: Space.ID.make(result.spaceId),
      ...(agentId && { agentId }),
      message,
    })
    startChat(platform, me.user.id, sessionId, { spaceId: result.spaceId, created, message })
    void navigate({ to: "/sessions/$sessionId", params: { sessionId }, replace: true })
    created.catch((error: unknown) => {
      toast.error("Couldn’t start the chat", { description: errorMessage(error) })
      void navigate({ ...destinationOf(result), replace: true })
    })
  }
  const submit = () => {
    setSubmitted(true)
    if (invalid || busy) return
    apply.reset()
    setChecking(true)
    context.queryClient.query({ ...previewOptions, staleTime: 0 }).then(
      (approved) => {
        setChecking(false)
        if (approved.problems.length) return
        apply.mutate(
          { ...payload, digest: approved.digest },
          {
            onSuccess: (result) => {
              toast.success(`${entry.name} added`)
              openChat(result, approved)
            },
          },
        )
      },
      () => setChecking(false),
    )
  }
  const form = { entry, draft, plan, spaceName, busy, submitted, update }
  const space = fresh ? undefined : spaces.space(draft.spaceId)
  const target = space
    ? { spaceId: space.id, name: space.name, members: space.memberCount, private: space.kind === "private" }
    : { spaceId: "", name: spaceName, members: 1, newSpace: true }
  const recheck = () => {
    if (!invalid) void preview.refetch()
  }
  const closePanel = () => {
    setPanel((current) => current && { ...current, open: false })
    recheck()
  }
  const changed = apply.isError && errorStatus(apply.error) === 409
  const appName = (slug: string) => apps.of(slug)?.name ?? slug
  const problems = [
    ...(plan?.problems ?? [])
      .filter(
        (problem) => problem !== spaceProblem && problem.code !== "app-account" && problem.code !== "channel-connect",
      )
      .map((problem) =>
        problem.code === "app-unlisted" && problem.subject !== undefined
          ? `${appName(problem.subject)} is no longer in Ren’s app registry.`
          : problem.message,
      ),
    ...(preview.isError && !invalid
      ? [errorMessage(preview.error, "Ren couldn’t check this template. Try again.")]
      : []),
    ...(apply.error ? [errorMessage(apply.error, "Ren couldn’t add this template. Try again.")] : []),
  ]
  const blocked = !busy && !apply.isError && ((plan?.problems.length ?? 0) > 0 || (preview.isError && !invalid))
  const label = (() => {
    if (adding) return "Adding…"
    if (checking) return "Checking…"
    if (changed) return "Review again"
    if (apply.isError) return "Try again"
    return "Add template"
  })()
  return (
    <InstallDialog busy={busy} onClose={props.onClose}>
      <Aside>
        {entry.listing.image ? (
          <img src={entry.listing.image} alt="" className="aspect-[4/3] w-full rounded-xl object-cover" />
        ) : (
          <TemplateGlyph entry={entry} />
        )}
        <div className="flex flex-col gap-1.5">
          <DialogTitle className="text-xl/7 font-semibold tracking-heading">{entry.name}</DialogTitle>
          <DialogDescription className="text-pretty">{entry.description}</DialogDescription>
        </div>
        <Destination {...form} spaceProblem={spaceProblem} />
      </Aside>
      <div className="relative flex min-h-0 min-w-0 flex-1 overflow-hidden bg-background">
        <form
          className={cn(
            "flex min-h-0 w-full min-w-0 flex-col transition-transform duration-300 ease-out motion-reduce:transition-none",
            panel?.open && "-translate-x-full",
          )}
          inert={panel?.open}
          aria-label={`Add ${entry.name}`}
          onSubmit={(event) => {
            event.preventDefault()
            if (event.target !== event.currentTarget) return
            if (changed) {
              apply.reset()
              recheck()
              return
            }
            submit()
          }}
        >
          <div className="min-h-0 flex-1 px-9 pt-9 pb-4 sm:scroll-fade-y sm:overflow-y-auto sm:overscroll-contain sm:[--scroll-fade-b-size:--spacing(16)] sm:[--scroll-fade-t-size:--spacing(8)]">
            <dl className="grid grid-cols-1 gap-y-3 sm:grid-cols-[9rem_minmax(0,1fr)] sm:gap-y-10">
              <AgentsRow {...form} />
              {fresh ? <FactoryRow entry={entry} /> : null}
              <UsesRow {...form} apps={apps} onManage={(appId, opener) => setPanel({ appId, opener, open: true })} />
              {fresh ? <NewSpaceRows entry={entry} /> : null}
              {[...new Set(channels.map(([, each]) => each.kind))].map((kind) => (
                <ChannelRow key={kind} {...form} kind={kind} onConnected={recheck} />
              ))}
              {fresh ? <AutomationRows {...form} appName={appName} /> : null}
            </dl>
          </div>
          <ProblemList problems={problems} />
          <Footer>
            <Button variant="ghost" type="button" className="h-9 px-4" disabled={busy} onClick={props.onClose}>
              Cancel
            </Button>
            <Button type="submit" className="h-9 px-4" disabled={busy || blocked}>
              {busy ? <Spinner data-icon="inline-start" /> : null}
              {label}
            </Button>
          </Footer>
        </form>
        {panel ? (
          <div
            className={cn(
              "absolute inset-0 flex animate-in flex-col bg-background transition-transform duration-300 ease-out slide-in-from-right motion-reduce:animate-none motion-reduce:transition-none",
              !panel.open && "translate-x-full",
            )}
            inert={!panel.open}
            onTransitionEnd={(event) => {
              if (event.target !== event.currentTarget || panel.open) return
              panel.opener.focus()
              setPanel(undefined)
            }}
          >
            <div
              ref={focusPanel}
              tabIndex={-1}
              className="mx-auto flex min-h-0 w-full max-w-md flex-1 flex-col outline-none"
            >
              <ProfileFlow appId={panel.appId} from={target} onClose={closePanel} onBack={closePanel} />
            </div>
          </div>
        ) : null}
      </div>
    </InstallDialog>
  )
}

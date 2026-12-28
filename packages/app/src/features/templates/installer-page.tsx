import type { TemplateInstallPreview, TemplateInstallProblem, TemplateInstallReceipt } from "@ren/client"
import { keepPreviousData, queryOptions, useMutation, useQuery } from "@tanstack/react-query"
import { SpaceApps } from "@ren/client/react"
import { getRouteApi, useNavigate } from "@tanstack/react-router"
import { IconAlertCircle, IconChevronDown, IconCube, IconPlus } from "@tabler/icons-react"
import { Button } from "@ren/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@ren/ui/dialog"
import { FieldError } from "@ren/ui/field"
import { Spinner } from "@ren/ui/spinner"
import { Switch } from "@ren/ui/switch"
import { toast } from "@ren/ui/sonner"
import { localTimeZone } from "@ren/ui/time"
import { Session } from "@ren/schema/session"
import { SessionMessage } from "@ren/schema/session/message"
import { Space } from "@ren/schema/space"
import { Template } from "@ren/schema/template"
import { cn } from "cn"
import { DateTime, Schema } from "effect"
import { useId, useState, type ReactNode } from "react"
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
import { ChannelBindingField, GridRow, Item, TemplateGlyph } from "./installer-fields.js"
import { TemplateInstaller } from "./installer.js"

const route = getRouteApi("/_authed/_shell/add-template/$slug")
const decode = Schema.decodeUnknownSync(Template.Entry)

type Update = (change: (state: TemplateInstaller.Draft) => TemplateInstaller.Draft) => void

type FormProps = {
  entry: Template.Entry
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
            : "max-h-[calc(100dvh-(--spacing(8)))] sm:h-[min(--spacing(184),calc(100dvh-(--spacing(8))))] sm:max-w-248 sm:flex-row sm:overflow-hidden",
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
    <InstallDialog small onClose={close}>
      {entry.isError ? (
        <TemplateUnavailable
          missing={errorStatus(entry.error) === 404}
          onClose={close}
          onRetry={() => void entry.refetch()}
        />
      ) : (
        <div className="grid place-items-center py-16">
          <DialogTitle className="sr-only">Loading template</DialogTitle>
          <Spinner aria-label="Loading template" className="size-5 text-muted-foreground" />
        </div>
      )}
    </InstallDialog>
  )
}

const destinationProblemOf = (props: FormProps & { spaceProblem: TemplateInstallProblem | undefined }) =>
  (props.submitted ? TemplateInstaller.nameErrorOf(props.draft) : undefined) ??
  (props.spaceProblem && "A space with this name already exists. Type another name in the list, then choose New space.")

function DestinationLabel(props: { destination: TemplateInstaller.Draft["destination"]; label: string }) {
  const fresh = props.destination === "new"
  return (
    <>
      <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-muted" aria-hidden="true">
        {fresh ? <IconPlus className="size-4" /> : <IconCube className="size-4" />}
      </span>
      <span className="min-w-0 truncate">{props.label}</span>
      {fresh ? <span className="font-normal text-muted-foreground">New</span> : null}
      <IconChevronDown className="ml-auto text-muted-foreground" />
    </>
  )
}

function Destination(props: FormProps & { spaceProblem: TemplateInstallProblem | undefined }) {
  const draft = props.draft
  const fresh = draft.destination === "new"
  const problem = destinationProblemOf(props)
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
            aria-invalid={problem ? true : undefined}
            aria-describedby={problem ? errorId : undefined}
            className="-mx-2.5 h-12 justify-start gap-3 px-2.5 text-base font-medium text-foreground aria-invalid:text-destructive"
            aria-label={`Add to: ${fresh ? `new space ${label}` : label}`}
          />
        }
      >
        <DestinationLabel destination={draft.destination} label={label} />
      </SpacePicker>
      {problem ? <FieldError id={errorId}>{problem}</FieldError> : null}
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

function FactoryRow(props: { entry: Template.Entry }) {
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

function UsedAppItem(props: {
  slug: string
  app: ReturnType<ReturnType<typeof SpaceApps.useApps>["of"]>
  action: TemplateInstallPreview["changes"][number]["action"] | undefined
  meta: string | undefined
  busy: boolean
  onManage: (appId: string, opener: HTMLElement) => void
}) {
  const app = props.app
  const name = app?.name ?? props.slug
  const connect = props.action === "skip"
  return (
    <Item
      name={
        <>
          <AppIcon name={name} description={app?.description} icon={app?.icon} />
          {name}
        </>
      }
      action={
        app && (connect || props.action === "reuse") ? (
          <Button
            type="button"
            className="h-9 px-4"
            variant={connect ? "default" : "outline"}
            disabled={props.busy}
            aria-label={`${connect ? "Connect" : "Manage"} ${app.name}`}
            onClick={(event) => props.onManage(app.id, event.currentTarget)}
          >
            {connect ? "Connect" : "Manage"}
          </Button>
        ) : null
      }
      meta={props.meta}
    />
  )
}

function UsesRow(
  props: FormProps & {
    apps: ReturnType<typeof SpaceApps.useApps>
    onManage: (appId: string, opener: HTMLElement) => void
  },
) {
  const slugs = TemplateInstaller.requiredAppsOf(props.entry, props.draft)
  const own = Object.values(props.entry.fragment.apps)
  if (!slugs.length && !own.length) return null
  const actions = new Map(
    (props.plan?.changes ?? []).filter((change) => change.kind === "app").map((change) => [change.name, change.action]),
  )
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
      {slugs.map((slug) => (
        <UsedAppItem
          key={slug}
          slug={slug}
          app={props.apps.of(slug)}
          action={actions.get(slug)}
          meta={statusOf(slug)}
          busy={props.busy}
          onManage={props.onManage}
        />
      ))}
    </GridRow>
  )
}

function MemoryRow(props: { entry: Template.Entry; fresh: boolean }) {
  const files = Object.keys(props.entry.fragment.memory).filter((path) => props.fresh || path.includes("/"))
  const names = [...new Set(files.map((path) => (path.includes("/") ? `${path.split("/").at(0)}/` : path)))]
  if (!names.length) return null
  return (
    <GridRow label="Memory">
      <Item
        name={names.join(", ")}
        meta={props.fresh ? "Memory for the new space" : "The agent adds it during setup"}
      />
    </GridRow>
  )
}

function OfferedRow(props: { entry: Template.Entry }) {
  const schedules = Object.entries(props.entry.fragment.schedules).map(([slug, schedule]) => schedule.name ?? slug)
  const webhooks = Object.entries(props.entry.fragment.webhooks).map(([slug, hook]) =>
    "app" in hook ? slug : (hook.name ?? slug),
  )
  const names = [...schedules, ...webhooks]
  if (!names.length) return null
  return (
    <GridRow label={names.length === 1 ? "Automation" : "Automations"}>
      <Item name={names.join(", ")} meta="The agent offers to add them during setup" />
    </GridRow>
  )
}

function SettingsRow(props: { entry: Template.Entry }) {
  const fragment = props.entry.fragment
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
  if (!settings.length) return null
  return (
    <GridRow label="Settings">
      <Item name={settings.join(", ")} meta="Copied into the new space" />
    </GridRow>
  )
}

function ChannelRow(props: FormProps & { kind: Channels.Provider; onConnected: () => void }) {
  const api = RouterContext.useRouterContext().api
  const installs = useQuery(Channels.installsOptions(api))
  const offered = useQuery(api["channel-connect"]["channel-provider"].list.queryOptions())
  const failed = installs.isError || offered.isError
  const items = installs.data?.items ?? []
  const install = TemplateInstaller.installsFor(items, props.kind).at(0)
  if (
    !failed &&
    (!installs.data ||
      !offered.data ||
      (!install && !offered.data.items.some((provider) => provider.id === props.kind)))
  )
    return null
  const info = Channels.byId[props.kind]
  const action = (() => {
    if (failed)
      return (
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
      )
    if (!install)
      return <ConnectButton provider={props.kind} size="default" className="h-9 px-4" onConnected={props.onConnected} />
    return TemplateInstaller.channelsOf(props.entry)
      .filter(([, channel]) => channel.kind === props.kind)
      .map(([slug, channel]) => (
        <ChannelBindingField
          key={slug}
          channel={channel}
          installs={items}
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
      ))
  })()
  return (
    <GridRow label="Channel">
      <Item
        name={
          <>
            <ChannelMark provider={props.kind} className="size-8" />
            {info.title}
          </>
        }
        meta={failed ? `Couldn’t check ${info.title}.` : install && `Connected as ${install.name}`}
        action={action}
      />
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
  const toggle = (key: "schedules" | "webhooks", slug: string, change: { readonly on: boolean }) =>
    props.update((current) => {
      const next = new Set(current[key])
      if (change.on) next.add(slug)
      else next.delete(slug)
      return { ...current, [key]: next }
    })
  if (!schedules.length && !webhooks.length) return null
  return (
    <>
      {schedules.length ? (
        <GridRow label={schedules.length === 1 ? "Schedule" : "Schedules"}>
          {schedules.map(([slug, schedule]) => {
            const name = schedule.name ?? slug
            return (
              <Item
                key={slug}
                name={name}
                meta={[
                  describe({ cron: schedule.cron, timeZone: schedule.timeZone }, zone),
                  schedule.agent,
                  schedule.until ? `until ${DateTime.formatIsoDate(schedule.until)}` : undefined,
                ]
                  .filter(Boolean)
                  .join(" · ")}
                action={
                  <Switch
                    checked={props.draft.schedules.has(slug)}
                    disabled={props.busy}
                    onCheckedChange={(on) => toggle("schedules", slug, { on })}
                    aria-label={`Turn on ${name} after the install`}
                  />
                }
              />
            )
          })}
        </GridRow>
      ) : null}
      {webhooks.length ? (
        <GridRow label={webhooks.length === 1 ? "Webhook" : "Webhooks"}>
          {webhooks.map(([slug, hook]) => {
            const ready = startable(slug) ?? (!("app" in hook) && hook.signature.kind === "none")
            const name = "app" in hook ? slug : (hook.name ?? slug)
            return (
              <Item
                key={slug}
                name={name}
                meta={
                  <>
                    {[
                      "app" in hook ? `${props.appName(hook.app)} preset` : "Custom",
                      hook.agent,
                      "You get its URL after the install",
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                    {ready ? null : (
                      <span className="block">Needs its signing secret first. Turn it on after the install.</span>
                    )}
                  </>
                }
                action={
                  <Switch
                    checked={ready && props.draft.webhooks.has(slug)}
                    disabled={props.busy || !ready}
                    onCheckedChange={(on) => toggle("webhooks", slug, { on })}
                    aria-label={`Turn on ${name} after the install`}
                  />
                }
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

const destinationOf = (result: TemplateInstallReceipt) => {
  const agentId = TemplateInstaller.firstAgentOf(result)?.id
  if (TemplateInstaller.hasFactory(result))
    return { to: "/spaces/$spaceId/factory", params: { spaceId: result.spaceId } } as const
  if (agentId) return { to: "/spaces/$spaceId/agents/$agentId", params: { spaceId: result.spaceId, agentId } } as const
  return { to: "/spaces/$spaceId", params: { spaceId: result.spaceId } } as const
}

const hiddenProblems = new Set(["app-account", "app-unlisted", "channel-connect", "space-slug-taken"])

const shownProblems = (state: {
  readonly plan: TemplateInstallPreview | undefined
  readonly previewError: unknown
  readonly applyError: unknown
}) => [
  ...(state.plan?.problems ?? [])
    .filter((problem) => !hiddenProblems.has(problem.code))
    .map((problem) => problem.message),
  ...(state.previewError ? [errorMessage(state.previewError, "Ren couldn’t check this template. Try again.")] : []),
  ...(state.applyError ? [errorMessage(state.applyError, "Ren couldn’t add this template. Try again.")] : []),
]

const labelOf = (state: {
  readonly adding: boolean
  readonly checking: boolean
  readonly changed: boolean
  readonly failed: boolean
}) => {
  if (state.adding) return "Adding…"
  if (state.checking) return "Checking…"
  if (state.changed) return "Review again"
  if (state.failed) return "Try again"
  return "Add template"
}

const focusOnMount = (node: HTMLDivElement | null) => node?.focus()

const panelBody = cn(
  // oxlint-disable-next-line ren/require-companion-class -- the panel takes focus only to move the screen reader into it; its own controls show focus
  "mx-auto flex min-h-0 w-full max-w-md flex-1 flex-col outline-none",
)

type Panel = { appId: string; opener: HTMLElement; open: boolean }

function ProfilePanel(props: {
  panel: Panel
  target: Parameters<typeof ProfileFlow>[0]["from"]
  onClose: () => void
  onClosed: () => void
}) {
  return (
    <div
      className={cn(
        "absolute inset-0 flex animate-in flex-col bg-background transition-transform duration-300 ease-out slide-in-from-right motion-reduce:animate-none motion-reduce:transition-none",
        !props.panel.open && "translate-x-full",
      )}
      inert={!props.panel.open}
      onTransitionEnd={(event) => {
        if (event.target !== event.currentTarget || props.panel.open) return
        props.panel.opener.focus()
        props.onClosed()
      }}
    >
      <div ref={focusOnMount} tabIndex={-1} className={panelBody}>
        <ProfileFlow appId={props.panel.appId} from={props.target} onClose={props.onClose} onBack={props.onClose} />
      </div>
    </div>
  )
}

function useOpenChat(entry: Template.Entry, draft: TemplateInstaller.Draft) {
  const context = RouterContext.useRouterContext()
  const chat = useMutation(context.api.session.create.mutationOptions())
  const platform = Platform.usePlatform()
  const me = useMe()
  const navigate = useNavigate()
  return (result: TemplateInstallReceipt, approved: TemplateInstallPreview) => {
    const start = TemplateInstaller.chatOf(entry, result, approved, {
      link: TemplateInstaller.linkOf(entry, draft),
      appUrl: platform.appUrl,
    })
    if (!start) return void navigate({ ...destinationOf(result), replace: true })
    const sessionId = Session.ID.create()
    const message = { id: SessionMessage.ID.create(), text: start.text }
    const created = chat.mutateAsync({
      id: sessionId,
      spaceId: Space.ID.make(result.spaceId),
      ...(start.agentId && { agentId: start.agentId }),
      message,
    })
    startChat(platform, me.user.id, sessionId, { spaceId: result.spaceId, created, message })
    void navigate({ to: "/sessions/$sessionId", params: { sessionId }, replace: true })
    created.catch((error: unknown) => {
      toast.error("Couldn’t start the chat", { description: errorMessage(error) })
      void navigate({ ...destinationOf(result), replace: true })
    })
  }
}

function TemplateCover(props: { entry: Template.Entry }) {
  if (!props.entry.listing.image) return <TemplateGlyph entry={props.entry} />
  return <img src={props.entry.listing.image} alt="" className="aspect-[4/3] w-full rounded-xl object-cover" />
}

function InstallRows(
  props: FormProps & {
    apps: ReturnType<typeof SpaceApps.useApps>
    onManage: (appId: string, opener: HTMLElement) => void
    onConnected: () => void
  },
) {
  const fresh = props.draft.destination === "new"
  const kinds = [...new Set(TemplateInstaller.channelsOf(props.entry).map(([, each]) => each.kind))]
  const appName = (slug: string) => props.apps.of(slug)?.name ?? slug
  return (
    <div className="min-h-0 flex-1 px-9 pt-9 pb-4 sm:scroll-fade-y sm:overflow-y-auto sm:overscroll-contain sm:[--scroll-fade-b-size:--spacing(16)] sm:[--scroll-fade-t-size:--spacing(8)]">
      <dl className="grid grid-cols-1 gap-y-3 sm:grid-cols-[9rem_minmax(0,1fr)] sm:gap-y-10">
        <AgentsRow {...props} />
        {fresh ? <FactoryRow entry={props.entry} /> : null}
        <UsesRow {...props} />
        <MemoryRow entry={props.entry} fresh={fresh} />
        {fresh ? <SettingsRow entry={props.entry} /> : null}
        {kinds.map((kind) => (
          <ChannelRow key={kind} {...props} kind={kind} />
        ))}
        {fresh ? <AutomationRows {...props} appName={appName} /> : <OfferedRow entry={props.entry} />}
      </dl>
    </div>
  )
}

const spaceNameOf = (draft: TemplateInstaller.Draft, spaces: ReturnType<typeof useSpaces>) =>
  draft.destination === "new" ? draft.newName.trim() || "the new space" : spaces.spaceName(draft.spaceId)

const spaceProblemOf = (draft: TemplateInstaller.Draft, plan: TemplateInstallPreview | undefined) =>
  draft.destination === "new" ? plan?.problems.find((problem) => problem.code === "space-slug-taken") : undefined

const profileTargetOf = (draft: TemplateInstaller.Draft, spaces: ReturnType<typeof useSpaces>, spaceName: string) => {
  const space = draft.destination === "new" ? undefined : spaces.space(draft.spaceId)
  if (!space) return { spaceId: "", name: spaceName, members: 1, newSpace: true }
  return { spaceId: space.id, name: space.name, members: space.memberCount, private: space.kind === "private" }
}

const submitStateOf = (state: {
  readonly apply: { readonly status: "idle" | "pending" | "success" | "error"; readonly error: unknown }
  readonly checking: boolean
  readonly plan: TemplateInstallPreview | undefined
  readonly previewError: unknown
}) => {
  const failed = state.apply.status === "error"
  const adding = state.apply.status === "pending" || state.apply.status === "success"
  const busy = state.checking || adding
  const changed = failed && errorStatus(state.apply.error) === 409
  const problems = (state.plan?.problems.length ?? 0) > 0 || Boolean(state.previewError)
  return {
    busy,
    changed,
    blocked: !busy && !failed && problems,
    label: labelOf({ adding, checking: state.checking, changed, failed }),
  }
}

function usePreview(entry: Template.Entry, draft: TemplateInstaller.Draft) {
  const context = RouterContext.useRouterContext()
  const payload = TemplateInstaller.payloadOf(entry, draft)
  const invalid = TemplateInstaller.invalidOf(entry, draft)
  const options = queryOptions({
    queryKey: ["template-install", "preview", payload] as const,
    queryFn: () => context.client["template-install"].preview(payload),
    retry: false,
  })
  const preview = useQuery({ ...options, enabled: !invalid, placeholderData: keepPreviousData })
  return {
    payload,
    invalid,
    options,
    plan: invalid ? undefined : preview.data,
    error: invalid ? null : preview.error,
    recheck: () => {
      if (!invalid) void preview.refetch()
    },
  }
}

function InstallForm(props: {
  name: string
  covered: boolean
  busy: boolean
  blocked: boolean
  label: string
  problems: ReadonlyArray<string>
  onCancel: () => void
  onSubmit: () => void
  children: ReactNode
}) {
  return (
    <form
      className={cn(
        "flex min-h-0 w-full min-w-0 flex-col transition-transform duration-300 ease-out motion-reduce:transition-none",
        props.covered && "-translate-x-full",
      )}
      inert={props.covered}
      aria-label={`Add ${props.name}`}
      onSubmit={(event) => {
        event.preventDefault()
        if (event.target !== event.currentTarget) return
        props.onSubmit()
      }}
    >
      {props.children}
      <ProblemList problems={props.problems} />
      <Footer>
        <Button variant="ghost" type="button" className="h-9 px-4" disabled={props.busy} onClick={props.onCancel}>
          Cancel
        </Button>
        <Button type="submit" className="h-9 px-4" disabled={props.busy || props.blocked}>
          {props.busy ? <Spinner data-icon="inline-start" /> : null}
          {props.label}
        </Button>
      </Footer>
    </form>
  )
}

function Installer(props: { entry: Template.Entry; onClose: () => void }) {
  const context = RouterContext.useRouterContext()
  const spaces = useSpaces()
  const apply = useMutation(context.api["template-install"].apply.mutationOptions())
  const entry = props.entry
  const personal = usePersonalSpace()
  const [chosen, setChosen] = useState(() => TemplateInstaller.initialDraft(entry))
  const draft = TemplateInstaller.withDefaultSpace(chosen, personal)
  const [submitted, setSubmitted] = useState(false)
  const [panel, setPanel] = useState<Panel>()
  const [checking, setChecking] = useState(false)
  const apps = SpaceApps.useApps(context.api, TemplateInstaller.requiredAppsOf(entry, draft))
  const preview = usePreview(entry, draft)
  const plan = preview.plan
  const state = submitStateOf({ apply, checking, plan, previewError: preview.error })
  const spaceName = spaceNameOf(draft, spaces)
  const update: Update = (change) => {
    setChosen(change)
    apply.reset()
  }
  const openChat = useOpenChat(entry, draft)
  const submit = () => {
    setSubmitted(true)
    if (preview.invalid || state.busy) return
    apply.reset()
    setChecking(true)
    context.queryClient.query({ ...preview.options, staleTime: 0 }).then(
      (approved) => {
        setChecking(false)
        if (approved.problems.length) return
        apply.mutate(
          { ...preview.payload, digest: approved.digest },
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
  const form = { entry, draft, plan, spaceName, busy: state.busy, submitted, update }
  const closePanel = () => {
    setPanel((current) => current && { ...current, open: false })
    preview.recheck()
  }
  return (
    <InstallDialog busy={state.busy} onClose={props.onClose}>
      <Aside>
        <TemplateCover entry={entry} />
        <div className="flex flex-col gap-1.5">
          <DialogTitle className="text-xl/7 font-semibold tracking-heading">{entry.name}</DialogTitle>
          <DialogDescription className="text-pretty">{entry.description}</DialogDescription>
        </div>
        <Destination {...form} spaceProblem={spaceProblemOf(draft, plan)} />
      </Aside>
      <div className="relative flex min-h-0 min-w-0 flex-1 overflow-hidden bg-background">
        <InstallForm
          name={entry.name}
          covered={Boolean(panel?.open)}
          busy={state.busy}
          blocked={state.blocked}
          label={state.label}
          problems={shownProblems({ plan, previewError: preview.error, applyError: apply.error })}
          onCancel={props.onClose}
          onSubmit={() => {
            if (!state.changed) return submit()
            apply.reset()
            preview.recheck()
          }}
        >
          <InstallRows
            {...form}
            apps={apps}
            onManage={(appId, opener) => setPanel({ appId, opener, open: true })}
            onConnected={preview.recheck}
          />
        </InstallForm>
        {panel ? (
          <ProfilePanel
            panel={panel}
            target={profileTargetOf(draft, spaces, spaceName)}
            onClose={closePanel}
            onClosed={() => setPanel(undefined)}
          />
        ) : null}
      </div>
    </InstallDialog>
  )
}

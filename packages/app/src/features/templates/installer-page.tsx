import { keepPreviousData, queryOptions, useMutation, useQuery } from "@tanstack/react-query"
import { SpaceApps } from "@ren/client/react"
import { getRouteApi, useNavigate } from "@tanstack/react-router"
import { IconAlertCircle, IconChevronDown, IconCube, IconPlus, IconRosetteDiscountCheckFilled } from "@tabler/icons-react"
import { Button } from "@ren/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@ren/ui/dialog"
import { Field, FieldError, FieldLabel } from "@ren/ui/field"
import { Input } from "@ren/ui/input"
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
import { useRef, useState, type ReactNode, type RefObject } from "react"
import { AppIcon } from "../../components/app-icon.js"
import { ConnectButton } from "../../components/channel-connect-button.js"
import { ProfileDialog } from "../../components/profile-dialog.js"
import { SpacePicker } from "../../components/space-picker.js"
import { Platform } from "../../platform/platform.js"
import { startChat } from "../../lib/chat.js"
import { Channels } from "../../lib/channels.js"
import { errorMessage, errorStatus } from "../../lib/errors.js"
import { RouterContext } from "../../lib/router-context.js"
import { describe } from "../../lib/schedules.js"
import { useMe } from "../../lib/use-me.js"
import { useSpaces } from "../../lib/use-spaces.js"
import { ChannelBindingField, GridRow, Item, SwitchItem, TemplateGlyph } from "./installer-fields.js"
import {
  appProblemOf,
  boundOf,
  channelsOf,
  firstMessageOf,
  initialDraft,
  installsFor,
  invalidOf,
  linkingOf,
  nameErrorOf,
  onboardingMessageOf,
  payloadOf,
  requiredAppsOf,
  slugOf,
  spaceProblemOf,
  type Draft,
  type Entry,
  type PreviewOutput,
} from "./installer.js"

const route = getRouteApi("/_authed/_shell/add-template/$slug")
const decode = Schema.decodeUnknownSync(Template.Entry)
const listOf = (items: ReadonlyArray<string>) => new Intl.ListFormat("en", { type: "conjunction" }).format(items)

type Update = (change: (state: Draft) => Draft) => void

type FormProps = {
  entry: Entry
  draft: Draft
  plan: PreviewOutput | undefined
  spaceName: string
  busy: boolean
  submitted: boolean
  update: Update
}

function InstallDialog(props: {
  busy?: boolean
  small?: boolean
  initialFocus?: RefObject<HTMLInputElement | null>
  onClose: () => void
  children: ReactNode
}) {
  return (
    <Dialog open onOpenChange={(open) => !open && !props.busy && props.onClose()} disablePointerDismissal={props.busy}>
      <DialogContent // ast-grep-ignore: require-overlay-title -- every child renders its DialogTitle
        className={cn(
          "flex flex-col gap-0 p-0 motion-reduce:animate-none",
          props.small
            ? "sm:max-w-md"
            : "max-h-[calc(100dvh-2rem)] sm:h-[min(42rem,calc(100dvh-2rem))] sm:max-w-[55rem] sm:flex-row sm:overflow-hidden",
        )}
        showCloseButton={!props.busy}
        initialFocus={props.initialFocus ?? true}
      >
        {props.children}
      </DialogContent>
    </Dialog>
  )
}

function Aside(props: { children: ReactNode }) {
  return (
    <aside className="flex shrink-0 flex-col gap-4 border-b p-7 sm:w-72 sm:border-r sm:border-b-0 sm:p-8">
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
        <Skeleton className="size-8" />
        <div className="flex flex-col gap-2">
          <Skeleton className="h-5 w-36" />
          <Skeleton className="h-3 w-14" />
        </div>
        <div className="flex flex-col gap-1.5">
          <Skeleton className="h-3 w-48" />
          <Skeleton className="h-3 w-40" />
        </div>
        <Skeleton className="mt-auto h-7 w-32 rounded-full" />
      </Aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="grid flex-1 grid-cols-1 content-start gap-y-6 p-9 sm:grid-cols-[8rem_1fr]">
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

function Destination(
  props: FormProps & { spaceProblem: string | undefined; nameRef: RefObject<HTMLInputElement | null> },
) {
  const draft = props.draft
  const fresh = draft.destination === "new"
  const nameError = props.submitted && nameErrorOf(draft)
  const Glyph = fresh ? IconPlus : IconCube
  return (
    <div className="mt-auto flex flex-col gap-2 pt-4">
      <span className="text-xs text-muted-foreground">Add to</span>
      <SpacePicker
        value={fresh ? "" : draft.spaceId}
        heading="Add to a space"
        newSpace={{
          checked: fresh,
          onSelect: () => props.update((current) => ({ ...current, destination: "new" })),
        }}
        onChange={(spaceId) => props.update((current) => ({ ...current, destination: "existing", spaceId }))}
        trigger={
          <Button
            variant="outline"
            size="sm"
            type="button"
            disabled={props.busy}
            className="max-w-full self-start rounded-full px-3 font-normal text-foreground"
            aria-label={`Add to: ${fresh ? "New space" : props.spaceName}`}
          />
        }
      >
        <Glyph />
        <span className="truncate">{fresh ? "New space" : props.spaceName}</span>
        <IconChevronDown className="text-muted-foreground" />
      </SpacePicker>
      {fresh ? (
        <Field data-invalid={nameError || props.spaceProblem !== undefined || undefined} className="mt-2 gap-1.5">
          <FieldLabel htmlFor="template-space-name" className="text-xs font-normal text-muted-foreground">
            Space name
          </FieldLabel>
          <Input
            ref={props.nameRef}
            id="template-space-name"
            maxLength={256}
            value={draft.newName}
            disabled={props.busy}
            placeholder={props.entry.name}
            aria-invalid={nameError || props.spaceProblem !== undefined || undefined}
            onChange={(event) =>
              props.update((current) => ({
                ...current,
                newName: event.target.value,
                newSlug: slugOf(event.target.value),
              }))
            }
          />
          {nameError ? <FieldError>Enter a space name with letters or digits.</FieldError> : null}
          {!nameError && props.spaceProblem ? (
            <FieldError>A space with this name already exists. Choose another name.</FieldError>
          ) : null}
        </Field>
      ) : null}
    </div>
  )
}

function AgentsRow(props: FormProps) {
  const sources = Object.entries(props.entry.fragment.agents)
  const installed = props.plan?.changes
    .filter((change) => change.kind === "agent" && change.action === "create")
    .map((change) => change.name)
  if (!sources.length) return null
  return (
    <GridRow label={sources.length === 1 ? "Agent" : "Agents"}>
      {sources.map(([source, agent], index) => {
        const name = installed?.[index] ?? source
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

function FactoryRow(props: { entry: Entry }) {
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

function AppsRow(props: FormProps) {
  const apps = Object.values(props.entry.fragment.apps)
  if (!apps.length) return null
  return (
    <GridRow label={apps.length === 1 ? "App" : "Apps"}>
      {apps.map((app) => (
        <Item
          key={app.name}
          name={
            <>
              <AppIcon name={app.name} description={app.description} icon={app.icon} size="sm" />
              {app.name}
            </>
          }
          meta={
            props.plan?.changes.find((change) => change.kind === "app" && change.name === app.name)?.description ??
            `Skills: ${Object.keys(app.skills).join(", ")}.`
          }
        />
      ))}
    </GridRow>
  )
}

function UsesRow(props: FormProps & { apps: ReturnType<typeof SpaceApps.useApps>; onConnected: () => void }) {
  const spaces = useSpaces()
  const slugs = requiredAppsOf(props.entry, props.draft)
  const apps = props.apps
  const [connecting, setConnecting] = useState<string>()
  const space = props.draft.destination === "existing" ? spaces.space(props.draft.spaceId) : undefined
  if (!slugs.length) return null
  const statusOf = (slug: string) => {
    if (!props.plan) return
    const problem = appProblemOf(slug, props.plan.problems)
    if (problem === "unlisted") return "No longer in Ren’s app registry"
    if (problem === "unconnected") return space ? `Not connected in ${space.name}` : "Not connected"
    return space ? `Connected in ${space.name}` : "Connected"
  }
  return (
    <GridRow label="Uses">
      {slugs.map((slug) => {
        const app = apps.of(slug)
        const unconnected = props.plan && appProblemOf(slug, props.plan.problems) === "unconnected"
        return (
          <Item
            key={slug}
            name={
              <>
                <AppIcon name={app?.name ?? slug} description={app?.description} icon={app?.icon} size="sm" />
                {app?.name ?? slug}
              </>
            }
            action={
              unconnected && app ? (
                <Button
                  size="sm"
                  type="button"
                  disabled={props.busy}
                  onClick={() => setConnecting(app.id)}
                >
                  Connect
                </Button>
              ) : null
            }
            meta={statusOf(slug)}
          />
        )
      })}
      {connecting ? (
        <ProfileDialog
          appId={connecting}
          from={
            space && {
              spaceId: space.id,
              name: space.name,
              members: space.memberCount,
              private: space.kind === "private",
            }
          }
          onClose={() => {
            setConnecting(undefined)
            props.onConnected()
          }}
        />
      ) : null}
    </GridRow>
  )
}

function NewSpaceRows(props: { entry: Entry }) {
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

function ChannelRow(props: FormProps) {
  const api = RouterContext.useRouterContext().api
  const installs = useQuery(Channels.installsOptions(api))
  const offered = useQuery(api["channel-connect"]["channel-provider"].list.queryOptions())
  const channels = channelsOf(props.entry)
  const first = channels.at(0)?.[1]
  if (!first || !installs.isSuccess || !offered.isSuccess) return null
  const install = installsFor(installs.data.items, first.kind).at(0)
  if (!install && !offered.data.items.some((provider) => provider.id === first.kind)) return null
  const info = Channels.byId[first.kind]
  return (
    <GridRow label={info.title} section>
      {install ? (
        <>
          <Item
            name={`Connected as ${install.name}`}
            meta={first.purpose ?? `Choose the ${info.plural} to link, or add it without ${info.title}.`}
          />
          {channels.map(([slug, channel]) => (
            <ChannelBindingField
              key={slug}
              channel={channel}
              installs={installs.data.items}
              binding={props.draft.bindings[slug]}
              problem={
                props.submitted && !boundOf(props.draft, slug) && linkingOf(props.entry, props.draft)
                  ? `Choose a ${info.noun}.`
                  : undefined
              }
              disabled={props.busy}
              onChange={(binding) =>
                props.update((current) => ({ ...current, bindings: { ...current.bindings, [slug]: binding } }))
              }
            />
          ))}
        </>
      ) : (
        <Item
          name="Not connected"
          action={<ConnectButton provider={first.kind} />}
          meta={`${first.purpose ? `${first.purpose} ` : ""}Or add it without ${info.title}.`}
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
        <GridRow label={schedules.length === 1 ? "Schedule" : "Schedules"} section>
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
        <GridRow label={webhooks.length === 1 ? "Webhook" : "Webhooks"} section={!schedules.length}>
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
      <dd className="-mt-2 text-xs/5 text-pretty text-muted-foreground sm:col-start-2">
        Off means paused, or debug mode for a webhook. Turn on what should start right after the install.
      </dd>
    </>
  )
}

function NotAddedRow(props: FormProps) {
  const fragment = props.entry.fragment
  const kept = [
    fragment.factory ? "factory" : undefined,
    Object.keys(fragment.memory).length ? "memory" : undefined,
    Object.values(fragment.settings).some((value) => (Array.isArray(value) ? value.length : value !== undefined))
      ? "settings"
      : undefined,
  ].filter((part) => part !== undefined)
  const newOnly = [
    Object.keys(fragment.schedules).length ? "schedules" : undefined,
    Object.keys(fragment.webhooks).length ? "webhooks" : undefined,
  ].filter((part) => part !== undefined)
  if (!kept.length && !newOnly.length) return null
  const newOnlyText = listOf(newOnly)
  return (
    <GridRow label="Not added" section>
      <span className="text-xs/5 text-pretty text-muted-foreground">
        {[
          kept.length ? `${props.spaceName} keeps its own ${listOf(kept)}.` : undefined,
          newOnly.length
            ? `The template’s ${newOnlyText} ${newOnly.length === 1 ? "is" : "are"} added only to a new space.`
            : undefined,
        ]
          .filter(Boolean)
          .join(" ")}
      </span>
    </GridRow>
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

type ApplyResult = { spaceId: string; created: ReadonlyArray<{ kind: string; id: string; name: string }> }

const firstAgentOf = (result: ApplyResult) => result.created.find((item) => item.kind === "agent")
const hasFactory = (result: ApplyResult) => result.created.some((item) => item.kind === "factory")

const destinationOf = (result: ApplyResult) => {
  const agentId = firstAgentOf(result)?.id
  if (hasFactory(result)) return { to: "/spaces/$spaceId/factory", params: { spaceId: result.spaceId } } as const
  if (agentId) return { to: "/spaces/$spaceId/agents/$agentId", params: { spaceId: result.spaceId, agentId } } as const
  return { to: "/spaces/$spaceId", params: { spaceId: result.spaceId } } as const
}

function Installer(props: { entry: Entry; onClose: () => void }) {
  const context = RouterContext.useRouterContext()
  const spaces = useSpaces()
  const apply = useMutation(context.api["template-install"].apply.mutationOptions())
  const chat = useMutation(context.api.session.create.mutationOptions())
  const platform = Platform.usePlatform()
  const me = useMe()
  const navigate = useNavigate()
  const entry = props.entry
  const [draft, setDraft] = useState(() => initialDraft(entry))
  const [submitted, setSubmitted] = useState(false)
  const [checking, setChecking] = useState(false)
  const nameRef = useRef<HTMLInputElement>(null)
  const apps = SpaceApps.useApps(context.api, requiredAppsOf(entry, draft))
  const payload = payloadOf(entry, draft)
  const invalid = invalidOf(entry, draft)
  const previewOptions = queryOptions({
    queryKey: ["template-install", "preview", payload] as const,
    queryFn: () => context.client["template-install"].preview(payload),
    retry: false,
  })
  const preview = useQuery({ ...previewOptions, enabled: !invalid, placeholderData: keepPreviousData })
  const plan = invalid ? undefined : preview.data
  const adding = apply.isPending || apply.isSuccess
  const busy = checking || adding
  const fresh = draft.destination === "new"
  const spaceName = fresh ? draft.newName.trim() || "the new space" : spaces.spaceName(draft.spaceId)
  const spaceProblem = plan && spaceProblemOf(draft, plan.problems)
  const update: Update = (change) => {
    setDraft(change)
    apply.reset()
  }
  const openChat = (result: ApplyResult, approved: PreviewOutput) => {
    const tasks = result.created.filter((item) => item.kind === "task")
    const agentId = tasks.length ? undefined : firstAgentOf(result)?.id
    if (!tasks.length && (hasFactory(result) || !agentId))
      return void navigate({ ...destinationOf(result), replace: true })
    const sessionId = Session.ID.create()
    const message = {
      id: SessionMessage.ID.create(),
      text: tasks.length ? onboardingMessageOf(entry, platform.appUrl, tasks) : firstMessageOf(entry, approved),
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
  const channel = channelsOf(entry).at(0)?.[1]
  const changed = apply.isError && errorStatus(apply.error) === 409
  const appName = (slug: string) => apps.of(slug)?.name ?? slug
  const problems = [
    ...(plan?.problems ?? [])
      .filter((problem) => problem !== spaceProblem)
      .map((problem) => {
        const slug = requiredAppsOf(entry, draft).find((each) => appProblemOf(each, [problem]) !== undefined)
        if (slug === undefined) return problem
        return appProblemOf(slug, [problem]) === "unlisted"
          ? `${appName(slug)} is no longer in Ren’s app registry.`
          : `Connect ${appName(slug)} before you add this template.`
      }),
    ...(preview.isError && !invalid ? [errorMessage(preview.error, "Ren couldn’t check this template. Try again.")] : []),
    ...(apply.error ? [errorMessage(apply.error, "Ren couldn’t add this template. Try again.")] : []),
  ]
  const blocked = !busy && !apply.isError && ((plan?.problems.length ?? 0) > 0 || (preview.isError && !invalid))
  const label = (() => {
    if (adding) return "Adding…"
    if (checking) return "Checking…"
    if (changed) return "Review again"
    if (apply.isError) return "Try again"
    if (channel && !linkingOf(entry, draft)) return `Add without ${Channels.byId[channel.kind].title}`
    return "Add template"
  })()
  return (
    <InstallDialog busy={adding} initialFocus={nameRef} onClose={props.onClose}>
      <Aside>
        <TemplateGlyph entry={entry} />
        <div className="flex flex-col gap-1">
          <DialogTitle className="text-xl/7 font-semibold tracking-heading">{entry.name}</DialogTitle>
          <span className="flex items-center gap-1 text-xs text-muted-foreground">
            <IconRosetteDiscountCheckFilled className="size-3.5 text-link" aria-hidden="true" />
            By Ren
          </span>
        </div>
        <DialogDescription className="text-pretty">{entry.description}</DialogDescription>
        <Destination {...form} spaceProblem={spaceProblem} nameRef={nameRef} />
      </Aside>
      <form
        className="flex min-h-0 min-w-0 flex-1 flex-col"
        aria-label={`Add ${entry.name}`}
        onSubmit={(event) => {
          event.preventDefault()
          if (changed) {
            apply.reset()
            void preview.refetch()
            return
          }
          submit()
        }}
      >
        <div className="min-h-0 flex-1 px-9 pt-9 pb-4 sm:scroll-fade-y sm:overflow-y-auto sm:overscroll-contain sm:[--scroll-fade-b-size:--spacing(16)] sm:[--scroll-fade-t-size:--spacing(8)]">
          <dl className="grid grid-cols-1 gap-y-5 sm:grid-cols-[8rem_minmax(0,1fr)]">
            <AgentsRow {...form} />
            {fresh ? <FactoryRow entry={entry} /> : null}
            <AppsRow {...form} />
            <UsesRow {...form} apps={apps} onConnected={() => void preview.refetch()} />
            {fresh ? <NewSpaceRows entry={entry} /> : null}
            <ChannelRow {...form} />
            {fresh ? <AutomationRows {...form} appName={appName} /> : <NotAddedRow {...form} />}
          </dl>
        </div>
        <ProblemList problems={problems} />
        <Footer>
          <Button variant="ghost" type="button" disabled={adding} onClick={props.onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={busy || blocked}>
            {busy ? <Spinner data-icon="inline-start" /> : null}
            {label}
          </Button>
        </Footer>
      </form>
    </InstallDialog>
  )
}

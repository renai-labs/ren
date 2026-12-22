import {
  ActionButton,
  actionButton,
  ActionForm,
  InputField,
  SubmitButton,
  textInput,
  useFieldError,
} from "./action-form.js"
import { useRef, useState, type ReactNode } from "react"
import { Apps, type CredentialCreateInput } from "@ren/client"
import { Credential } from "@ren/schema/credential"
import { SpaceApps } from "@ren/client/react"
import { useMutation } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import { toast } from "@ren/ui/sonner"
import {
  IconAlertTriangle,
  IconCheck,
  IconChevronLeft,
  IconChevronRight,
  IconCopy,
  IconCube,
  IconLock,
  IconPlus,
  IconUserPlus,
  IconX,
} from "@tabler/icons-react"
import { Alert, AlertDescription } from "@ren/ui/alert"
import { Button, IconButton } from "@ren/ui/button"
import { DialogClose, DialogContent, DialogDescription, DialogTitle, OpenDialog } from "@ren/ui/dialog"
import { RowMenu } from "./row-menu.js"
import { useSettingsDraft } from "./settings-shared.js"
import {
  Field,
  FieldSummary,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSeparator,
  FieldSet,
} from "@ren/ui/field"
import { RadioGroup, RadioGroupItem } from "@ren/ui/radio-group"
import { Spinner } from "@ren/ui/spinner"
import { RetryLoad } from "./empty-state.js"
import { useAccountAccess } from "./space-removal.js"
import { AppIcon } from "./app-icon.js"
import { AccountAccess, DeleteAccount, useAccountSpaces } from "./account-menu.js"
import { AccountList, AddInput, AppSheet, newAccount, SpacePills, useAddButton } from "./app-list.js"
import { StatusDot, StatusLine } from "./status-dot.js"
import { Row, Rows, SkeletonRows } from "./page.js"
import { SpacesField } from "./spaces-field.js"
import { Platform } from "../platform/platform.js"
import { useApp, useApps } from "../lib/use-app.js"
import { useAppProfiles, useProfileAccess } from "../lib/use-app-profiles.js"
import { useBundleParts } from "../lib/use-bundle-parts.js"
import { useMembers } from "../lib/use-members.js"
import { signInWindow, useSignIn } from "../lib/use-sign-in.js"
import { useSpaces } from "../lib/use-spaces.js"
import { useMe } from "../lib/use-me.js"
import { useCopy } from "../lib/use-copy.js"
import { errorMessage, feedback, reportFailure } from "../lib/errors.js"
import { plural } from "../lib/format.js"
import { canRemoveFromSpace, reachedSpaces, replacesManaged, slugOf } from "../lib/apps.js"
import { cn } from "cn"
import { RouterContext } from "../lib/router-context.js"

type From = Apps.From
type App = Apps.CatalogApp
type AppProfile = Apps.Profile
type Mode = "resolve" | "reuse" | "fresh"

const singleSignIn = (profile: AppProfile) =>
  profile.items.length === 1 ? profile.items.find(Apps.signsIn) : undefined

export const fromSpace = (space: { id: string; name: string; memberCount?: number; kind?: string }) => ({
  spaceId: space.id,
  name: space.name,
  members: space.memberCount ?? 1,
  private: space.kind === "private",
})

export type ProfileTarget = {
  appId: string
  profileId?: string | undefined
  from?: From | undefined
  edit?: boolean | undefined
  existing?: boolean | undefined
  newAccount?: boolean | undefined
}

export function useProfileDialog(from?: From) {
  const [target, setTarget] = useState<ProfileTarget>()
  const add = (appId: string) => setTarget({ appId, from })
  return {
    open: setTarget,
    add,
    pick: (app: App) => add(app.id),
    create: (appId: string) => setTarget({ appId, from, newAccount: true }),
    edit: (profile: AppProfile) => setTarget({ appId: profile.appId, profileId: profile.id, from, edit: true }),
    dialog: target ? <ProfileDialog {...target} onClose={() => setTarget(undefined)} /> : null,
  }
}

export function useAccountSheet(opened: string | undefined, from?: From) {
  const navigate = useNavigate({ from: from ? "/spaces/$spaceId/apps" : "/settings/credentials" })
  const onOpen = (app?: string) => void navigate({ search: (previous) => ({ ...previous, app }) })
  const profile = useProfileDialog(from)
  const app = useApp(opened).app
  const create = () => app && profile.create(app.id)
  const existing = () => app && profile.open({ appId: app.id, from, existing: true })
  const items = [
    { icon: IconPlus, label: "New account", onSelect: create },
    { icon: IconUserPlus, label: "Use existing account", onSelect: existing },
  ]
  const actions = from ? (
    <RowMenu label="Add account" trigger={<Button size="sm" />} menuClassName="w-52" items={items}>
      <IconPlus data-icon="inline-start" />
      Add account
    </RowMenu>
  ) : (
    newAccount(create)
  )
  const empty = from && app ? `No ${app.name} accounts in ${from.name} yet` : undefined
  const accounts = { from, actions, empty, onOpen: profile.edit, title: "Accounts" }
  return {
    id: app?.id,
    actions: { onOpen, onNew: profile.create, onAdd: profile.add },
    pick: profile.pick,
    sheet: (profiles: readonly AppProfile[], note?: (profile: AppProfile) => string | null) => (
      <>
        <AppSheet app={app} onClose={() => onOpen()}>
          {app ? <AccountList {...accounts} app={app} profiles={profiles} note={note} /> : null}
        </AppSheet>
        {profile.dialog}
      </>
    ),
  }
}

export const useAddManaged = () => SpaceApps.useAccounts(RouterContext.useRouterContext().api, slugOf).addManaged

const slides = {
  in: "animate-in duration-250 ease-out fade-in-0 slide-in-from-right-4 motion-reduce:slide-in-from-right-0",
  back: "animate-in duration-250 ease-out fade-in-0 slide-in-from-left-4 motion-reduce:slide-in-from-left-0",
}

type Account = { id: string; section: "edit" | "connection" | "connect" }
type Position = {
  from?: From | undefined
  mode: Mode
  account?: Account | undefined
  motion?: keyof typeof slides
  waiting?: string
}

function previousStep(view: Position, initial: ProfileTarget): Position | undefined {
  const { account, from, mode } = view
  if (initial.existing) return
  if (account?.section === "connection") return { from, mode, account: { id: account.id, section: "edit" } }
  if (!from) return
  if (account && initial.profileId) return
  if (account || (mode !== "resolve" && !initial.newAccount)) return { from, mode: "resolve" }
  return initial.from ? undefined : { mode }
}

export function ProfileDialog(props: ProfileTarget & { onClose: () => void }) {
  return (
    <OpenDialog onClose={props.onClose}>
      <DialogContent // ast-grep-ignore: require-overlay-title -- each step renders its DialogTitle through Screen
        showCloseButton={false}
        data-dialog="profile"
        flush
        className="flex max-h-[calc(100dvh-(--spacing(8)))] min-h-0 flex-col gap-0 overflow-hidden"
      >
        <ProfileFlow {...props} />
      </DialogContent>
    </OpenDialog>
  )
}

export function ProfileFlow(props: ProfileTarget & { onClose: () => void; onBack?: () => void }) {
  const found = useApp(props.appId)
  const [view, setView] = useState<Position>(() => ({
    from: props.from,
    mode: props.newAccount ? "fresh" : "resolve",
    account: props.profileId ? { id: props.profileId, section: props.edit ? "edit" : "connect" } : undefined,
  }))
  const { from, mode, account, waiting } = view
  const section = props.existing ? "existing" : account?.section
  const signIn = useSignIn((item) => setView((current) => ({ ...current, waiting: item.label })))
  const target = { idOrSlug: account?.id ?? "" }
  const accountQuery = RouterContext.useRead((api) => api["app-profile"].get, target, {
    enabled: Boolean(account),
    refetchOnWindowFocus: "always",
    refetchInterval: waiting ? 2000 : false,
  })
  const previous = previousStep(view, props)
  const back = () => (previous ? setView({ ...previous, motion: "back" }) : (props.onBack ?? props.onClose)())
  const advance = (next: Partial<Position>) => setView({ from, mode, motion: "in", ...next })
  const onMode = (mode: Mode) => advance({ mode })
  const open = ({ id }: AppProfile, section: Account["section"]) => advance({ account: { id, section } })
  const onBegin = (next: AppProfile, tab?: Window | null) => {
    if (Apps.gaps(next).length === 0) {
      tab?.close()
      return onMode("resolve")
    }
    open(next, "connect")
    const only = singleSignIn(next)
    if (only && only.status !== "ok" && next.oauthApps.every((gate) => gate.isConfigured))
      signIn.start(next.id, only, tab)
    else tab?.close()
  }
  const onClose = props.onClose
  const onDone = section === "connect" ? onClose : back
  const Step = props.existing ? ExistingStep : AddStep
  const body = () => {
    const app = found.app
    if (!app) {
      const title = found.pending ? "Loading app" : "App unavailable"
      return (
        <Screen app={{ name: "", icon: null }} title={title} loading={found.pending && "app"}>
          <RetryLoad resource="app" query={found} />
        </Screen>
      )
    }
    const add = { app, mode, onClose, onMode, onBegin, onOpen: (profile: AppProfile) => open(profile, "edit") }
    if (from && !account) return <Step {...add} from={from} />
    if (!section) return <SpacesStep {...add} onSpace={(from) => advance({ from })} />
    const profile = accountQuery.data
    if (!profile)
      return (
        <Screen app={app} description={app.description} loading={!accountQuery.isError && "account"}>
          <RetryLoad resource="account" query={accountQuery} />
        </Screen>
      )
    const current = { app, profile, onDone }
    if (section === "edit") return <EditStep {...current} onConnection={() => open(profile, "connection")} />
    return (
      <Connection {...current} signIn={signIn} waiting={waiting}>
        {from && section === "connect" ? <AddStep {...add} from={from} mode="resolve" known={profile} /> : null}
      </Connection>
    )
  }
  return (
    <>
      {previous || props.onBack ? (
        <IconButton icon={IconChevronLeft} data-back="" aria-label="Back" className="absolute z-10" onClick={back} />
      ) : null}
      <div
        key={[section, mode, from?.spaceId].join("-")}
        className={cn("flex min-h-0 flex-1 flex-col", view.motion && slides[view.motion])}
      >
        {body()}
      </div>
    </>
  )
}

type AccountProps = { app: App; profile: AppProfile; onDone: () => void }

function Connection(
  props: AccountProps & { signIn: ReturnType<typeof useSignIn>; waiting: string | undefined; children: ReactNode },
) {
  const { app, profile, signIn, onDone } = props
  const [replacing, setReplacing] = useState(false)
  const required = profile.items.filter((item) => !item.optional)
  const done = required.filter((item) => item.status === "ok").length
  const incomplete = done < required.length
  const start = (item: Apps.Item) => () => signIn.start(profile.id, item)
  const waiting = (item: Apps.Item) => item.status !== "ok" && props.waiting === item.label
  const oauth = profile.items.find(Apps.signsIn)
  const item = oauth ?? profile.items.at(0)
  if ((replacing || incomplete) && item) {
    const setup = { app, profile, status: Apps.statusOf(app, [profile]), pending: signIn.pending }
    if (profile.items.length <= 1) {
      if (!oauth) return <KeyEntry {...setup} item={item} onSaved={() => setReplacing(false)} />
      return <ConnectStep {...setup} onSubmit={start(oauth)} waiting={waiting(oauth)} />
    }
    const progress = <StatusLine status={setup.status}>{`${done} of ${required.length} done`}</StatusLine>
    const rows = profile.items.map((item) => {
      if (!Apps.signsIn(item)) return <KeyEntry key={item.label} {...setup} item={item} />
      return connectionRow(item, start(item), waiting(item) ? "waiting" : item.status)
    })
    return (
      <Screen app={app} description={progress} onSubmit={onDone} disabled={incomplete}>
        <div className="flex w-full flex-col gap-3 text-left">
          <Gates profile={profile} />
          <Rows>{rows}</Rows>
        </div>
      </Screen>
    )
  }
  if (props.children) return props.children
  const label = item && (oauth ? "Reconnect" : keyTarget(item, app).replace)
  const reconnect = oauth ? start(oauth) : () => setReplacing(true)
  return (
    <Screen key="connected" app={app} description={app.description} onSubmit={onDone}>
      <div className="flex animate-in flex-col items-center gap-4 duration-200 ease-out fade-in-0 zoom-in-95 motion-reduce:zoom-in-100">
        <span className="flex items-center gap-2 text-sm">
          <span className="flex size-5 items-center justify-center rounded-full bg-chart-2/15 text-chart-2">
            <IconCheck className="size-3.5" />
          </span>
          {connectedAs([profile])}
        </span>
        <div className="flex items-center gap-2">
          <AccountAccess profile={profile} />
          {label && actionButton(label, reconnect, { size: "sm", className: "text-muted-foreground" })}
        </div>
      </div>
    </Screen>
  )
}

type AddProps = {
  app: App
  mode: Mode
  from: From
  known?: AppProfile
  onMode: (mode: Mode) => void
  onOpen: (profile: AppProfile) => void
  onBegin: (profile: AppProfile, tab?: Window | null) => void
  onClose: () => void
}
type StateProps = AddProps & { from: Apps.Target & { slug: string }; title: string; profiles: readonly AppProfile[] }
type Choices = StateProps & {
  managed: boolean
  active: boolean
  inUse: AppProfile[]
  options: AppProfile[]
  status: Apps.Status
}

function useAccounts(app: App, known?: AppProfile) {
  const me = useMe().user.id
  const listed = useAppProfiles([app.id])
  const error = listed.failure ? <RetryLoad resource="accounts" query={listed.failure} /> : null
  const all = listed.of(app.id)
  const profiles = known ? [...all.filter((each) => each.id !== known.id), known] : all
  return { me, profiles, pending: listed.pending, error }
}

function AddStep(props: AddProps) {
  const app = props.app
  const { me, profiles, pending, error } = useAccounts(app, props.known)
  const space = useSpaces().space(props.from.spaceId)
  const from = {
    ...props.from,
    slug: space?.slug ?? props.from.spaceId,
    members: space?.memberCount ?? props.from.members,
    private: space?.kind === "private",
  }
  const accounts = Map.groupBy(profiles, (profile) => Apps.reaches(profile, from, me))
  const here = accounts.get(true) ?? []
  const adding = `Add ${app.name} to ${from.name}`
  const title = here.length ? `${app.name} in ${from.name}` : adding
  const state = { ...props, from, title, profiles }
  if (error) return <Screen {...state}>{error}</Screen>
  if (pending) return <Screen {...state} loading="accounts" description="Loading accounts" />
  if (props.mode === "fresh") return <NewStep {...state} title={adding} />
  return resolveAccount(state, here, accounts.get(false) ?? [], me)
}

function resolveAccount(state: StateProps, here: AppProfile[], others: AppProfile[], me: string) {
  const { app, from, onMode, onClose } = state
  const expired = here.find((profile) => profile.items.some((item) => item.status === "reconnect"))
  const ready = (profile: AppProfile) => !Apps.gaps(profile).length
  const spare = [expired, ...here].find((profile) => profile && !ready(profile))
  const create = <NewStep {...state} reuse={spare} />
  if (state.mode === "reuse") return create
  const inUse = here.filter(ready)
  const active = here.some((profile) => Apps.statusOf(app, [profile]) === "credits")
  const managed = inUse.length ? replacesManaged(app, inUse) : active || (!here.length && Apps.hasManaged(app))
  if (!managed && inUse.length) {
    if (Apps.isBundle(app)) return <BundleState {...state} />
    const description = <StatusLine status="connected">{connectedAs(inUse)}</StatusLine>
    const footer = secondary(() => onMode("fresh"), "Add another account")
    return (
      <Screen {...state} description={description} onSubmit={onClose} footer={footer}>
        <div className="w-full text-left">
          <AccountList {...state} title="Accounts" profiles={here} />
        </div>
      </Screen>
    )
  }
  const elsewhere = others.filter((profile) => !expired && ready(profile))
  const options = elsewhere.filter((profile) => Apps.usable(profile, from, me))
  const status = Apps.statusOf(app, here)
  if (!managed && !options.length) {
    const locked = elsewhere.at(0)
    return locked ? <LockedState {...state} locked={locked} status={status} /> : create
  }
  const choices = { ...state, managed, status, options, inUse, active }
  return <ConnectionState key={managed ? "managed" : "existing"} {...choices} />
}

function connectedAs(profiles: ReadonlyArray<Pick<AppProfile, "items">>, fallback = "Connected") {
  const holder = profiles.flatMap((profile) => profile.items).find((item) => item.holder)?.holder
  return holder ? `Connected as ${holder.name}` : fallback
}

function useBundle({ app, from }: StateProps, { added }: { added: boolean }) {
  const { parts, pending } = useBundleParts(app, from)
  const count = app.dependsOn.length
  const profile = useProfileDialog(from)
  if (!Apps.isBundle(app)) return
  const absent = parts.filter((part) => part.status === "absent").length
  const signIn = parts.filter((part) => part.status === "missing" || part.status === "expired").length
  const needs = signIn && `${plural(signIn, "app")} ${signIn === 1 ? "needs" : "need"} sign-in`
  const missing = absent && `${plural(absent, "app")} missing`
  const summary = [needs, missing].filter(Boolean).join(" · ")
  const progress = <StatusLine status={summary ? "missing" : "connected"}>{summary || "Ready"}</StatusLine>
  const captions = {
    absent: `Not in ${from.name}`,
    expired: "Sign-in expired",
    missing: "Needs sign-in",
    credits: "Managed by Ren",
  }
  const rows = parts.map(({ app, status, here }) => {
    const caption = () => {
      if (added) return status === "connected" ? connectedAs(here) : captions[status]
      if (status !== "absent") return `Already in ${from.name}`
      if (Apps.hasManaged(app)) return captions.credits
      return Apps.signsInFirst(app) ? captions.missing : "Ready"
    }
    const action = status === "absent" ? "Add" : Apps.statusAction[status]
    const open = { "aria-label": `${action ?? ""} ${app.name}`, variant: "outline", size: "sm" } as const
    const line = <StatusLine status={status === "absent" ? "missing" : status}>{caption()}</StatusLine>
    return (
      <Row key={app.id} title={app.name} media={<AppIcon {...app} />} description={added ? line : caption()}>
        {added && Apps.waitsForUser(status) && action ? actionButton(action, () => profile.pick(app), open) : null}
      </Row>
    )
  })
  const list = (
    <section className="flex w-full flex-col gap-1 text-left" aria-label="Apps">
      <h3 className="text-sm font-medium">
        Apps
        <span className="ml-1.5 text-muted-foreground tabular-nums">{count}</span>
      </h3>
      {pending ? <SkeletonRows count={count} label="Loading apps" /> : <Rows>{rows}</Rows>}
      {profile.dialog}
    </section>
  )
  return { list, absent, description: pending ? "Checking apps" : progress }
}

function BundleState(props: StateProps) {
  const bundle = useBundle(props, { added: true })
  return (
    <Screen {...props} description={bundle?.description} onSubmit={props.onClose}>
      {bundle?.list}
    </Screen>
  )
}

const accountDescription = (app: App, status: Apps.Status) =>
  Apps.isBundle(app) ? `Adds ${plural(app.dependsOn.length, "app")}` : <StatusLine status={status} />

type Switch = "managed" | AppProfile

const switchCopy = ({ app, from, inUse, managed }: Choices, profile: Switch) => {
  const names = Apps.listNames(inUse.map((each) => each.name))
  const single = inUse.length === 1
  if (profile === "managed") {
    const others = [...new Set(inUse.flatMap(reachedSpaces))].filter((name) => name !== from.name)
    const stays = others.length ? `${single ? "It stays" : "They stay"} in ${Apps.listNames(others)}.` : ""
    const description = `${names} ${single ? "leaves" : "leave"} ${from.name}. Chats there use Ren’s ${app.name} account, paid with Ren credits. ${stays}`
    return { title: `Switch ${from.name} to Managed by Ren?`, description, submit: "Switch to Managed by Ren" }
  }
  const everyone = `Everyone in ${from.name} (${plural(from.members, "person", "people")})`
  const spaces = reachedSpaces(profile)
  const stays = spaces.length ? `It stays in ${spaces.join(", ")}.` : ""
  const note = profile.kind === "private" ? "It stops being only yours." : stays
  if (!managed) {
    const description = `${everyone} can then use it. ${note}`
    return { title: `Use ${profile.name} in ${from.name}?`, description, submit: `Use in ${from.name}` }
  }
  const chats = inUse.length ? `use it beside ${names}` : `stop using Ren credits for ${app.name}`
  const description = `Chats in ${from.name} ${chats}. ${from.private ? "" : `${everyone} can use it.`} ${note}`
  return { title: `Switch ${from.name} to ${profile.name}?`, description, submit: "Switch account" }
}

function ConnectionState(props: Choices) {
  const { app, from, managed, active, inUse, options, onClose } = props
  const current = inUse.at(0)?.id ?? (active ? "managed" : undefined)
  const addManaged = useAddManaged()
  const sharing = useProfileAccess(from.spaceId)
  const adding = useMutation({ mutationFn: () => addManaged(app, from) })
  const [selected, setSelected] = useState(() => (managed ? (current ?? "managed") : (options.at(0)?.id ?? "new")))
  const [confirming, setConfirming] = useState<Switch>()
  const picked = options.find((profile) => profile.id === selected)
  const choice = managed || picked ? selected : "new"
  const confirm = managed ? confirming : confirming && picked
  const share = (target: Switch) => {
    const name = target === "managed" ? "Managed by Ren" : target.name
    const message = managed ? `${from.name} uses ${name} for ${app.name}` : `${name} is now in ${from.name}`
    const failure = target === "managed" ? "Couldn’t switch to Managed by Ren" : `Couldn’t use ${name} in ${from.name}`
    const result = feedback(message, failure, managed ? onClose : undefined)
    const change = target === "managed" ? Promise.all(inUse.map(sharing.remove)) : sharing.add(target)
    void change.then(result.onSuccess, result.onError)
  }
  const added = feedback(`${app.name} added to ${from.name}`, `Couldn’t add ${app.name} to ${from.name}`, onClose)
  const action = () => {
    if (choice === current) return { onSubmit: onClose }
    if (choice === "new")
      return { submit: "Connect account", onSubmit: () => props.onMode(managed && !active ? "fresh" : "reuse") }
    if (choice === "managed")
      return current
        ? { submit: "Switch to Managed by Ren", onSubmit: () => setConfirming("managed") }
        : { submit: `Add to ${from.name}`, onSubmit: () => adding.mutate(undefined, added) }
    const submit = current ? "Switch account" : `Use in ${from.name}`
    const apply = current !== undefined || (!from.private && from.members > 1) ? setConfirming : share
    return { submit, onSubmit: picked ? () => apply(picked) : onClose }
  }
  const form = { app, pending: sharing.pending || adding.isPending }
  if (confirm) {
    const cancel = secondary(() => setConfirming(undefined))
    return <Screen {...form} {...switchCopy(props, confirm)} onSubmit={() => share(confirm)} footer={cancel} />
  }
  const { description, choices } = connectionOptions(props, current)
  return (
    <Screen {...form} {...action()} title={props.title} description={description} footer={secondary(onClose)}>
      <FieldSet className="w-full text-left">
        <FieldLegend variant="label">Connection</FieldLegend>
        <RadioGroup value={choice} onValueChange={setSelected}>
          {choices}
        </RadioGroup>
      </FieldSet>
    </Screen>
  )
}

function connectionOptions({ app, from, managed, inUse, options, status }: Choices, current: string | undefined) {
  const locked = !inUse.every((profile) => canRemoveFromSpace(profile, from.spaceId))
  const inUseLabel = (
    <StatusLine
      key="in-use"
      status="connected"
      className="flex items-center gap-1.5 text-xs font-normal text-muted-foreground"
    >
      In use
    </StatusLine>
  )
  const option = (value: string, title: string, description: string) => {
    const id = `connection-${value}`
    const disabled = value === "managed" ? locked : undefined
    const label = value === current ? [title, inUseLabel] : title
    return (
      <FieldLabel key={value} htmlFor={id}>
        <Field orientation="horizontal" data-disabled={disabled}>
          <FieldSummary label={label} description={description} />
          <RadioGroupItem id={id} value={value} disabled={disabled} />
        </Field>
      </FieldLabel>
    )
  }
  const credits = locked
    ? `Remove your account from ${from.name} in its settings to switch back.`
    : "Paid with Ren credits. Nothing to connect."
  const own = managed
    ? `Use your own ${app.name} plan instead of Ren credits.`
    : `Sign in with another ${app.name} account.`
  const choices = [
    managed && option("managed", "Managed by Ren", credits),
    ...[...inUse, ...options].map((profile) => {
      const where = Apps.listNames(reachedSpaces(profile))
      const caption = connectedAs([profile], "Your account")
      return option(profile.id, profile.name, where ? `${caption} in ${where}` : caption)
    }),
    option("new", Apps.isBundle(app) ? "New account" : "Connect a new account", own),
  ]
  const label = current === "managed" ? Apps.statusLabel.credits : "Connected · your own account"
  const prompt = `Choose how ${from.name} connects to ${app.name}.`
  const description = current ? <StatusLine status="connected">{label}</StatusLine> : prompt
  return { choices, description: managed ? description : accountDescription(app, status) }
}

export function useCopyRequest(
  app: App,
  profile: AppProfile,
  space: { name: string; slug: string },
  recipient: string,
  kind: "request" | "link",
) {
  const platform = Platform.usePlatform()
  const copy = useCopy(`Couldn’t copy the ${kind}`)
  if (!copy) return
  const query = new URLSearchParams({ account: profile.slug, space: space.slug })
  const link = `${platform.appUrl}/apps/${app.slug}?${query.toString()}`
  const message = `Can you add ${kind === "link" ? "your" : "the"} ${app.name} account “${profile.name}” to ${space.name} in Ren?\n${link}`
  return () => copy(message, kind === "link" ? "Share link copied" : "Request copied", `Send it to ${recipient}.`)
}

const copyAction = { icon: IconCopy, variant: "outline" } as const

function LockedState(props: StateProps & { locked: AppProfile; status: Apps.Status }) {
  const { locked, from } = props
  const owner = useMembers().member(locked.kind === "private" ? locked.userId : locked.createdBy)?.name
  const who = owner && locked.kind !== "private" ? `${owner} or an admin` : owner || "an admin"
  const where = locked.kind === "private" ? "private" : `in ${reachedSpaces(locked).join(", ") || "no space"}`
  const copy = useCopyRequest(props.app, locked, from, who, "link")
  const own = { onSubmit: () => props.onMode("reuse"), submit: "Connect my own" }
  return (
    <Screen {...props} {...own} description={<StatusLine status={props.status} />}>
      <div className="flex w-full flex-col gap-6">
        <p className="text-sm text-balance">
          {owner ? `${owner}’s` : "An"} account “{locked.name}” is {where}. Only {who} can add it to {from.name}.
        </p>
        {copy && actionButton("Copy share link", copy, { ...copyAction, className: "h-(--ui-ctl-lg) w-full" })}
        <FieldSeparator>or</FieldSeparator>
      </div>
    </Screen>
  )
}

type ProfileApi = ReturnType<typeof RouterContext.useRouterContext>["api"]["app-profile"]
function useAccountName<T>(
  initial: string,
  save: (name: string, api: ProfileApi, write: ReturnType<typeof RouterContext.useWrite>) => Promise<T>,
  hint?: string,
) {
  const [draft, setDraft] = useState(hint ? undefined : initial)
  const value = draft ?? initial
  const name = value.trim()
  const profiles = RouterContext.useRouterContext().api["app-profile"]
  const write = RouterContext.useWrite()
  const change = useMutation({ mutationFn: () => save(name, profiles, write) })
  const form = { pending: change.isPending, disabled: !name, error: change.error }
  const input = { label: hint ? "Account name" : "Name", hint, value, onValueChange: setDraft }
  return { name, form, mutate: change.mutate, field: <InputField id="profile-name" {...input} required /> }
}

export const accountAudience = (from: Pick<From, "private" | "name">) =>
  from.private ? "Only you" : `Everyone in ${from.name}`

function NewStep(props: StateProps & { reuse?: AppProfile | undefined }) {
  const platform = Platform.usePlatform()
  const user = useMe().user.name
  const { app, from, reuse } = props
  const bundle = useBundle(props, { added: false })
  const hint = bundle?.absent ? "Each app’s account gets this name." : `${accountAudience(from)} can use this account.`
  const suggestion =
    reuse?.name ??
    Apps.defaultName({ from, only: from.private, picked: new Set(), spaces: [], others: props.profiles, app, user })
  const status = Apps.statusOf(app, reuse ? [reuse] : [])
  const { field, name, form, mutate } = useAccountName(
    suggestion,
    (name, profiles, write) => {
      if (reuse) return write(profiles.update, { id: reuse.id, name })
      const slug = Apps.freeSlug(name, new Set(props.profiles.map((each) => each.slug)), slugOf)
      const kind = from.private ? { kind: "private" as const } : { kind: "shared" as const, spaceIds: [from.spaceId] }
      return write(profiles.create, { appId: app.id, name, slug, ...kind })
    },
    hint,
  )
  const onSubmit = () => {
    if (reuse?.name === name) return props.onBegin(reuse)
    const oauth = reuse ? singleSignIn(reuse) : Apps.signsInFirst(app)
    const tab = oauth ? signInWindow(platform) : null
    mutate(undefined, { onSuccess: (profile) => props.onBegin(profile, tab), onError: () => tab?.close() })
  }
  const action = { ...form, onSubmit, submit: bundle ? `Add to ${from.name}` : "Connect" }
  return (
    <Screen {...props} {...action} description={accountDescription(app, status)} footer={secondary(props.onClose)}>
      {field}
      {bundle?.list}
    </Screen>
  )
}

const savedIcon = <IconCheck className="size-4 text-chart-2" />
const addedLabel = (className: string) => (
  <span data-part="state" className={cn("flex items-center", className)}>
    {savedIcon}Added
  </span>
)
const addLabel = (
  <span
    data-part="add"
    className="inline-flex h-(--ui-ctl-sm) items-center ui-round px-(--ui-space-lg) ui-caption ui-weight-medium group-hover/row:bg-(--ui-control-hover) group-hover/row:ui-ink-secondary"
  >
    Add
  </span>
)

function SpacesStep(props: Pick<AddProps, "app" | "mode" | "onClose"> & { onSpace: (from: From) => void }) {
  const navigate = useNavigate()
  const joined = useSpaces().joined
  const app = props.app
  const { me, profiles, pending, error } = useAccounts(app)
  const newAccount = props.mode === "fresh"
  const showAccounts = (spaceId: string) => {
    props.onClose()
    void navigate({ to: "/spaces/$spaceId/apps", params: { spaceId }, search: { app: app.id } })
  }
  if (error) return <Screen app={app}>{error}</Screen>
  const done = addedLabel(
    "gap-(--ui-space-sm) pe-(--ui-gutter) ui-caption leading-(--text-xs--line-height) ui-weight-normal",
  )
  return (
    <Screen
      app={app}
      loading={pending && "spaces"}
      title={newAccount ? `New ${app.name} account` : `Add ${app.name} to a space`}
      description={newAccount ? "Pick the space that uses it." : `Pick a space. Everyone in it can use ${app.name}.`}
    >
      <div data-part="spaces" className="-mx-(--ui-gutter) flex w-auto flex-col gap-px text-left">
        {joined.map(fromSpace).map((target) => {
          const isAdded = profiles.some((profile) => Apps.reaches(profile, target, me))
          const Icon = target.private ? IconLock : IconCube
          return (
            <Button
              key={target.spaceId}
              type="button"
              variant="ghost"
              className="group/row h-12 shrink-0 justify-start gap-3 rounded-none px-3 font-normal active:not-aria-[haspopup]:scale-100"
              onClick={() => (isAdded && !newAccount ? showAccounts(target.spaceId) : props.onSpace(target))}
            >
              <Icon className="text-muted-foreground" />
              <span className="min-w-0 flex-1 truncate text-left">{target.name}</span>
              {isAdded ? done : addLabel}
            </Button>
          )
        })}
      </div>
    </Screen>
  )
}

export function ProfileClose(props: { disabled?: boolean | undefined }) {
  const close = <IconButton icon={IconX} aria-label="Close" />
  return <DialogClose data-close="icon" disabled={props.disabled ?? false} render={close} />
}

const quiet = { variant: "ghost", className: "h-10 w-full text-muted-foreground" } as const
const secondary = (onClick: () => void, label = "Cancel") => actionButton(label, onClick, quiet)

function Screen(props: {
  app: Pick<App, "name" | "icon"> & { readonly description?: string | null }
  title?: string
  description?: ReactNode
  loading?: "app" | "account" | "accounts" | "spaces" | false
  children?: ReactNode
  submit?: string
  submitStyle?: typeof quiet
  pending?: boolean
  disabled?: boolean
  error?: unknown
  footer?: ReactNode
  onSubmit?: () => void
}) {
  const { pending = false, disabled, onSubmit, error } = props
  const submit = () => {
    if (!pending && !disabled) onSubmit?.()
  }
  const body = props.loading ? (
    <SkeletonRows count={props.loading === "spaces" ? 3 : 2} label={`Loading ${props.loading}`} />
  ) : (
    props.children
  )
  return (
    <ActionForm data-part="screen" className="relative flex min-h-0 flex-1 flex-col" onSubmit={submit}>
      <div data-slot="dialog-header" className="flex">
        <AppIcon {...props.app} size="lg" />
        <div data-part="heading" className="flex min-w-0 flex-1 flex-col">
          <DialogTitle>{props.title ?? props.app.name}</DialogTitle>
          {props.description ? (
            <DialogDescription className="flex items-center gap-(--ui-space-sm)">{props.description}</DialogDescription>
          ) : null}
        </div>
        <ProfileClose />
      </div>
      {body ? (
        <div
          data-part="body"
          className="flex min-h-0 flex-col gap-(--ui-space-2xl) overflow-y-auto overscroll-contain p-(--ui-space-3xl)"
        >
          {body}
        </div>
      ) : null}
      {onSubmit ? (
        <div data-slot="dialog-footer">
          {error ? <FieldError className="me-auto text-start">{errorMessage(error)}</FieldError> : null}
          <SubmitButton className="h-10 w-full" {...props.submitStyle} pending={pending} disabled={disabled}>
            {props.submit ?? "Done"}
          </SubmitButton>
          {props.footer}
        </div>
      ) : null}
    </ActionForm>
  )
}

function EditStep(props: AccountProps & { onConnection: () => void }) {
  const { profile, app, onDone } = props
  const { spaces, listed, shared } = useAccountSpaces(profile)
  const included = useApps(app.dependsOn)
  const names = app.dependsOn.map((slug) => included.of(slug)?.name ?? slug)
  const [picked, setPicked] = useState<ReadonlySet<string>>(listed)
  const [every, setEvery] = useState(profile.allSpaces)
  const id = profile.id
  const access = useAccountAccess(id)
  const { field, form, mutate } = useAccountName(profile.name, async (name, profiles, write) => {
    if (name !== profile.name) await write(profiles.update, { id, name })
    if (!shared) return
    const add = [...picked].filter((id) => !listed.has(id))
    const remove = [...listed].filter((id) => !picked.has(id))
    const changed = every !== profile.allSpaces
    if (!add.length && !remove.length && !changed) return
    const changes = {
      ...(add.length && { add }),
      ...(remove.length && { remove }),
      ...(changed && { allSpaces: every }),
    }
    await access.save(
      changes,
      profile.spaces.flatMap((space) => (picked.has(space.id) ? [] : [space.name])),
    )
  })
  const save = () => mutate(undefined, { onSuccess: onDone })
  const all = profile.canShareEverySpace ? { checked: every, onChange: setEvery } : undefined
  const choices = spaces.filter((space) => space.kind !== "private")
  const footer = (
    <div data-footer="start" data-tone="destructive">
      <DeleteAccount profile={profile} app={app} onDeleted={onDone} />
    </div>
  )
  return (
    <Screen app={app} title={`Edit ${app.name} account`} {...form} onSubmit={save} submit="Save" footer={footer}>
      <FieldGroup>
        {profile.items.length > 0 ? <ConnectionField {...props} /> : null}
        {field}
        {shared ? <SpacesField spaces={choices} picked={picked} onPick={setPicked} every={all} /> : null}
        {shared && names.length > 0 ? (
          <FieldDescription className="-mt-4 text-left">New spaces also get {Apps.listNames(names)}.</FieldDescription>
        ) : null}
      </FieldGroup>
    </Screen>
  )
}

function ConnectionField(props: { app: App; profile: AppProfile; onConnection: () => void }) {
  const status = Apps.statusOf(props.app, [props.profile])
  const own = Apps.gaps(props.profile).length
    ? { label: "Not connected", action: "Connect" }
    : { label: connectedAs([props.profile]), action: "Manage" }
  const row = status === "credits" ? { label: "Managed by Ren", action: "Use own account" } : own
  return (
    <Field className="text-left">
      <FieldLabel>Connection</FieldLabel>
      <Button
        variant="ghost"
        onClick={props.onConnection}
        className="group/row flex h-11 justify-start gap-3 border-border bg-card px-3 text-left font-normal hover:bg-muted/60 hover:text-inherit focus-visible:border-border active:not-aria-[haspopup]:scale-100"
      >
        <StatusDot status={status} />
        <span className="flex-1 truncate">{row.label}</span>
        <span className="text-xs text-muted-foreground">{row.action}</span>
        <IconChevronRight className="text-muted-foreground transition-transform duration-150 ease-out group-hover/row:translate-x-0.5" />
      </Button>
    </Field>
  )
}

function ExistingStep(props: Pick<AddProps, "app" | "from" | "onClose">) {
  const { app, from } = props
  const { me, profiles, pending, error } = useAccounts(app)
  const sharing = useProfileAccess(from.spaceId)
  const [added, setAdded] = useState<ReadonlySet<string>>(() => new Set())
  const target = { spaceId: from.spaceId, private: from.private === true }
  const reaches = (profile: AppProfile) => Apps.listsSpace(profile, from.spaceId) || Apps.reaches(profile, target, me)
  const candidates = profiles.filter((profile) => added.has(profile.id) || !reaches(profile))
  const addButton = useAddButton((profile: AppProfile) => {
    const mark = () => setAdded((previous) => new Set(previous).add(profile.id))
    return sharing.add(profile).then(mark, reportFailure(`Couldn’t add ${profile.name}`))
  })
  if (error) return <Screen app={app}>{error}</Screen>
  const description = `${accountAudience(from)} can use the accounts you add${from.private ? " here" : ""}.`
  const done = addedLabel("gap-1.5 text-sm text-muted-foreground")
  const rows = candidates.map((profile) => {
    const allowed = Apps.usable(profile, target, me)
    const pills = (
      <span className="flex flex-wrap gap-1">
        <SpacePills profile={profile} />
      </span>
    )
    const caption = allowed ? pills : "Only its owner or an admin can add it"
    return (
      <Row key={profile.id} title={profile.name} description={caption}>
        {added.has(profile.id) ? done : addButton(profile, { disabled: !allowed, exclusive: true })}
      </Row>
    )
  })
  const header = { app, title: `Use an existing ${app.name} account`, description }
  return (
    <Screen {...header} loading={pending && "accounts"} onSubmit={props.onClose}>
      {!rows.length ? (
        <p className="text-sm text-muted-foreground">No other {app.name} accounts in your organization.</p>
      ) : (
        <Rows>{rows}</Rows>
      )}
    </Screen>
  )
}

type Setup = { app: App; profile: AppProfile; status: Apps.Status; pending: boolean }

function ConnectStep(
  props: Setup & { onSubmit: () => void; error?: unknown; children?: ReactNode; waiting?: boolean },
) {
  const { app, profile, status } = props
  if (props.waiting) {
    const description = `Sign in in the ${app.name} window, then come back here.`
    const reopen = { submit: `Open ${app.name} again`, submitStyle: quiet, onSubmit: props.onSubmit }
    return (
      <Screen app={app} description={description} {...reopen}>
        <span className="flex items-center gap-2 text-sm text-muted-foreground">
          <Spinner />
          Waiting for {app.name}…
        </span>
      </Screen>
    )
  }
  const credits = status === "credits" && "Once it’s connected, your account replaces Managed by Ren."
  const popup = singleSignIn(profile) && `You’ll sign in to ${app.name} in a small window, then come back here.`
  const note = [credits, popup].filter(Boolean).join(" ")
  return (
    <Screen {...props} description={<StatusLine status={status} />} submit="Connect">
      <Gates profile={profile} />
      {props.children}
      {note ? (
        <p data-slot="field-description" className="ui-hint text-pretty">
          {note}
        </p>
      ) : null}
    </Screen>
  )
}

function Gates(props: { profile: AppProfile }) {
  const write = useCopy("Couldn’t copy the message")
  const copy = (name: string) =>
    write?.(`Can you set up the “${name}” sign-in for our organization in Ren?`, "Message copied")
  const missing = props.profile.oauthApps.filter((gate) => !gate.isConfigured)
  return missing.map((gate) => (
    <Alert key={gate.name} className="text-left">
      <IconAlertTriangle className="text-chart-3" />
      <AlertDescription className="flex flex-col items-start gap-2">
        “{gate.name}” sign-in is not set up for your organization. Ask an admin to set it up.
        {write && actionButton("Copy message", () => copy(gate.name), { ...copyAction, size: "sm" })}
      </AlertDescription>
    </Alert>
  ))
}

type RowStatus = Apps.Item["status"] | "waiting"

function connectionRow(item: Apps.Item, onClick: () => void, status: RowStatus, key?: ReturnType<typeof keyTarget>) {
  const waiting = status === "waiting"
  const media = waiting ? <Spinner className="text-muted-foreground" /> : status === "ok" && savedIcon
  const variant = status === "ok" ? "outline" : "default"
  const button = waiting ? { className: "text-muted-foreground" } : ({ variant } as const)
  const row = (caption: string, action?: string) => (
    <Row key={item.label} title={key?.label ?? item.name} description={caption} media={media}>
      {action && actionButton(action, onClick, { size: "sm", ...button })}
    </Row>
  )
  if (key) return row("Saved", key.replace)
  if (status === "ok") return row(connectedAs([{ items: [item] }]), "Reconnect")
  if (status === "reconnect") return row("Signed out. Sign in again to keep it working.", "Sign in again")
  if (status === "unavailable") return row("Not available in this organization.")
  if (status === "waiting") return row(`Waiting for ${item.name}…`, "Open again")
  return row("Not signed in yet", "Sign in")
}

const keyCopy = {
  token: { label: "Token", placeholder: "Paste your token", saved: "Token saved" },
  key: { label: "API key", placeholder: "Paste your API key", saved: "Key saved" },
}

function keyTarget(item: Apps.Item, app: App) {
  const mcp = "mcp" in item.item ? app.mcps?.[item.item.mcp] : undefined
  const noun = mcp?.auth.type === "bearer" ? "token" : "key"
  return {
    field: mcp && "credential" in mcp.auth ? mcp.auth.credential : undefined,
    host: mcp?.transport.type === "remote" ? URL.parse(mcp.transport.url)?.hostname : undefined,
    ...keyCopy[noun],
    add: `Add ${noun}`,
    replace: `Replace ${noun}`,
  }
}

function KeyEntry(props: Setup & { item: Apps.Item; onSaved?: () => void }) {
  const { app, profile, item } = props
  const [replacing, setReplacing] = useState(false)
  const websites = useRef<HTMLInputElement>(null)
  const validation = useFieldError()
  const id = `key-${item.label}`
  const fields = useSettingsDraft(id, () => ({ hosts: "" }), validation)
  const create = RouterContext.useAction((api) => api.credential.create, { gcTime: 0 })
  const [text, setText] = useState("")
  const target = keyTarget(item, app)
  const value = text.trim()
  const onSuccess = () => {
    if (props.onSaved) return props.onSaved()
    setReplacing(false)
    setText("")
    toast.success(target.saved)
  }
  const save = () => {
    if (create.isPending || !value) return
    const input = websites.current
    const hosts = Credential.splitHosts(target.host || fields.draft.hosts)
    if (!props.onSaved && !hosts.length) {
      if (input?.form) validation.reject(input.form, input.id, "Enter at least one website.")
      return
    }
    const payload = {
      owner: { kind: "profile", profileId: profile.id },
      item: item.item,
      hosts,
      value: target.field ? { type: "fields", fields: { [target.field]: value } } : { type: "key", value },
    } satisfies CredentialCreateInput["payload"]
    create.mutate({ payload }, { onSuccess })
  }
  const secret = { type: "password", autoComplete: "off", placeholder: target.placeholder }
  if (props.onSaved) {
    const input = { ...secret, label: target.label, value: text, onValueChange: setText }
    return (
      <ConnectStep {...props} pending={props.pending || create.isPending} error={create.error} onSubmit={save}>
        <InputField
          {...input}
          id="profile-key"
          required
          // oxlint-disable-next-line jsx-a11y/no-autofocus -- the key is the only thing this step asks for
          autoFocus
          className="h-10 font-mono placeholder:font-sans"
        />
      </ConnectStep>
    )
  }
  if (item.status === "ok" && !replacing) return connectionRow(item, () => setReplacing(true), "ok", target)
  const inline = { ...secret, ...textInput(target.label, text, setText) }
  return (
    <div className="flex flex-col gap-2 px-4 py-3">
      <Field>
        <FieldLabel htmlFor={id}>{target.label}</FieldLabel>
        <div className="flex items-center gap-2">
          <AddInput id={id} {...inline} className="font-mono placeholder:font-sans" onAdd={save} />
          <ActionButton variant="outline" pending={create.isPending} disabled={!value} onClick={save}>
            {target.add}
          </ActionButton>
        </div>
      </Field>
      {target.host ? null : (
        <InputField
          ref={websites}
          label="Websites"
          {...fields.input("hosts")}
          placeholder="api.example.com"
          hint="Ren adds the key only to requests to these hosts."
        />
      )}
      {create.error ? <FieldError>{errorMessage(create.error)}</FieldError> : null}
    </div>
  )
}

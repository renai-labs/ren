import { actionButton, ActionForm, SubmitButton, textInput } from "./action-form.js"
import { Cancel } from "./form-dialog-content.js"
import { useAppSkills } from "./app-list.js"
import { useDeferredValue, useRef, useState, useTransition } from "react"
import { Apps, type AppInfo, type AppSkills } from "@ren/client"
import { useNavigate } from "@tanstack/react-router"
import { DialogContent, DialogFooter, DialogHeader, DialogTitle, OpenDialog } from "@ren/ui/dialog"
import { IconAlertCircle } from "@tabler/icons-react"
import { Field, FieldLabel } from "@ren/ui/field"
import { OptionSelect } from "./option-select.js"
import { toast } from "@ren/ui/sonner"
import { Textarea } from "@ren/ui/textarea"
import { FormBody, ProblemList, toolProblem, type AppStep, type FormContext } from "./custom-app-form.js"
import { SkeletonRows, ViewTabs } from "./page.js"
import { AppDraft } from "../lib/app-draft.js"
import { AppPreferences } from "../lib/app-preferences.js"
import { errorMessage, errorStatus, reportFailure } from "../lib/errors.js"
import { McpInspect } from "../lib/mcp-inspect.js"
import { profilesForApp } from "../lib/use-app-profiles.js"
import { Preference } from "../lib/preference.js"
import { QueryResult } from "../lib/query-result.js"
import { RouterContext } from "../lib/router-context.js"
import { WorkspacePending } from "./workspace-pending.js"
import { Debounce } from "@ren/client/react"
import { signInWindow, useSignIn } from "../lib/use-sign-in.js"
import { useOwnerSpace } from "../lib/use-app.js"
import { generalSpace, useSpaces } from "../lib/use-spaces.js"

type Failure = { readonly at: "name" | "footer" | "stale"; readonly message: string }
type Spec = ReturnType<typeof AppDraft.write> & { blocked?: boolean }
type Editable = Omit<AppInfo, "skills"> & { readonly skills: AppSkills }
type EditorProps = {
  app?: Editable
  spaceId?: string | undefined
  onReload?: () => Promise<Editable | undefined>
  onClose: () => void
}

const nameConflict = /slug already exists|name of its space/u
const views = { form: "Form", spec: "Spec" }

const failureOf = (error: unknown): Failure => {
  const message = errorMessage(error)
  if (errorStatus(error) !== 409) return { at: "footer", message }
  if (message === "The app changed. Reload before saving.") return { at: "stale", message }
  return { at: nameConflict.test(message) ? "name" : "footer", message }
}

function useCreate(owner: ReturnType<typeof useOwner>, onClose: () => void, onFailure: (failure: Failure) => void) {
  const { api, client, queryClient, platform } = RouterContext.useRouterContext()
  const navigate = useNavigate()
  const write = RouterContext.useWrite()
  const remember = Preference.useSetPreference()
  const [pending, startTransition] = useTransition()
  const finishing = useRef<() => void>(undefined)
  const finish = (appId: string, connect?: string) => {
    onClose()
    void navigate({ to: "/apps/$appId", params: { appId }, search: connect ? { connect } : {} })
  }
  const signIn = useSignIn(undefined, () => finishing.current?.())
  const start = (declaration: AppDraft.Declaration, resolved: AppDraft.Resolution, options: { signsIn: boolean }) => {
    const tab = options.signsIn ? signInWindow(platform) : null
    startTransition(async () => {
      const { slug, credentials } = AppDraft.creation(declaration, resolved)
      const input = { ...declaration, slug, ownerSpaceId: owner.id }
      const created = await write(api.app.create, input).catch((error: unknown) => {
        tab?.close()
        startTransition(() => onFailure(failureOf(error)))
      })
      if (!created) return
      remember(AppPreferences.ownerSpace, owner.id)
      const profiles = await queryClient.query({ ...profilesForApp(client, created.id), staleTime: 0 }).catch(() => [])
      const account =
        profiles.find(
          (profile) => profile.kind === "shared" && profile.spaces.some((space) => space.id === owner.id),
        ) ?? profiles.at(0)
      if (!account) {
        tab?.close()
        return finish(created.id)
      }
      const profile = { kind: "profile", profileId: account.id } as const
      await Promise.all(
        credentials.map(({ slug, host, fields }) => {
          const value = { type: "fields", fields } as const
          const payload = { owner: profile, item: { mcp: slug }, hosts: [host], value }
          return write(api.credential.create, { payload }).catch(reportFailure(`Couldn’t save the key for ${slug}`))
        }),
      )
      const fresh = await queryClient
        .query({ ...api["app-profile"].get.queryOptions({ idOrSlug: account.id }), staleTime: 0 })
        .catch(() => account)
      const missing = Apps.gaps(fresh).length
      const oauthItem = fresh.items.find((item) => item.kind === "oauth" && item.status !== "ok")
      if (tab && oauthItem && fresh.oauthApps.every((gate) => gate.isConfigured)) {
        finishing.current = () => finish(created.id, missing > 1 ? fresh.id : undefined)
        return signIn.start(fresh.id, oauthItem, tab)
      }
      tab?.close()
      toast.success(`${created.name} added to ${owner.name ?? "your space"}`)
      finish(created.id, missing > 0 ? fresh.id : undefined)
    })
  }
  return { pending: pending || signIn.pending, start }
}

function useOwner(props: EditorProps) {
  const { joined: spaces, space } = useSpaces()
  const last = Preference.usePreference(AppPreferences.ownerSpace)
  const owner = useOwnerSpace(
    spaces,
    () => props.spaceId || generalSpace(spaces)?.id || spaces.find((space) => space.id === last)?.id,
  )
  const name = props.app ? space(props.app.ownerSpaceId)?.name : owner.name
  const conflict = (value: string) =>
    name && owner.clashes(value, name) ? `“${name}” is the name of the space it’s added to.` : undefined
  const picker = props.app ? (
    <span />
  ) : (
    <Field orientation="horizontal" className="w-auto gap-2">
      <FieldLabel htmlFor="app-owner" className="flex-none font-normal text-muted-foreground">
        Add to
      </FieldLabel>
      <OptionSelect {...owner.select} id="app-owner" className="w-44" onValueChange={owner.change} />
    </Field>
  )
  return { id: owner.id, name, conflict, picker }
}

function useDraft(draft: AppDraft.Draft, spec: Spec | undefined) {
  const [attempted, setAttempted] = useState(false)
  const urls = draft.mcps.flatMap((mcp) => AppDraft.targetOf(mcp).inspect ?? [])
  const settled = Debounce.useValue(urls.join("\n"), 400)
  const servers = McpInspect.useResults(settled ? settled.split("\n") : [])
  const inspection = (url: string): McpInspect.Inspection => servers.get(url) ?? { status: "checking" }
  const resolve = (value: AppDraft.Draft) => AppDraft.resolve(value, (url) => inspection(url).result)
  const resolved = spec?.source ?? resolve(draft)
  const deferred = useDeferredValue(spec?.text)
  const text = spec ? (deferred ?? spec.text) : undefined
  const shown = attempted || text !== spec?.entered ? AppDraft.read(resolved, text) : undefined
  const problems = shown?._tag === "invalid" ? shown.problems : []
  const validate = () => (shown && text === spec?.text ? shown : AppDraft.read(resolved, spec?.text))
  return { inspection, resolve, resolved, problems, validate, setAttempted }
}

function Editor(props: EditorProps) {
  const app = props.app
  const owner = useOwner(props)
  const [failure, setFailure] = useState<Failure>()
  const [revision, setRevision] = useState(app?.revision)
  const [draft, setDraft] = useState(() => AppDraft.fromSource(app, app?.slug))
  const [spec, setSpec] = useState<Spec>()
  const [step, setStep] = useState<AppStep>("tools")
  const current = app || spec ? undefined : step
  const { inspection, resolve, resolved, problems, validate, setAttempted } = useDraft(draft, spec)
  const toSpec = () => setSpec(AppDraft.write(resolved))
  const switchTo = (mode: keyof typeof views) => {
    if (!spec && mode === "spec") return toSpec()
    if (!spec || mode !== "form") return
    if (spec.text !== spec.entered) {
      const result = validate()
      if (result._tag === "invalid") return setSpec({ ...spec, blocked: true })
      setDraft(AppDraft.fromSource(result.declaration, draft.slug, resolved))
    }
    setSpec(undefined)
  }
  const reload = async () => {
    const latest = await props.onReload?.()
    if (!latest) return
    const next = AppDraft.fromSource(latest, latest.slug)
    setDraft(next)
    setRevision(latest.revision)
    if (spec) setSpec(AppDraft.write(resolve(next)))
    setFailure(undefined)
  }
  const signsIn = !app && !spec && AppDraft.signsIn(resolved.mcps)
  const creating = useCreate(owner, props.onClose, setFailure)
  const updating = RouterContext.useAction((api) => api.app.update)
  const busy = creating.pending || updating.isPending
  const submit = () => {
    if (busy) return
    if (current === "tools") return setStep("details")
    setAttempted(true)
    setFailure(undefined)
    const result = validate()
    if (result._tag === "invalid") {
      const identity = result.problems.some(({ path }) => ["name", "description", "slug"].includes(path))
      if (current && !identity && result.problems.some(toolProblem)) setStep("tools")
      return
    }
    const valid = result.declaration
    const clash = owner.conflict(valid.name)
    if (clash) return setFailure({ at: "name", message: clash })
    if (!app) {
      if (!owner.id) return setFailure({ at: "footer", message: "Pick the space to add the app to." })
      return creating.start(valid, resolved, { signsIn })
    }
    const update = { ...valid, id: app.id, icon: valid.icon ?? null, expectedRevision: revision ?? app.revision }
    updating.mutate(update, {
      onSuccess: (saved) => {
        toast.success(`${saved.name} saved`)
        props.onClose()
      },
      onError: (error) => setFailure(failureOf(error)),
    })
  }
  const body = () => {
    const invalid = problems.length > 0 || undefined
    if (spec)
      return (
        <Field data-part="body" data-invalid={invalid} className="min-h-0 flex-1">
          <FieldLabel htmlFor="app-spec" className="flex h-5 items-center justify-between">
            App spec <span className="text-xs font-normal text-muted-foreground">YAML or JSON</span>
          </FieldLabel>
          <Textarea
            id="app-spec"
            {...textInput("App spec", spec.text, (text) => {
              setSpec({ ...spec, text, blocked: false })
              setFailure((previous) => (previous?.at === "stale" ? previous : undefined))
            })}
            aria-invalid={invalid}
            spellCheck={false}
            wrap="off"
            className="[field-sizing:fixed] min-h-0 flex-1 resize-none overscroll-contain font-mono text-xs"
          />
          {spec.blocked ? <output className="text-xs text-destructive">Fix the spec to switch to Form.</output> : null}
          <ProblemList problems={problems.map(AppDraft.label)} />
        </Field>
      )
    const change: FormContext["actions"]["change"] = (next) => {
      setDraft(next)
      setFailure((previous) => (previous?.at === "name" ? undefined : previous))
    }
    const nameError = failure?.at === "name" ? failure.message : owner.conflict(resolved.identity.name)
    const errors = app ? problems : problems.filter((issue) => toolProblem(issue) === (step === "tools"))
    const state = { draft, resolved, editing: app !== undefined, problems: errors, nameError }
    return <FormBody step={current} state={state} actions={{ change, toSpec }} meta={{ inspection }} />
  }
  const actions = () => {
    const create = signsIn ? "Create and sign in" : "Create app"
    const label = current === "tools" ? "Continue" : create
    const stale = failure?.at === "stale" && props.onReload
    return (
      <div data-part="actions" className="ms-auto flex flex-wrap items-center justify-end gap-(--ui-gutter)">
        {stale && actionButton("Reload", () => void reload(), { variant: "outline" })}
        {current === "details" ? actionButton("Back", () => setStep("tools"), { disabled: busy }) : <Cancel />}
        <SubmitButton pending={busy}>{app ? "Save" : label}</SubmitButton>
      </div>
    )
  }
  return (
    <ActionForm className="flex min-h-0 flex-1 flex-col" onSubmit={submit}>
      <DialogHeader className="flex-row items-center justify-between gap-4 px-5 pt-4 pr-12 pb-3">
        <DialogTitle>{app ? `Edit ${app.name}` : "Create app"}</DialogTitle>
        <ViewTabs value={spec ? "spec" : "form"} onChange={switchTo} items={views} />
      </DialogHeader>
      {body()}
      {failure && (spec || failure.at !== "name") ? (
        <div
          key={failure.message}
          role="alert"
          className="flex animate-in items-start gap-2 border-t bg-destructive/5 px-5 py-3 text-sm text-destructive duration-200 ease-out fade-in-0 slide-in-from-bottom-1 motion-reduce:slide-in-from-bottom-0"
        >
          <IconAlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden />
          <p className="min-w-0 text-pretty [overflow-wrap:anywhere]">{failure.message}</p>
        </div>
      ) : null}
      <DialogFooter className="m-0 items-center gap-3 px-5 sm:justify-between">
        {owner.picker}
        {actions()}
      </DialogFooter>
    </ActionForm>
  )
}

function EditApp(props: { appId: string; onClose: () => void }) {
  const options = { refetchOnWindowFocus: false }
  const app = RouterContext.useRead((api) => api.app.get, { idOrSlug: props.appId }, options)
  const skills = useAppSkills(props.appId, options)
  const data = app.data && skills.data && { ...app.data, skills: skills.data }
  const error = app.error ?? skills.error
  const reload = () =>
    Promise.all([app.refetch(), skills.refetch()]).then(([latest, files]) =>
      latest.isSuccess && files.isSuccess ? { ...latest.data, skills: files.data } : undefined,
    )
  if (!data)
    return (
      <div data-part="pending" className="flex flex-col gap-(--ui-space-2xl) p-(--ui-space-3xl)">
        <DialogTitle>Edit app</DialogTitle>
        {error ? (
          <WorkspacePending
            result={QueryResult.of({ data, error })}
            icon={<IconAlertCircle />}
            title="Couldn’t open the app for editing"
            onRetry={() => void reload()}
          />
        ) : (
          <SkeletonRows count={4} label="Loading app" />
        )}
      </div>
    )
  return <Editor app={data} onReload={reload} onClose={props.onClose} />
}

export function CustomAppDialog(props: Pick<EditorProps, "spaceId" | "onClose"> & { appId?: string | undefined }) {
  return (
    <OpenDialog onClose={props.onClose}>
      <DialogContent // ast-grep-ignore: require-overlay-title -- the editor and its loading state render the DialogTitle
        data-dialog="custom-app"
        flush
        className="flex flex-col gap-0 overflow-hidden"
      >
        {props.appId ? <EditApp appId={props.appId} onClose={props.onClose} /> : <Editor {...props} />}
      </DialogContent>
    </OpenDialog>
  )
}

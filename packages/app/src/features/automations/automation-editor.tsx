import { useState } from "react"
import type { WebhookInfo } from "@ren/client"
import { Link, linkOptions, useBlocker, useNavigate } from "@tanstack/react-router"
import { useMutation } from "@tanstack/react-query"
import { IconHistory, IconPlayerPlay } from "@tabler/icons-react"
import { Equal } from "effect"
import { toast } from "@ren/ui/sonner"
import { Input } from "@ren/ui/input"
import { InputGroup, InputGroupAddon, InputGroupTextarea } from "@ren/ui/input-group"
import { Switch } from "@ren/ui/switch"
import { Tip } from "@ren/ui/tooltip"
import { TimeZone } from "../../lib/time-zone.js"
import { actionButton, ActionButton, Disclosure, textInput } from "../../components/action-form.js"
import { AgentPicker } from "../../components/agent-select.js"
import { Breadcrumb } from "../../components/breadcrumb.js"
import { ConfirmDialog } from "../../components/confirm-dialog.js"
import { EmptyState } from "../../components/empty-state.js"
import { OptionSelect } from "../../components/option-select.js"
import { Row, Rows, Section } from "../../components/page.js"
import { RouteNotFound } from "../../components/route-error.js"
import { TaskLayout } from "../../components/task-layout.js"
import { DetailSkeleton } from "../../components/route-skeleton.js"
import { TimeZonePicker } from "../../components/time-zone-picker.js"
import { WorkingIn } from "../../components/working-in.js"
import { Automations, type Automation, type Draft } from "../../lib/automations.js"
import { reportFailure } from "../../lib/errors.js"
import { chatLink } from "../../lib/navigation.js"
import type { Cadence } from "../../lib/schedules.js"
import {
  editorLink,
  useAppPresets,
  useAutomation,
  useAutomationActions,
  type AppPreset,
  type Saved,
} from "../../lib/use-automations.js"
import { useMe } from "../../lib/use-me.js"
import { useMembers } from "../../lib/use-members.js"
import { useSpaces } from "../../lib/use-spaces.js"
import { Webhooks } from "../../lib/webhooks.js"
import { AutomationMenu } from "./automations-page.js"
import { RunHistory, type ParserPatch, type RunView } from "./run-history.js"
import { AddTrigger, DatePicker, ScheduleTrigger, TriggerList, TriggerWarning, WebhookTrigger } from "./triggers.js"
import { WebhookSettings } from "./webhook-settings.js"

type EditorProps = Pick<RunView, "search" | "onSearch"> & { scoped: boolean; spaceId: string | undefined; slug: string }

type Edit = (patch: Partial<Draft> | ((previous: Draft) => Partial<Draft>)) => void

type Fields = { draft: Draft; automation: Automation | undefined; onChange: Edit }

const editSchedule =
  ({ onChange }: Fields, cadence: Cadence) =>
  (patch: Partial<Cadence>) =>
    onChange({ trigger: Automations.scheduleTrigger({ ...cadence, ...patch }) })

const fallbackLabel = "If the owner leaves the space"

function Fallback(props: { draft: Draft; onChange: Edit }) {
  const me = useMe().user.id
  const members = useMembers()
  const fallback = props.draft.fallback
  const fallbacks = [
    { value: "debug", label: "Switch it to Debug" },
    { value: me, label: "Run it as me" },
  ]
  if (fallback && fallback !== me)
    fallbacks.push({ value: fallback, label: `Run it as ${members.member(fallback)?.name ?? "another member"}` })
  return (
    <Row title={fallbackLabel}>
      <OptionSelect
        aria-label={fallbackLabel}
        items={fallbacks}
        value={fallback ?? "debug"}
        onValueChange={(value) => props.onChange({ fallback: value === "debug" ? null : value })}
        size="sm"
        align="end"
      />
    </Row>
  )
}

function RunsAs(props: { webhook: WebhookInfo; draft: Draft; onChange: Edit }) {
  const owner = useMembers().member(props.webhook.ownerId)?.name ?? "Someone"
  const mine = props.webhook.ownerId === useMe().user.id
  const asMe = props.draft.runAsMe
  const items = [
    { value: "owner", label: owner },
    { value: "me", label: "Use me instead" },
  ]
  return (
    <Row
      title="Runs as"
      description={
        asMe ? "Save to run it as you." : `If ${owner} leaves the space, the webhook stops and keeps its requests.`
      }
    >
      {mine ? (
        <span className="text-sm text-muted-foreground">{owner}</span>
      ) : (
        <OptionSelect
          aria-label="Runs as"
          items={items}
          value={asMe ? "me" : "owner"}
          onValueChange={(value) => props.onChange({ runAsMe: value === "me" })}
          className="w-56"
        />
      )}
    </Row>
  )
}

function Advanced(props: Fields) {
  const { trigger, target } = props.draft
  if (!trigger) return null
  const cadence = trigger.cadence
  const webhook = props.automation?.webhook
  if (!cadence)
    return (
      <Disclosure label="Advanced">
        <Rows>
          <Fallback {...props} />
          {webhook ? <RunsAs {...props} webhook={webhook} /> : null}
        </Rows>
      </Disclosure>
    )
  const set = editSchedule(props, cadence)
  const end = (until: string) => set({ until, ...(until === "" && { untilTime: "" }) })
  const newChat = target === "new-chat"
  return (
    <Disclosure label="Advanced">
      <Rows>
        <Row title="Time zone">
          <TimeZonePicker value={cadence.timeZone} onChange={(timeZone) => set({ timeZone })} />
        </Row>
        {cadence.frequency === "once" ? null : (
          <Row title="Ends">
            <DatePicker label="End date" placeholder="Never" value={cadence.until} onChange={end} />
            {cadence.until ? actionButton("Clear", () => end(""), { size: "sm" }) : null}
          </Row>
        )}
        <Row
          title="Each run"
          description={newChat ? "Starts a new chat" : <Link {...chatLink(target.sessionId)}>Goes to one chat</Link>}
        >
          {newChat
            ? null
            : actionButton("Start a new chat instead", () => props.onChange({ target: "new-chat" }), { size: "sm" })}
        </Row>
      </Rows>
    </Disclosure>
  )
}

type Actions = ReturnType<typeof useAutomationActions>

function Settings(props: Fields & { zone: string; onParser: ParserPatch }) {
  const { draft, onChange, automation } = props
  const { spaceId, trigger } = draft
  const { cadence, preset } = trigger ?? {}
  const presets = useAppPresets(spaceId)
  const current = preset ? Automations.presetKey(preset) : trigger?.kind
  const webhook = automation?.webhook
  const row = () => {
    if (!trigger) return null
    const onRemove = automation ? undefined : () => onChange({ trigger: undefined })
    if (cadence) {
      const schedule = { cadence, active: draft.active, onRemove, onChange: editSchedule(props, cadence) }
      return <ScheduleTrigger {...schedule} />
    }
    const found = preset && presets.find((item) => Automations.presetKey(item) === current)
    const fallback = automation?.webhook?.preset ? automation.name : "Webhook"
    const label = found ? Automations.presetLabel(found) : fallback
    return <WebhookTrigger webhook={webhook} label={label} onRemove={onRemove} />
  }
  const selectWebhook = (app?: AppPreset) =>
    onChange({
      trigger: Automations.webhookTrigger(app),
      ...(app && { name: Automations.presetLabel(app), message: app.message }),
    })
  const onSchedule = (frequency: Cadence["frequency"]) => {
    const next = Automations.startCadence(frequency, props.zone, cadence)
    onChange({ trigger: Automations.scheduleTrigger(next) })
  }
  const choices = { current, presets, onSchedule, onWebhook: () => selectWebhook(), onPreset: selectWebhook }
  const add = webhook ? null : <AddTrigger {...choices} only={automation ? "schedule" : undefined} />
  const parser = draft.parser
  return (
    <div className="flex flex-col gap-10">
      <Section title="Trigger">
        <TriggerList add={add}>{row()}</TriggerList>
        <TriggerWarning webhook={webhook} />
      </Section>
      <Section
        title="Agent instructions"
        description={preset ? "The app sets the instructions of its webhooks." : undefined}
      >
        <InputGroup layout="editor">
          <InputGroupTextarea
            {...textInput("Agent instructions", draft.message, (message) => onChange({ message }))}
            readOnly={Boolean(preset)}
            placeholder="What should the agent do each time this runs?"
            className="min-h-40"
          />
          <InputGroupAddon align="block-end">
            {spaceId ? (
              <AgentPicker spaceId={spaceId} value={draft.agent} onChange={(agent) => onChange({ agent })} />
            ) : null}
          </InputGroupAddon>
        </InputGroup>
      </Section>
      {webhook && parser ? (
        <WebhookSettings webhook={webhook} parser={parser} onChange={(patch) => props.onParser(() => patch)} />
      ) : null}
      <Advanced {...props} />
    </div>
  )
}

function useDraft(init: () => Draft) {
  const [base, setBase] = useState(init)
  const [draft, setDraft] = useState(base)
  const set: Edit = (patch) =>
    setDraft((previous) => ({ ...previous, ...(typeof patch === "function" ? patch(previous) : patch) }))
  const commit = (message: string) => {
    const saved = { ...draft, runAsMe: false }
    setBase(saved)
    setDraft((current) => (current === draft ? saved : { ...saved, ...Automations.changedFields(draft, current) }))
    toast.success(message)
  }
  return { draft, set, changed: !Equal.equals(draft, base), commit, cancel: () => setDraft(base) }
}

type Ready = EditorProps & { zone: string; spaces: ReturnType<typeof useSpaces>["joined"]; automation?: Automation }

type Form = ReturnType<typeof useDraft>

function EditorHeader(props: Ready & { form: Form; name: string; runs: boolean; actions: Actions }) {
  const navigate = useNavigate()
  const { automation, scoped, spaceId, actions, name, form, runs } = props
  const saving = useMutation({ mutationFn: actions.save })
  const { draft, changed } = form
  const list =
    scoped && spaceId
      ? linkOptions({ to: "/spaces/$spaceId/automations", params: { spaceId } })
      : linkOptions({ to: "/automations" })
  const open = (saved: Saved) =>
    void navigate({ ...editorLink(saved, props), replace: true, ignoreBlocker: !automation })
  const toList = () => void navigate({ ...list, ignoreBlocker: true })
  const save = () => {
    if (!changed || saving.isPending) return
    const submission = Automations.prepare(draft, automation)
    const problem = Automations.problemOf(submission)
    if (problem) return void toast.error(problem)
    void saving.mutateAsync(submission).then((saved) => {
      form.commit(automation ? "Automation saved" : "Automation created")
      if (!automation) open(saved)
    }, reportFailure("Couldn’t save the automation"))
  }
  const editor = { name, changed, onOpen: open, onDeleted: toList }
  const blocked = automation ? changed && "Save first" : "Save to test it"
  const ancestors = [{ key: "automations", content: <Link {...list}>Automations</Link> }]
  const settings = (
    <Link to="." search={{}} className="max-w-64">
      <span className="truncate">{name}</span>
    </Link>
  )
  if (runs) ancestors.push({ key: "automation", content: settings })
  const test = () => automation && actions.test(automation)
  const disabled = Boolean(blocked) || actions.testing
  return (
    <Breadcrumb.Header className="gap-2">
      <div className="mr-auto flex min-w-0 items-center">
        <Breadcrumb.Root ancestorsFrom="md" ancestors={ancestors}>
          <span className="block truncate">{runs ? "Runs" : name}</span>
        </Breadcrumb.Root>
      </div>
      {changed ? actionButton("Cancel", automation ? form.cancel : toList) : null}
      <ActionButton onClick={save} pending={saving.isPending} disabled={!changed}>
        Save
      </ActionButton>
      <Tip label={blocked}>
        <span>{actionButton("Test", test, { icon: IconPlayerPlay, variant: "outline", disabled })}</span>
      </Tip>
      {automation ? <AutomationMenu actions={actions} automation={automation} editor={editor} /> : null}
    </Breadcrumb.Header>
  )
}

function Editor(props: Ready) {
  const automation = props.automation
  const actions = useAutomationActions()
  const form = useDraft(() => {
    const initialSpace = props.spaceId ?? props.search.space ?? props.spaces.at(0)?.id ?? ""
    return Automations.draftOf(automation, initialSpace, props.zone, props.search.trigger)
  })
  const { draft, changed, set } = form
  const onParser: ParserPatch = (patch) =>
    set((previous) => ({ parser: previous.parser && { ...previous.parser, ...patch(previous.parser) } }))
  const name = Automations.nameOrDefault(draft.name)
  const blocker = useBlocker({
    shouldBlockFn: (move) => changed && move.current.pathname !== move.next.pathname,
    enableBeforeUnload: changed,
    withResolver: true,
  })
  const runs = props.search.tab === "runs" && automation !== undefined
  const history =
    automation &&
    !runs &&
    actionButton("Run history", () => props.onSearch({ tab: "runs" }), {
      icon: IconHistory,
      className: "text-muted-foreground",
    })
  const preset = draft.trigger?.preset
  const view = { search: props.search, onSearch: props.onSearch, onParser: preset ? undefined : onParser }
  const active = (
    // oxlint-disable-next-line jsx-a11y/label-has-associated-control -- the label wraps a Base UI Switch, which renders a button
    <label data-property="active" className="flex items-center gap-2 text-sm text-muted-foreground">
      Active
      <Switch
        checked={draft.active}
        disabled={automation?.webhook && !Automations.canSwitch(automation)}
        onCheckedChange={(active) => set({ active })}
      />
    </label>
  )
  return (
    <div className="flex min-h-0 w-full flex-1 flex-col">
      <EditorHeader {...props} form={form} name={name} runs={runs} actions={actions} />
      <div className={TaskLayout.scroller}>
        <div className={TaskLayout.body}>
          <div data-slot="detail-main" className={TaskLayout.automation.article}>
            <Input
              {...textInput("Name", draft.name, (name) => set({ name }))}
              readOnly={Boolean(preset)}
              data-detail-title=""
              placeholder="Untitled"
              className="h-auto min-w-0 flex-1 border-0 bg-transparent px-0 text-xl font-medium shadow-none focus-visible:ring-0 max-md:basis-full md:text-xl dark:bg-transparent"
            />
            {runs ? (
              <RunHistory {...view} automation={automation} />
            ) : (
              <Settings zone={props.zone} draft={draft} onChange={set} automation={automation} onParser={onParser} />
            )}
          </div>
          <aside aria-label="Automation properties" data-slot="detail-aside" className={TaskLayout.automation.aside}>
            <section className="flex flex-col gap-px">
              <h2 className={TaskLayout.sectionTitle}>Properties</h2>
              {active}
              <WorkingIn
                spaces={props.spaces}
                spaceId={draft.spaceId}
                disabled={automation !== undefined}
                label={null}
                className="-ml-1"
                onChange={(spaceId) => set({ spaceId, agent: Webhooks.defaultAgent })}
              />
              {history}
            </section>
          </aside>
        </div>
      </div>
      {blocker.status === "blocked" ? (
        <ConfirmDialog
          open
          onOpenChange={(next) => !next && blocker.reset()}
          confirmation={{
            title: "Discard your changes?",
            description: `${name} has changes you haven’t saved.`,
            action: "Discard",
            cancel: "Keep editing",
          }}
          onConfirm={blocker.proceed}
        />
      ) : null}
    </div>
  )
}

// oxlint-disable-next-line ren/no-comments -- Creates an automation, or edits one found in its space by its address.
export function AutomationEditor(props: EditorProps) {
  const spaces = useSpaces().joined
  const zone = TimeZone.useForNewSchedules()
  if (!zone) return <DetailSkeleton resource="automation" />
  if (props.slug !== Automations.newSlug && props.spaceId)
    return <SavedEditor {...props} spaceId={props.spaceId} zone={zone} spaces={spaces} />
  return <Editor {...props} zone={zone} spaces={spaces} />
}

function SavedEditor(props: Ready & { spaceId: string }) {
  const found = useAutomation(props.spaceId, props.slug)
  if (found.loading) return <DetailSkeleton resource="automation" />
  if (!found.automation)
    return found.failed ? (
      <EmptyState title="Couldn’t load the automation">Reload the page to try again.</EmptyState>
    ) : (
      <RouteNotFound />
    )
  return <Editor {...props} key={found.automation.source.id} automation={found.automation} />
}

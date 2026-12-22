import { useState } from "react"
import { Shell } from "@ren/schema/shell"
import { reportFailure } from "../../lib/errors.js"
import { useAtomValue } from "@effect/atom-react"
import { ChatState, Composer, ModelChoice, Family, TimelineDetail, ToolDisplay, ToolState } from "@ren/chat"
import { ChatReact } from "@ren/chat/react"
import { Session } from "@ren/schema/session"
import type { SessionMessage } from "@ren/schema/session/message"
import { DateTime, Predicate, Struct } from "effect"
import { AsyncResult } from "effect/reactivity"
import { SessionModel } from "@ren/schema/session/model"
import { ChatPreferences } from "../../lib/chat-preferences.js"
import { Platform } from "../../platform/platform.js"
import { useMe } from "../../lib/use-me.js"
import { subscription, paidByRen, useModelAccess, useModels } from "../../lib/use-models.js"
import type { Drafts } from "../../lib/drafts.js"

export function useComposerModels(spaceId: string | undefined, live?: ReturnType<typeof ChatReact.useModels>) {
  const [open, setOpen] = useState(false)
  const [warning, setWarning] = useState<{ choice: SessionModel.Choice; resolve: (send: boolean) => void }>()
  const storage = Platform.usePlatform().storage
  const userId = useMe().user.id
  const catalog = useModels(spaceId)
  const entries = live && AsyncResult.getOrElse(live, () => undefined)
  const free = new Set(catalog.models.filter((choice) => choice.free).map(SessionModel.key))
  const models =
    entries?.map((choice) => (free.has(SessionModel.key(choice)) ? Struct.assign(choice, { free: true }) : choice)) ??
    catalog.models
  const access = useModelAccess(models)
  const seat = access.available.find(subscription)
  const fallback = ModelChoice.pick(access.available, [catalog.fallback, seat && ModelChoice.choose(seat, undefined)])
  const choose = () => {
    setOpen(true)
    void access.refresh()
  }
  return {
    models,
    choose,
    allow: async (ref: Composer.Draft["model"]) => {
      const selected = ref ?? fallback
      const current = await access.refresh(ModelChoice.find(models, selected))
      const choice = ModelChoice.find(current.available, selected)
      const variant = selected?.variant
      if (!choice || (variant && variant !== "default" && !choice.variants.some((item) => item.id === variant))) {
        setOpen(true)
        return false
      }
      if (!paidByRen(choice) || !current.subscribed || ChatPreferences.skipCreditWarning(userId).read(storage))
        return true
      if (warning) return false
      const pending = Promise.withResolvers<boolean>()
      setWarning({ choice, resolve: pending.resolve })
      return pending.promise
    },
    picker: (store: ReturnType<typeof Drafts.useStore>, draft: Composer.Draft, current?: Composer.Draft["model"]) => ({
      access,
      loading: catalog.loading,
      error: catalog.error,
      value: draft.model ?? current ?? fallback,
      onChange: store.chooseModel,
      open,
      onOpenChange: setOpen,
      warning: warning && {
        name: warning.choice.name,
        answer: async (result: { send: boolean; remember?: boolean }) => {
          setWarning(undefined)
          if (!result.send) return warning.resolve(false)
          const allowed = Boolean(ModelChoice.find((await access.refresh(warning.choice)).available, warning.choice))
          if (!allowed) setOpen(true)
          if (allowed && result.remember) ChatPreferences.skipCreditWarning(userId).write(storage, true)
          warning.resolve(allowed)
        },
      },
    }),
  }
}

export const withUploadChat = (
  draft: Composer.Draft,
  sessionId: Session.ID,
  spaceId: string | undefined,
  source: Pick<Composer.Draft, "files"> = draft,
) => (source.files?.length && spaceId && !draft.chat ? Composer.withChat(draft, { sessionId, spaceId }) : draft)

type StopTarget = Pick<Family.Activity, "key" | "type" | "id" | "sessionID">

export function useStopWork(
  root: Session.ID,
  failures: Record<StopTarget["type"], string>,
  onInterrupted?: (id: Session.ID) => void,
) {
  const [stopping, setStopping] = useState<ReadonlySet<string>>(() => new Set())
  const interrupt = ChatReact.useAction(root, (opened, sessionID: Session.ID, shellID: Shell.ID | undefined) =>
    shellID ? opened.stopShell(sessionID, shellID) : opened.stop(sessionID),
  )
  const stop = async (item: StopTarget) => {
    if (!item.id || !item.sessionID || stopping.has(item.key)) return
    setStopping((current) => new Set([...current, item.key]))
    const sessionID = Session.ID.make(item.sessionID)
    await interrupt(sessionID, item.type === "shell" ? Shell.ID.make(item.id) : undefined).then(
      () => {
        if (item.type === "subagent") onInterrupted?.(sessionID)
      },
      (error: unknown) => {
        setStopping((current) => new Set([...current].filter((key) => key !== item.key)))
        reportFailure(failures[item.type])(error)
      },
    )
  }
  return { stopping, stop }
}

const text = (value: unknown) => (Predicate.isString(value) ? value : undefined)

const millis = DateTime.toEpochMillis

const ran = (tool: SessionMessage.Tool) => tool.time.ran ?? tool.time.created

export const customAgent = (agent: string | undefined) =>
  agent && !["general", "subagent"].includes(agent.toLowerCase()) ? Family.agentName(agent) : undefined

export const isShellNotice = (message: SessionMessage.Info): message is SessionMessage.Synthetic =>
  message.type === "synthetic" && message.metadata?.source === "shell"

export const assistantContent = (message: SessionMessage.Info) => (message.type === "assistant" ? message.content : [])

export const childSession = (id: unknown) =>
  typeof id === "string" && id.startsWith("ses_") ? Session.ID.make(id) : undefined

export const agentView = (card: Family.Subagent) => ({
  ...card,
  child: childSession(card.child),
  description: card.description ?? card.title,
  running: card.status === "running" || card.status === "delegating",
})

export const toolResult = (tool: SessionMessage.Tool) => {
  const error = ToolDisplay.error(tool)
  return {
    command: ToolDisplay.command(tool),
    content: "content" in tool.state ? tool.state.content : undefined,
    error,
    output: error ?? ToolDisplay.output(tool),
  }
}

export function useWork(root: Session.ID) {
  const state = AsyncResult.getOrElse(useAtomValue(ChatReact.useAtoms().state(root)), () => ChatState.empty)
  const reports = new Map<string, SessionMessage.Synthetic>()
  const exits = new Map<string, SessionMessage.Synthetic>()
  const tools = ChatState.messages(state, root).flatMap((message) => {
    if (message.type !== "synthetic") return assistantContent(message).filter((part) => part.type === "tool")
    const meta = message.metadata
    if (meta?.source === "subagent" && meta.childID) reports.set(meta.childID, message)
    if (meta?.source === "shell") {
      if (meta.shellID !== undefined) exits.set(meta.shellID, message)
      if (meta.jobID !== undefined) exits.set(meta.jobID, message)
    }
    return []
  })
  const progress = (card: ReturnType<typeof agentView>, completed: DateTime.Utc | undefined) => {
    const report = card.child ? reports.get(card.child) : undefined
    const running = card.running || (card.background && !report)
    const end = report?.time.created ?? completed
    return {
      status: report?.metadata?.state === "error" ? ("failed" as const) : card.status,
      running,
      ended: !running && end ? millis(end) : undefined,
    }
  }
  const subagents = tools
    .filter((tool) => TimelineDetail.category(tool) === "subagents")
    .map((tool) => {
      const card = agentView(Family.subagent(state, root, tool))
      const child = card.child
      const time = child ? state.info[child]?.time : undefined
      const { status, running, ended } = progress(card, time?.idle ?? time?.updated ?? tool.time.completed)
      return {
        status,
        running,
        ended,
        agent: card.title,
        child,
        description: card.description,
        needsInput: card.needsInput,
        activity: card.activity,
        type: "subagent" as const,
        key: tool.id,
        tool: tool.id,
        id: child,
        sessionID: child,
        started: millis(time?.created ?? ran(tool)),
      }
    })
  const backgrounded = tools
    .filter((tool) => tool.name === "shell" && ToolState.backgrounded(tool))
    .map((tool) => ({ tool, id: text(ToolState.metadata(tool).shellID) ?? tool.id }))
  const shellTools = new Map(backgrounded.map(({ tool, id }) => [id, tool.id]))
  const shell = (
    task: Pick<Family.Task, "id" | "label" | "sessionID" | "started">,
    tool: string | undefined,
    exit?: SessionMessage.Synthetic,
  ) => ({
    type: "shell" as const,
    key: (exit && tool) ?? task.id,
    tool,
    id: task.id,
    sessionID: task.sessionID,
    started: task.started,
    command: task.label,
    running: !exit,
    ended: exit && millis(exit.time.created),
    report: exit?.metadata,
  })
  const live = Family.background(state, root)
    .tasks.filter((task) => task.type === "shell" && task.id)
    .map((task) => shell(task, shellTools.get(task.id)))
  const active = new Set(live.map((run) => run.id))
  const finished = backgrounded.flatMap(({ tool, id }) => {
    const exit = exits.get(id) ?? exits.get(tool.id)
    if (!exit || active.has(id)) return []
    const label = text(ToolState.input(tool).command) ?? id
    return shell({ id, label, sessionID: root, started: millis(ran(tool)) }, tool.id, exit)
  })
  return [...subagents, ...live, ...finished].toSorted((a, b) => {
    if (a.running || b.running) return Number(b.running) - Number(a.running)
    return b.started - a.started
  })
}

export type Run = ReturnType<typeof useWork>[number]

export function notificationsOf(state: ChatState.State, root: Session.ID) {
  const family = Family.tree(state, root)
  const last = ChatState.messages(state, root).at(-1)
  const permissions = family.flatMap((sessionID) =>
    (state.permissions[sessionID] ?? []).map(({ id }) => ({ kind: "permissions" as const, id, sessionID })),
  )
  const questions = family.flatMap((sessionID) =>
    (state.forms[sessionID] ?? [])
      .filter((form) => form.kind === "question" || form.kind === "websearch.provider")
      .map(({ id }) => ({ kind: "questions" as const, id, sessionID })),
  )
  return {
    delegated: family.some((id) => id !== root && ChatState.activity(state, id) === "running"),
    outcome:
      last?.type === "idle" && last.outcome !== "interrupted"
        ? { id: last.id, failed: last.outcome === "failed" }
        : undefined,
    requests: [...permissions, ...questions],
  }
}

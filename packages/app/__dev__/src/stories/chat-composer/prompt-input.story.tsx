import { useState } from "react"
import { Composer } from "@ren/chat"
import { Session } from "@ren/schema/session"
import { SessionMessage } from "@ren/schema/session/message"
import type { SessionModel } from "@ren/schema/session/model"
import { ModelPicker, pickModel } from "../../../../src/components/model-picker.js"
import { WorkingIn } from "../../../../src/components/working-in.js"
import { PromptInput, type PromptInputBoot } from "../../../../src/features/session/prompt-input.js"
import { QueuedMessages } from "../../../../src/features/session/queued-messages.js"
import { useMentionSuggestions } from "../../../../src/features/session/use-composer-suggestions.js"
import { useModels } from "../../../../src/lib/use-models.js"
import { useShellHistory } from "../../../../src/lib/use-shell-history.js"
import { useSpaces } from "../../../../src/lib/use-spaces.js"
import { fail, pending, recorded, type MockRequest } from "../../kit/mock/fetch.js"
import { shape, text } from "../../kit/samples.js"
import { control, story, type Ctx } from "../../kit/story.js"
import { holdToast } from "../tasks/task-shape.js"
import {
  attachFiles,
  dragFiles,
  ids,
  keys,
  pastedLog,
  quoteSamples,
  repositoryListing,
  typeInComposer,
} from "./composer-shape.js"

interface Profiles {
  readonly profiles: ReadonlyArray<{
    readonly appId: string
    readonly items: ReadonlyArray<{ readonly status: string }>
  }>
}

const driveFiles: ReadonlyArray<SessionMessage.DriveFile> = [
  { path: "planning/q1-roadmap.md", name: "q1-roadmap.md", mime: "text/markdown", size: 959 },
  { path: "metrics/weekly-growth.csv", name: "weekly-growth.csv", mime: "text/csv", size: 18_342 },
  { path: "contracts/acme-msa-2026.pdf", name: "acme-msa-2026.pdf", mime: "application/pdf", size: 1_482_113 },
]

const followUps = [
  "Also add a test for titles that are only emoji",
  "Then open a draft pull request",
  "Ping Priya when it is ready",
]

function draftOf(ctx: Ctx): Composer.Draft {
  const message = ctx.text("message")
  const base = ctx.on("shell") && ctx.is("placement", "chat") ? Composer.emptyShell : Composer.empty
  const withText = Composer.withText(base, ctx.on("shell") ? ctx.text("command") : message)
  const withFiles = Array.from({ length: ctx.number("files") }, (_unused, index) => {
    const file = driveFiles[index % driveFiles.length]!
    const round = Math.floor(index / driveFiles.length)
    return round === 0 ? file : { ...file, name: `${round}-${file.name}`, path: `${file.path}.${round}` }
  }).reduce(Composer.withFile, withText)
  const withQuotes = Array.from({ length: ctx.number("quotes") }, (_unused, index) => ({
    id: `quote-${index}`,
    text: index === 0 ? ctx.text("quote") : quoteSamples[index % quoteSamples.length]!,
  })).reduce(Composer.withQuote, withFiles)
  return Array.from({ length: ctx.number("pasted") }, (_unused, index) => ({
    id: SessionMessage.ID.make(`msg_01M8PASTE${String(index).padStart(16, "0")}`),
    text: index === 0 ? pastedLog : pastedLog.split("\n").slice(0, 4).join("\n"),
  })).reduce(Composer.addPasted, withQuotes)
}

function bootOf(ctx: Ctx, retryAt: number): PromptInputBoot | undefined {
  const connection = ctx.get("connection")
  if (connection === "reconnecting") return { _tag: "Reconnecting" }
  if (connection === "waiting") return { _tag: "Waiting", retryAt }
  if (connection === "failed") return { _tag: "Failed", reason: ctx.text("reason") }
  if (connection === "stopped") return { _tag: "Stopped" }
  if (connection === "starting") return { _tag: "Starting", phase: "machine" }
  return undefined
}

function Composed(props: { ctx: Ctx }) {
  const ctx = props.ctx
  const home = ctx.is("placement", "home")
  const spaceId = ctx.is("space", "none") ? undefined : ids.engineering
  const [draft, setDraft] = useState(() => draftOf(ctx))
  const [retryAt] = useState(() => Date.now() + 12_000)
  const [picking, setPicking] = useState(false)
  const [apps, setApps] = useState(false)
  const [chosen, setChosen] = useState<SessionModel.Ref>()
  const [space, setSpace] = useState(spaceId)
  const models = useModels(ids.modelsChat, spaceId)
  const suggest = useMentionSuggestions(spaceId, draft).suggest
  const history = useShellHistory()
  const spaces = useSpaces().joined
  const sessionId = Session.ID.make(ids.chat)
  const modelShown = ctx.is("model", "hidden") ? null : (
    <ModelPicker
      models={ctx.is("model", "loading") ? [] : models.models}
      value={pickModel(models.models, [chosen, models.fallback])}
      loading={ctx.is("model", "loading") || models.loading}
      disabled={ctx.is("activity", "sending")}
      onChange={setChosen}
      open={picking}
      onOpenChange={setPicking}
    />
  )
  return (
    <PromptInput
      placement={home ? "home" : "chat"}
      spaceId={spaceId}
      value={draft}
      onChange={setDraft}
      onSubmit={() => setDraft(Composer.empty)}
      onChooseModel={() => setPicking(true)}
      model={modelShown}
      boot={bootOf(ctx, retryAt)}
      preparing={ctx.is("connection", "starting")}
      onRetry={() => undefined}
      onRetryNow={() => undefined}
      running={ctx.is("activity", "running")}
      onStop={() => undefined}
      sending={ctx.is("activity", "sending")}
      suggest={suggest}
      history={home ? undefined : history}
      files={{ sessionId, spaceId, update: (change) => setDraft(change) }}
      header={
        home ? (
          <WorkingIn spaces={spaces} spaceId={space} disabled={ctx.is("activity", "sending")} onChange={setSpace} />
        ) : undefined
      }
      queue={
        home ? undefined : (
          <QueuedMessages
            items={Array.from({ length: ctx.number("queued") }, (_unused, index) => ({
              id: SessionMessage.ID.make(`msg_01M8QUEUE${String(index).padStart(16, "0")}`),
              text: followUps[index % followUps.length]!,
              attachments: 0,
            }))}
            onRemove={() => undefined}
            onSendNow={() => undefined}
          />
        )
      }
      apps={home ? undefined : { open: apps, onOpenChange: setApps }}
      alternative={home ? "Start the chat in the background" : undefined}
    />
  )
}

const opens = [
  { value: "rest", label: "At rest" },
  { value: "add", label: "+ menu open" },
  { value: "apps", label: "Apps popover open" },
  { value: "connect", label: "Connect an app (from the apps popover)" },
  { value: "addApps", label: "Add apps dialog" },
  { value: "repositories", label: "Repositories dialog (+ › Repositories)" },
  { value: "mention", label: "Mention menu (typed @)" },
  { value: "mentionTasks", label: "Mention menu: Tasks category" },
  { value: "mentionNone", label: "Mention menu: nothing matches" },
  { value: "mentionSearching", label: "Mention menu: searching tasks" },
  { value: "mentionPicked", label: "A task mentioned (highlighted in the text)" },
  { value: "model", label: "Model picker open" },
  { value: "sendOptions", label: "Send options menu (home)" },
  { value: "details", label: "Startup error details (failed connection)" },
  { value: "uploading", label: "A file uploading" },
  { value: "uploadFailed", label: "A file upload failed" },
  { value: "uploadWait", label: "Send while a file uploads (toast)" },
  { value: "drop", label: "Dragging files over the page" },
] as const

export default story({
  title: "Composer",
  section: "Chat",
  description:
    "The message box at the bottom of a chat and in the middle of New chat: attachments, quotes and pasted text above the text, @ mentions, the + menu (upload, apps, repositories), the space's apps, the model picker and Send (or Stop, Run, the background send pill). The draft is local; the apps come from GET /spaces/:id/profiles, the models from GET /sessions/:id/models, mentions from the mention sources.",
  source: ["packages/app/src/features/session/prompt-input.tsx"],
  dropped:
    "Account: the composer reads no role (who may add an app or repository is decided in those dialogs). Slash commands: they come from a live chat's brain and client commands, only in the Chat page. Mention send with a managed app that is not yet in the space (adds it, then sends): needs a managed app in the catalog, not in the recording. History recall (↑) is keyboard-only and draws nothing new.",
  width: 760,
  controls: {
    placement: control.select(
      "Placement",
      [
        { value: "chat", label: "Chat (bottom of a chat)" },
        { value: "home", label: "Home (New chat: space header, send pill)" },
      ],
      "chat",
    ),
    space: control.select(
      "Space",
      [
        { value: "engineering", label: "In a space (apps and repositories)" },
        { value: "none", label: "No space (upload only)" },
      ],
      "engineering",
    ),
    connection: control.data(
      [
        { value: "ready", label: "Connected" },
        { value: "starting", label: "Starting (send spins, input waits)" },
        { value: "reconnecting", label: "Reconnecting" },
        { value: "waiting", label: "Reconnect countdown (Try now)" },
        { value: "failed", label: "Couldn’t start this chat (Details, Retry)" },
        { value: "stopped", label: "Space shut down (Retry)" },
      ],
      "ready",
      {
        label: "Connection",
        help: "The status line shows only while the message is empty; typing hides it.",
        when: { placement: ["chat"] },
      },
    ),
    activity: control.state(
      [
        { value: "idle", label: "Idle" },
        { value: "running", label: "Ren is working (Stop when empty)" },
        { value: "sending", label: "Sending (read-only, spinner)" },
      ],
      "idle",
      { label: "Activity" },
    ),
    shell: control.boolean("Shell mode (!)", false, { when: { placement: ["chat"] } }),
    model: control.select(
      "Model picker",
      [
        { value: "shown", label: "Models loaded" },
        { value: "loading", label: "Models loading" },
        { value: "hidden", label: "No model choice (agent fixes it)" },
      ],
      "shown",
    ),
    apps: control.quantity("Apps in the space", 6, [0, 1, 6], { group: "Feature", when: { space: ["engineering"] } }),
    expired: control.boolean("One app's sign-in expired", false, {
      group: "Feature",
      when: { space: ["engineering"] },
    }),
    state: control.state(opens, "rest"),
    files: control.quantity("Attached drive files", 0, [0, 1, 3, 10]),
    quotes: control.quantity("Quotes", 0, [0, 1, 3]),
    pasted: control.quantity("Pasted blocks", 0, [0, 1, 3]),
    queued: control.quantity("Queued messages", 0, [0, 1, 4], { when: { placement: ["chat"] } }),
    message: control.text("Message", "", { multiline: true }),
    command: control.text("Shell command", "git status --short", { when: { shell: [true] } }),
    quote: control.text("First quote", quoteSamples[0]),
    reason: control.text(
      "Startup error",
      "machine: image pull failed: registry.example.com/ren/brain:2026.11.27 not found (manifest unknown)",
      { when: { connection: ["failed"] } },
    ),
  },
  presets: [
    { label: "Typed message", values: { message: "Retry the webhook deliveries that failed last night" } },
    { label: "Ren is working, empty: Stop", values: { activity: "running" } },
    { label: "Ren is working, typed: queue", values: { activity: "running", message: "Also add a test", queued: 2 } },
    { label: "Everything attached", values: { files: 3, quotes: 2, pasted: 2, message: "Compare these" } },
    { label: "Home, send pill", values: { placement: "home", message: "Draft the Q1 roadmap" } },
    { label: "Shell mode", values: { shell: true } },
    { label: "Long message (grows, then scrolls)", values: { message: text.paragraph.repeat(3) } },
    {
      label: "Unbreakable message, narrow",
      values: { message: text.url, files: 3 },
      width: 360,
      note: "The model chip collapses to “/ C…” (vendor and name shrink to nothing, the stray / stays) while “6 apps” keeps its width. The model chip is the Model picker's.",
    },
    { label: "Right-to-left message", values: { message: shape.rtl } },
    { label: "Long startup error", values: { connection: "failed", state: "details", reason: text.paragraph } },
  ],
  api: (ctx) => ({
    [keys.profiles]: async () => {
      const body = await recorded<Profiles>(keys.profiles)
      const profiles = body.profiles
        .slice(0, ctx.number("apps"))
        .map((profile, index) =>
          index === 0 && ctx.on("expired")
            ? { ...profile, items: profile.items.map((item) => ({ ...item, status: "reconnect" })) }
            : profile,
        )
      return { ...body, profiles }
    },
    ...(ctx.is("state", "uploading", "uploadWait") ? { "POST /drive/uploads": pending } : {}),
    ...(ctx.is("state", "uploadFailed")
      ? { "POST /drive/uploads": () => fail("TooLargeError", "The space’s drive is full.") }
      : {}),
    "GET /repositories": repositoryListing,
    ...(ctx.is("state", "mentionSearching")
      ? {
          "GET /tasks": (request: MockRequest) =>
            request.query.get("search") ? pending : recorded(`GET /tasks?${request.query.toString()}`),
        }
      : {}),
    ...(ctx.is("model", "loading") ? { "GET /sessions/:id/models": pending } : {}),
  }),
  render: (ctx) => <Composed ctx={ctx} />,
  play: async (ctx, play) => {
    const state = ctx.get("state")
    if (state === "rest") return
    await play.find("[data-slot=composer] textarea", 8000)
    if (state === "drop") return dragFiles(play)
    if (state === "uploading" || state === "uploadFailed") return attachFiles(play, ["q3-metrics.csv"])
    if (state === "uploadWait") {
      await attachFiles(play, ["q3-metrics.csv"])
      await typeInComposer(play, ctx.text("message") ? "" : "Summarise this")
      await play.press("Enter")
      await holdToast(play)
      return
    }
    if (state === "mentionPicked") {
      await typeInComposer(play, "Close @tasks:")
      await play.find("[data-slot=composer] [cmdk-item]", 6000)
      await play.press("Enter")
      await typeInComposer(play, " once the fix ships")
      return
    }
    if (state === "mentionSearching") {
      await typeInComposer(play, "@tasks:")
      await play.find("[data-slot=composer] [cmdk-item]", 6000)
      await typeInComposer(play, "webhook")
      await play.wait(500)
      return
    }
    if (state === "mention" || state === "mentionTasks" || state === "mentionNone") {
      await typeInComposer(play, state === "mentionTasks" ? "@tasks:" : state === "mentionNone" ? "@zzqqxx" : "@")
      await play.wait(400)
      return
    }
    if (state === "details") {
      if (!ctx.is("connection", "failed")) return
      return play.click("text=Details")
    }
    if (state === "sendOptions") {
      if (!ctx.is("placement", "home")) return
      if (!ctx.text("message")) await typeInComposer(play, "Draft the Q1 roadmap")
      return play.click('[aria-label="Send options"]')
    }
    if (state === "model") {
      if (ctx.is("model", "hidden")) return
      return play.click('[data-composer-part=model][aria-haspopup="dialog"]')
    }
    if (state === "apps" || state === "connect") {
      if (ctx.is("space", "none") || ctx.number("apps") === 0) return
      await play.click("[data-composer-part=apps]")
      if (state === "apps") return
      await play.wait(300)
      await play.click("text=Connect")
      await play.find("[role=dialog]", 6000)
      return
    }
    await play.click("[data-composer-part=add]")
    if (state === "add") return
    await play.wait(300)
    if (state === "addApps") {
      if (ctx.is("space", "none")) return
      await play.click("text=Apps")
      return
    }
    if (state === "repositories") {
      if (ctx.is("space", "none")) return
      await play.click("text=Repositories")
      await play.find("[role=dialog]", 6000)
    }
  },
})

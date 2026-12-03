import { useState, type ReactNode } from "react"
import { Cause } from "effect"
import { Atom, AsyncResult } from "effect/reactivity"
import { ChatReact } from "@ren/chat/react"
import type { SessionInfo } from "@ren/schema/session/info"
import { ActivityTab } from "../../../../src/features/session/workspace-activity.js"
import { BrowserFixture, browserState } from "./browser-fixture.js"
import { ChangesTab } from "../../../../src/features/session/workspace-changes.js"
import { FilesTab } from "../../../../src/features/session/workspace-files.js"
import { TerminalTab } from "../../../../src/features/session/workspace-terminal.js"
import { WorkspaceImage } from "../../../../src/features/session/workspace-image.js"
import { WorkspacePanel } from "../../../../src/features/session/workspace-panel.js"
import { control, story, type Ctx } from "../../kit/story.js"
import { chats, screenshot, useChatMessages, viewOf } from "../chat-transcript/chat.js"

const root = viewOf(chats.slugify.id).root
const at = `/sessions/${root}`
const section = "Chat"
const folder = "packages/app/src/features/session/"
const noop = () => undefined
const paths = ["README.md", "src/", "src/checks.ts", "release-notes.md"]
const projects = {
  list: [{ path: "", branch: "release-review" }],
  current: "",
  choose: noop,
  reveal: noop,
  refresh: noop,
}
const patch =
  "diff --git a/src/checks.ts b/src/checks.ts\n--- a/src/checks.ts\n+++ b/src/checks.ts\n@@ -1 +1 @@\n-export const checks = 2\n+export const checks = 3\n"
const listing = (ctx: Ctx, path: string) => ({
  entries: ctx.is("data", "empty")
    ? []
    : paths
        .filter((p) => (path ? p.startsWith(path) && p !== path : !p.slice(0, -1).includes("/")))
        .map((p) => ({ path: p, type: p.endsWith("/") ? ("directory" as const) : ("file" as const) })),
  cursor: null,
  actions: [],
})
function Fixture({ ctx, children }: { ctx: Ctx; children: ReactNode }) {
  const base = ChatReact.useAtoms()
  const [atoms] = useState(() => {
    const result = <T,>(value: T) =>
      ctx.is("data", "loading")
        ? AsyncResult.initial<T>()
        : ctx.is("data", "failed")
          ? AsyncResult.failure(Cause.die(new Error("Workspace did not respond.")))
          : AsyncResult.success(value)
    const entry = (path: string) => ({
      path,
      mime: path.endsWith(".jpg") && !ctx.is("data", "not-image") ? "image/jpeg" : "text/markdown",
      encoding: path.endsWith(".jpg") && !ctx.is("data", "not-image") ? ("base64" as const) : ("utf8" as const),
      content: path.endsWith(".jpg")
        ? screenshot
        : ctx.text("content") || "# Release notes\n\nThe new settings are ready for review.",
      size: 210,
      truncated: ctx.is("data", "truncated"),
    })
    const fixedFile = Atom.family((v: { path: string }) => Atom.make(result(entry(v.path))))
    const fixedFolder = Atom.family((v: { path: string }) => Atom.make(result(listing(ctx, v.path))))
    const diffs: ReadonlyArray<SessionInfo.FileDiff> = ctx.is("data", "empty")
      ? []
      : [{ file: "src/checks.ts", status: "modified", patch, additions: 1, deletions: 1 }]
    const vcs = Atom.make(
      result({
        ...(ctx.is("data", "no-repository") ? {} : { provider: "git" }),
        branch: { current: "release-review", default: "main" },
      }),
    )
    const vcsProjects = Atom.make(AsyncResult.success(projects.list))
    const vcsDiff = Atom.make(result(diffs))
    return {
      ...base,
      file: fixedFile,
      folder: fixedFolder,
      folders: Atom.family((v: { opened: ReadonlyArray<string> }) =>
        Atom.make(new Map(["", ...v.opened].map((p) => [p, result(listing(ctx, p))] as const))),
      ),
      files: Atom.family((v: { query: string }) =>
        Atom.make(
          AsyncResult.success(
            paths
              .filter((p) => !p.endsWith("/") && p.includes(v.query))
              .map((path) => ({ path, type: "file" as const })),
          ),
        ),
      ),
      vcs: () => vcs,
      vcsProjects: () => vcsProjects,
      vcsDiff: () => vcsDiff,
    }
  })
  return <ChatReact.Provider atoms={atoms}>{children}</ChatReact.Provider>
}
const dims = { section, width: 680, height: 550, at }
const data = control.data(["ready", "empty", "loading", "failed"])
const chatChoices = control.select("Messages", ["slugify", "terminal", "launch", "empty"])
function Activity({ ctx }: { ctx: Ctx }) {
  const messages = useChatMessages(
    ctx.is("chat", "empty") ? "slugify" : ctx.get<"slugify" | "terminal" | "launch">("chat"),
  )
  return <ActivityTab root={root} messages={ctx.is("chat", "empty") ? [] : messages} running={ctx.on("running")} />
}
export const activity = story({
  ...dims,
  title: "Workspace activity",
  source: [folder + "workspace-activity.tsx"],
  controls: {
    chat: chatChoices,
    running: control.boolean("Agent running"),
    state: control.state(["timeline", "turn-detail"]),
  },
  render: (ctx) => <Activity ctx={ctx} />,
  play: async (ctx, play) => {
    if (ctx.is("state", "turn-detail") && !ctx.is("chat", "empty")) {
      const turn = document.querySelector<HTMLElement>('[data-slot="activity-turn"]')
      if (turn) await play.click(turn)
    }
  },
})
function Files({ ctx }: { ctx: Ctx }) {
  const [expanded, setExpanded] = useState<ReadonlyArray<string>>(ctx.on("expanded") ? ["src/"] : [])
  return (
    <FilesTab
      root={root}
      messages={[]}
      file={ctx.is("state", "tree") ? undefined : { path: "README.md", preview: ctx.is("state", "preview") }}
      projects={projects}
      expansion={{ expanded, setExpanded }}
      onOpen={noop}
      onClose={noop}
      onChanges={noop}
      onMention={ctx.on("mention") ? noop : undefined}
      onTerminal={noop}
    />
  )
}
export const files = story({
  ...dims,
  title: "Workspace file browser",
  source: [folder + "workspace-files.tsx"],
  controls: {
    data,
    state: control.state(["tree", "preview", "pinned"]),
    expanded: control.boolean("Directory expanded"),
    mention: control.boolean("Mention in chat", true),
    content: control.text("File content", "# Release notes\n\nThe rollout checklist is ready.", { multiline: true }),
  },
  render: (ctx) => (
    <Fixture key={JSON.stringify(ctx.values)} ctx={ctx}>
      <Files ctx={ctx} />
    </Fixture>
  ),
})
export const changes = story({
  ...dims,
  title: "Workspace changes",
  source: [folder + "workspace-changes.tsx"],
  controls: {
    data: control.data(["ready", "empty", "loading", "failed", "no-repository"]),
    style: control.select("Diff layout", ["unified", "split"]),
    wrap: control.boolean("Wrap lines", true),
  },
  storage: (ctx) => ({ "chat.diff-style.v1": ctx.get("style"), "chat.diff-wrap.v1": ctx.on("wrap") }),
  render: (ctx) => (
    <Fixture ctx={ctx}>
      <ChangesTab root={root} messages={[]} projects={projects} request={undefined} onOpenFile={noop} />
    </Fixture>
  ),
})
export const image = story({
  ...dims,
  title: "Workspace image",
  source: [folder + "workspace-image.tsx"],
  controls: {
    data: control.data(["ready", "loading", "failed", "truncated", "not-image"]),
    inline: control.boolean("Inline"),
    name: control.text("File name", "review.jpg"),
    alt: control.text("Alternative text", "Release review preview"),
    state: control.state(["preview", "expanded"]),
  },
  render: (ctx) => (
    <Fixture key={JSON.stringify(ctx.values)} ctx={ctx}>
      <WorkspaceImage root={root} path={ctx.text("name")} alt={ctx.text("alt")} inline={ctx.on("inline")} />
    </Fixture>
  ),
  play: async (ctx, play) => {
    if (
      ctx.is("state", "expanded") &&
      ctx.is("data", "ready") &&
      !ctx.on("inline") &&
      ctx.text("name").endsWith(".jpg")
    )
      await play.click('[data-slot="image-trigger"]')
  },
})
export const terminal = story({
  ...dims,
  title: "Workspace terminal",
  source: [folder + "workspace-terminal.tsx"],
  description: "The real terminal, with no live shell execution. Its initial folder is configurable.",
  controls: { directory: control.select("Folder", ["root", "src", "docs"]) },
  render: (ctx) => (
    <TerminalTab
      root={root}
      focus={undefined}
      folder={ctx.is("directory", "root") ? undefined : ctx.get("directory")}
    />
  ),
})
export const browser = story({
  ...dims,
  title: "Workspace browser",
  source: [folder + "workspace-streams.tsx"],
  description:
    "The real browser tab, with a local watch stream and a local frame that speaks the live-view protocol. No remote browser or chat is contacted.",
  controls: {
    session: control.data([
      "none",
      "connecting",
      "playing",
      "paused",
      "closed",
      "watch-failed",
      "reconnected",
      "kernel-failed",
      "retry",
    ]),
    interaction: control.state(
      [
        "view",
        "editing-address",
        "navigated",
        "went-back",
        "went-forward",
        "navigation-failed",
        "awaiting-control",
        "has-control",
        "gave-back",
        "stop-failed",
      ],
      "view",
      { when: { session: ["playing"] } },
    ),
    running: control.boolean("Ren is running"),
    address: control.text("Page address", "https://docs.example.com/releases"),
  },
  render: (ctx) => <BrowserFixture ctx={ctx} root={root} />,
  play: browserState,
})
function Panel({ ctx }: { ctx: Ctx }) {
  const [max, setMax] = useState(ctx.on("maximized"))
  const tabs = ctx.is("tab", "launcher")
    ? []
    : [
        {
          id: "one",
          kind: ctx.get<"activity" | "files" | "changes" | "terminal" | "browser">("tab"),
          label: ctx.get("tab"),
        },
      ]
  return (
    <WorkspacePanel
      root={root}
      saved={{ tabs, expanded: [] }}
      request={undefined}
      messages={[]}
      browserIds={[]}
      open
      maximized={max}
      onMaximize={setMax}
      onClose={noop}
      onMention={noop}
      running={false}
    />
  )
}
export default story({
  ...dims,
  title: "Chat workspace panel",
  source: [folder + "workspace-panel.tsx"],
  controls: {
    tab: control.select("Open tab", ["launcher", "activity", "files", "changes", "terminal", "browser"]),
    maximized: control.boolean("Maximized"),
    state: control.state(["view", "add-tab-menu"]),
  },
  render: (ctx) => (
    <Fixture ctx={ctx}>
      <Panel ctx={ctx} />
    </Fixture>
  ),
  play: async (ctx, play) => {
    if (ctx.is("state", "add-tab-menu")) await play.click('[aria-label="Open a tab"]')
  },
})

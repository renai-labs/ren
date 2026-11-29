import { IconGitBranch, IconLayoutSidebarLeftCollapse } from "@tabler/icons-react"
import { useState } from "react"
import { Button } from "@ren/ui/button"
import { FileExplorer, FileTree } from "@ren/ui/file-tree"
import { shape, text } from "../../kit/samples.js"
import { control, story, type Ctx } from "../../kit/story.js"

type Status = "added" | "deleted" | "modified"

const workspace = [
  ".github/",
  ".github/workflows/",
  ".github/workflows/ci.yml",
  "docs/",
  "docs/branches.md",
  "docs/webhooks.md",
  "packages/",
  "packages/app/",
  "packages/app/package.json",
  "packages/app/src/",
  "packages/app/src/lib/",
  "packages/app/src/lib/slugify.ts",
  "packages/app/src/lib/slugify.test.ts",
  "packages/app/src/lib/webhooks.ts",
  "packages/app/src/main.tsx",
  "packages/server/",
  "packages/server/src/",
  "packages/server/src/deliveries.ts",
  "packages/server/src/retry.ts",
  "scripts/",
  "scripts/release.sh",
  "AGENTS.md",
  "README.md",
  "package.json",
  "tsconfig.json",
]

const changes: ReadonlyArray<{ path: string; status: Status }> = [
  { path: "packages/app/src/lib/slugify.ts", status: "modified" },
  { path: "packages/app/src/lib/slugify.test.ts", status: "added" },
  { path: "packages/app/src/lib/legacy-slug.ts", status: "deleted" },
  { path: "docs/branches.md", status: "modified" },
  { path: "packages/server/src/retry.ts", status: "added" },
  { path: "packages/server/src/deliveries.ts", status: "modified" },
  { path: "README.md", status: "modified" },
]

const opened = ["packages/", "packages/app/", "packages/app/src/", "packages/app/src/lib/"]

const generated = (count: number) =>
  Array.from({ length: count }, (_unused, index) => `packages/server/src/handlers/handler-${String(index + 1).padStart(3, "0")}.ts`)

function pathsOf(ctx: Ctx) {
  if (ctx.is("data", "empty")) return []
  const extra = generated(ctx.number("count"))
  const named = ctx.text("name")
  return [
    ...workspace,
    ...(extra.length > 0 ? ["packages/server/src/handlers/", ...extra] : []),
    ...(named ? [`packages/app/src/lib/${named}`] : []),
  ]
}

function MenuItem(props: { label: string; onClick: () => void }) {
  return (
    <Button variant="ghost" size="sm" role="menuitem" className="justify-start font-normal" onClick={props.onClick}>
      {props.label}
    </Button>
  )
}

function Explorer(props: { ctx: Ctx }) {
  const ctx = props.ctx
  const paths = pathsOf(ctx)
  const [selected, setSelected] = useState<string | undefined>(
    ctx.is("selected", "deep") ? "packages/app/src/lib/slugify.ts" : undefined,
  )
  return (
    <div className="flex flex-col overflow-hidden rounded-xl border bg-card" style={{ height: 520 }}>
      <FileExplorer
        paths={paths}
        opened={ctx.is("selected", "deep") || ctx.is("selected", "open") ? opened : []}
        gitStatus={ctx.on("git") ? changes.filter((change) => change.status !== "deleted") : []}
        selected={selected}
        dragType="application/x-ren-file"
        base="/home/user/workspace/"
        onSelect={setSelected}
        onPin={setSelected}
        onExpand={() => undefined}
        onCollapse={() => undefined}
        onHover={() => undefined}
        onQuery={() => undefined}
        onRefresh={() => undefined}
        header={
          ctx.on("header") ? (
            <Button variant="ghost" size="sm" className="-ml-1 max-w-full justify-start text-muted-foreground">
              <IconGitBranch data-icon="inline-start" />
              <span className="truncate">{ctx.text("project")}</span>
            </Button>
          ) : undefined
        }
        actions={
          ctx.on("actions") ? (
            <Button variant="ghost" size="icon-sm" aria-label="Hide files" className="text-muted-foreground">
              <IconLayoutSidebarLeftCollapse />
            </Button>
          ) : undefined
        }
        notice={
          ctx.is("data", "empty") ? <p className="px-3 py-1.5 text-xs text-muted-foreground">This folder is empty</p> : null
        }
        renderMenu={(item, close) => (
          <>
            {item.kind === "file" ? <MenuItem label="Open" onClick={close} /> : null}
            <MenuItem label="Copy path" onClick={close} />
            {item.kind === "file" ? <MenuItem label="Mention in prompt" onClick={close} /> : null}
            <MenuItem label="Reveal in terminal" onClick={close} />
          </>
        )}
      />
    </div>
  )
}

const shadowRow = async (path: string) => {
  const end = Date.now() + 4000
  while (Date.now() < end) {
    const hosts = [...document.querySelectorAll("[data-slot=file-tree]"), ...document.querySelectorAll("*")].filter(
      (element) => element.shadowRoot,
    )
    const row = hosts
      .map((host) => host.shadowRoot?.querySelector<HTMLElement>(`[data-item-path="${path}"]`))
      .find((found) => found)
    if (row) return row
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  throw new Error(`play: no tree row for ${path}`)
}

export default story({
  title: "File explorer",
  section: "Files and code",
  description:
    "The Files panel's tree of a chat's workspace: search, Collapse all and Refresh on top, a project header, folders that load as they open, git status dots, and a right-click menu (Open, Copy path, Mention in prompt, Reveal in terminal). The file browser feeds it from the workspace's folder listings and git diff.",
  source: ["packages/ui/src/components/file-tree.tsx"],
  dropped:
    "Account: everyone with the chat sees the same tree. Loading and failed listings are drawn by the file browser around the tree (WorkspacePending), not by it. Dragging a file into the composer needs a real pointer drag.",
  width: 320,
  controls: {
    state: control.state(
      [
        { value: "rest", label: "At rest" },
        { value: "search", label: "Searching (“slug”)" },
        { value: "noMatch", label: "Search that matches nothing" },
        {
          value: "menuFile",
          label: "Right-click menu on a file",
        },
        { value: "menuFolder", label: "Right-click menu on a folder" },
        { value: "collapsed", label: "Collapse all pressed" },
      ],
      "rest",
    ),
    data: control.data(
      [
        { value: "loaded", label: "Loaded" },
        { value: "empty", label: "Empty workspace (notice)" },
      ],
      "loaded",
    ),
    selected: control.select(
      "Open file",
      [
        { value: "deep", label: "A file deep in a folder (folders open)" },
        { value: "open", label: "Folders open, nothing selected" },
        { value: "none", label: "Nothing open (folders closed)" },
      ],
      "deep",
    ),
    git: control.boolean("Git status (changed files)", true),
    header: control.boolean("Project header", true),
    actions: control.boolean("Actions on the right", true),
    count: control.quantity("Extra files in one folder", 0, [0, 12, 500]),
    project: control.text("Project", "renai-labs/ren", { when: { header: [true] } }),
    name: control.text("Extra file name", "", { help: "Adds packages/app/src/lib/<name>." }),
  },
  presets: [
    { label: "500 files in a folder", values: { count: 500, selected: "open" } },
    { label: "Unbreakable file name", values: { name: `${text.unbreakable}.ts` }, width: 260 },
    { label: "Long project name, narrow", values: { project: text.sentences }, width: 240 },
    { label: "Right-to-left file name", values: { name: `${shape.rtl}.md` } },
  ],
  render: (ctx) => <Explorer key={JSON.stringify(ctx.values)} ctx={ctx} />,
  play: async (ctx, play) => {
    const state = ctx.get("state")
    if (state === "rest" || ctx.is("data", "empty")) return
    if (state === "search" || state === "noMatch") {
      await play.click('[aria-label="Search files"]')
      await play.type(state === "search" ? "slug" : "kubernetes", 'input[aria-label="Search files"]')
      return
    }
    if (state === "collapsed") return play.click('[aria-label="Collapse all"]')
    const row = await shadowRow(state === "menuFile" ? "packages/app/src/lib/slugify.ts" : "docs/")
    const box = row.getBoundingClientRect()
    row.dispatchEvent(
      new MouseEvent("contextmenu", {
        bubbles: true,
        composed: true,
        cancelable: true,
        button: 2,
        clientX: box.left + 20,
        clientY: box.top + box.height / 2,
      }),
    )
    await play.wait(200)
  },
})

function Changed(props: { ctx: Ctx }) {
  const ctx = props.ctx
  const files = Array.from({ length: ctx.number("count") }, (_unused, index) => {
    const change = changes[index % changes.length]!
    const round = Math.floor(index / changes.length)
    const path = index === 0 && ctx.text("name") ? `packages/app/src/lib/${ctx.text("name")}` : round === 0 ? change.path : change.path.replace(/(\.\w+)$/u, `-${round + 1}$1`)
    return { path, status: change.status }
  })
  const [selected, setSelected] = useState<string | undefined>(ctx.on("selected") ? files[0]?.path : undefined)
  return (
    <div className="flex flex-col overflow-hidden rounded-xl border bg-card" style={{ height: 420 }}>
      <div className="flex h-9 shrink-0 items-center gap-2 px-3 text-xs text-muted-foreground tabular-nums">
        {files.length === 1 ? "1 file" : `${files.length} files`}
      </div>
      <div className="min-h-0 flex-1">
        <FileTree files={files} selected={selected} onSelect={setSelected} />
      </div>
    </div>
  )
}

export const Changes = story({
  title: "Changed files tree",
  section: "Files and code",
  description:
    "The Changes panel's sidebar: every file the chat changed, in folders, with an added, modified or deleted mark; a click scrolls the diff list to that file. The files come from the workspace's git diff (workspace-changes).",
  source: ["packages/ui/src/components/file-tree.tsx"],
  dropped:
    "Data and Account: the panel passes the files and shows No changes itself when there are none. The tree shows only from 576px of panel width (@xl); here it is shown alone.",
  width: 208,
  controls: {
    selected: control.boolean("A file is selected", true),
    count: control.quantity("Changed files", 7, [1, 7, 60]),
    name: control.text("First file's name", ""),
  },
  presets: [
    { label: "60 files", values: { count: 60 } },
    { label: "Unbreakable name", values: { name: `${text.unbreakable}.ts` } },
    { label: "Right-to-left", values: { name: `${shape.rtl}.md` } },
  ],
  render: (ctx) => <Changed key={JSON.stringify(ctx.values)} ctx={ctx} />,
})

import { useState } from "react"
import { AsyncResult } from "effect/reactivity"
import { FileBrowser, OpenFile, type FileTree, type FileRead } from "../../../../src/components/file-browser.js"
import { control, story, type Ctx } from "../../kit/story.js"
import { screenshot } from "../chat-transcript/chat.js"
const section = "Files and code",
  source = ["packages/app/src/components/file-browser.tsx"],
  frame = { section, width: 840, height: 560, source }
const names = {
  markdown: "docs/release.md",
  code: "src/release.ts",
  image: "assets/chart.jpg",
  binary: "assets/archive.bin",
} as const
const mime = {
  markdown: "text/markdown",
  code: "text/typescript",
  image: "image/jpeg",
  binary: "application/octet-stream",
}
const kind = control.select("File type", Object.keys(names)),
  data = control.data(["loaded", "loading", "failed", "missing"]),
  content = control.text("File text", "# Release checklist\n\n- Confirm the rollout date.\n- Update the handbook.", {
    multiline: true,
  })
function read(ctx: Ctx, path: string, retry: () => void, ready: boolean): FileRead {
  const type = path.endsWith(".md")
    ? "markdown"
    : path.endsWith(".jpg")
      ? "image"
      : path.endsWith(".bin")
        ? "binary"
        : "code"
  const binary = type === "binary" || type === "image"
  const body =
    type === "image"
      ? screenshot
      : type === "binary"
        ? "AQID"
        : type === "code"
          ? 'export const release = "ready"'
          : ctx.text("content")
  return {
    result:
      !ready && ctx.is("data", "loading")
        ? AsyncResult.initial()
        : !ready && ctx.is("data", "failed", "missing")
          ? AsyncResult.fail(
              Object.assign(new Error("The file could not be read."), {
                name: ctx.is("data", "missing") ? "NotFoundError" : "UnavailableError",
              }),
            )
          : AsyncResult.success({
              path,
              mime: mime[type],
              encoding: binary ? "base64" : "utf8",
              size: ctx.on("truncated") ? 65000 : body.length,
              content: body,
              truncated: ctx.on("truncated"),
            }),
    refresh: retry,
  }
}
function File({ ctx, path, preview }: { ctx: Ctx; path: string; preview: boolean }) {
  const [retried, retry] = useState(false)
  return (
    <OpenFile
      tab={{ path, preview }}
      read={read(ctx, path, () => retry(true), retried)}
      onFolder={() => undefined}
      onMention={ctx.on("mention") ? () => undefined : undefined}
    />
  )
}
const fileControls = {
  kind,
  data,
  content,
  mention: control.boolean("Can mention in chat", true),
  truncated: control.boolean("Truncated file"),
  preview: control.boolean("Preview tab", true),
}
export const opened = story({
  ...frame,
  title: "Open workspace file",
  controls: { ...fileControls, state: control.state(["view", "rendered-markdown", "open-menu"]) },
  render: (ctx) => (
    <div className="flex h-full min-h-0 flex-col">
      <File ctx={ctx} path={names[ctx.get<keyof typeof names>("kind")]} preview={ctx.on("preview")} />
    </div>
  ),
  play: async (ctx, play) => {
    if (!ctx.is("data", "loaded")) return
    if (ctx.is("state", "rendered-markdown") && ctx.is("kind", "markdown"))
      await play.click('[aria-label="Show rendered Markdown"]')
    if (ctx.is("state", "open-menu")) await play.click('[aria-label="Open in"]')
  },
})
function Browser({ ctx }: { ctx: Ctx }) {
  const [file, select] = useState<string | undefined>(
    ctx.on("open") ? names[ctx.get<keyof typeof names>("kind")] : undefined,
  )
  const [preview, setPreview] = useState(true)
  const [expanded, setExpanded] = useState<readonly string[]>(ctx.on("expanded") ? ["docs/", "src/", "assets/"] : [])
  const [query, setQuery] = useState("")
  const [retried, retry] = useState(false)
  const paths = ctx.is("tree", "empty") ? [] : Object.values(names)
  const tree: FileTree = {
    base: "",
    root: ctx.is("tree", "loading")
      ? AsyncResult.initial()
      : ctx.is("tree", "failed") && !retried
        ? AsyncResult.fail(new Error("The folder could not be read."))
        : AsyncResult.success({ entries: paths }),
    paths: paths.filter((p) => p.includes(query)),
    opened: expanded,
    gitStatus: [],
    setQuery,
    prefetch: () => undefined,
    expand: (p) => setExpanded((prev) => [...new Set([...prev, p])]),
    collapse: (p) => setExpanded((prev) => prev.filter((v) => v !== p)),
    reveal: (p) => setExpanded((prev) => [...new Set([...prev, p])]),
    refreshFolder: () => retry(true),
    refresh: () => retry(true),
  }
  return (
    <div className="flex h-full min-h-0 flex-col">
      <FileBrowser
        tree={tree}
        header="Release workspace"
        current={file}
        open={file !== undefined}
        onOpen={(path, { pin }) => {
          select(path)
          setPreview(!pin)
        }}
        onChanges={() => undefined}
        onMention={ctx.on("mention") ? () => undefined : undefined}
        onTerminal={ctx.on("terminal") ? () => undefined : undefined}
        empty="Select a file from the workspace."
      >
        {file ? <File key={file} ctx={ctx} path={file} preview={preview} /> : null}
      </FileBrowser>
    </div>
  )
}
export default story({
  ...frame,
  title: "Workspace file browser and tree",
  controls: {
    ...fileControls,
    tree: control.data(["loaded", "empty", "loading", "failed"], "loaded", { label: "Folder data" }),
    open: control.boolean("File open"),
    expanded: control.boolean("Folders expanded", true),
    hidden: control.boolean("Hide tree", false, { when: { open: [true] } }),
    terminal: control.boolean("Can reveal in terminal", true),
  },
  storage: (ctx) => ({ "chat.file-tree.v1": !ctx.on("hidden") }),
  render: (ctx) => <Browser ctx={ctx} />,
})

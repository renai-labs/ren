import { useState } from "react"
import { PierreDiff, type Source } from "../../../../../ui/src/lib/pierre-diff.js"
import { PierreDiffList, type DiffListFile } from "../../../../../ui/src/lib/pierre-diff-list.js"
import { shape, text } from "../../kit/samples.js"
import { control, story, type Ctx } from "../../kit/story.js"

const retryBefore = `export async function deliver(url: string, body: string): Promise<void> {
  const response = await fetch(url, { method: "POST", body })
  if (!response.ok) throw new Error(\`Delivery failed: \${response.status}\`)
}
`

const retryAfter = `const attempts = 3

export async function deliver(url: string, body: string): Promise<void> {
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    const response = await fetch(url, { method: "POST", body })
    if (response.ok) return
    if (attempt === attempts) throw new Error(\`Delivery failed: \${response.status}\`)
    await Bun.sleep(2 ** attempt * 100)
  }
}
`

const retryPatch = `diff --git a/packages/app/src/lib/retry.ts b/packages/app/src/lib/retry.ts
--- a/packages/app/src/lib/retry.ts
+++ b/packages/app/src/lib/retry.ts
@@ -1,4 +1,10 @@
-export async function deliver(url: string, body: string): Promise<void> {
-  const response = await fetch(url, { method: "POST", body })
-  if (!response.ok) throw new Error(\`Delivery failed: \${response.status}\`)
-}
+const attempts = 3
+
+export async function deliver(url: string, body: string): Promise<void> {
+  for (let attempt = 1; attempt <= attempts; attempt += 1) {
+    const response = await fetch(url, { method: "POST", body })
+    if (response.ok) return
+    if (attempt === attempts) throw new Error(\`Delivery failed: \${response.status}\`)
+    await Bun.sleep(2 ** attempt * 100)
+  }
+}
`

const testAfter = `import { expect, test } from "bun:test"
import { deliver } from "./retry"

test("retries a delivery that fails with a 5xx", async () => {
  const calls: Array<string> = []
  const fetch = async (url: string) => {
    calls.push(url)
    return new Response(null, { status: calls.length < 3 ? 503 : 200 })
  }
  await deliver("https://hooks.example.com/slack", "{}")
  expect(calls).toHaveLength(3)
})
`

const legacyBefore = `export const deliverOnce = (url: string, body: string) =>
  fetch(url, { method: "POST", body }).then((response) => response.ok)
`

const webhooksBefore = `# Webhooks

A delivery that fails is dropped.
`

const webhooksAfter = `# Webhooks

A delivery that fails is retried three times, with exponential backoff, then marked failed in the channel settings. The last response body is kept so an admin can see why the receiver rejected it: https://docs.example.com/webhooks/deliveries/retry-policy#exponential-backoff-and-the-last-response-body
`

const extra = (count: number, prefix: string) =>
  Array.from({ length: count }, (_unused, index) => `${prefix}(${index + 1}, "case ${index + 1}")\n`).join("")

const count = (value: string) => (value ? value.replace(/\n$/u, "").split("\n").length : 0)

const contents = (path: string, before: string, after: string, cacheKey: string): Source => ({
  kind: "contents",
  before,
  after,
  cacheKey: `${cacheKey}:${path}`,
})

function sourceOf(ctx: Ctx): Source {
  if (ctx.is("source", "patch")) return { kind: "patch", patch: retryPatch }
  const status = ctx.get<"modified" | "added" | "deleted">("change")
  const lines = ctx.number("lines")
  const before = status === "added" ? "" : `${retryBefore}${extra(Math.round(lines / 2), "check")}`
  const after = status === "deleted" ? "" : `${retryAfter}${extra(lines, "expect")}`
  return contents(ctx.text("path"), before, after, `${status}:${lines}`)
}

export default story({
  title: "Pierre diff",
  section: "Files and code",
  description:
    "The diff renderer itself, without the card around it: a file's before and after, or a patch, drawn by Pierre with word-level highlights, unified or split, wrapped or scrolled, and windowed when it is long. FileDiffView renders it inside the chat's edit step and diff file.",
  source: ["packages/ui/src/lib/pierre-diff.tsx"],
  dropped:
    "Data and Account: the caller passes the change. The plain-lines fallback lives in FileDiffView, not here. The worker pool is shared and cannot be held in a loading state.",
  width: 760,
  controls: {
    source: control.select(
      "Source",
      [
        { value: "contents", label: "Before and after" },
        { value: "patch", label: "A patch (edit tool)" },
      ],
      "contents",
    ),
    change: control.select(
      "Change",
      [
        { value: "modified", label: "Modified" },
        { value: "added", label: "Added (empty before)" },
        { value: "deleted", label: "Deleted (empty after)" },
      ],
      "modified",
      { when: { source: ["contents"] } },
    ),
    style: control.select("Diff style (preference)", ["unified", "split"], "unified"),
    capped: control.boolean("Capped height", false, { help: "Limits the diff to a scrollable box." }),
    windowed: control.boolean("Windowed (long diffs)", false),
    lines: control.quantity("Extra changed lines", 0, [0, 12, 200, 600], {
      when: { source: ["contents"] },
    }),
    path: control.text("File path", "packages/app/src/lib/retry.ts"),
  },
  presets: [
    { label: "Split", values: { style: "split" } },
    { label: "Patch", values: { source: "patch" } },
    { label: "Added file", values: { change: "added" } },
    { label: "Deleted file", values: { change: "deleted" } },
    { label: "Long diff, capped and windowed", values: { lines: 600, capped: true, windowed: true } },
    { label: "Long diff, windowed in the page", values: { lines: 200, windowed: true } },
    {
      label: "Long path, narrow",
      values: { path: `packages/app/src/features/session/${text.identifier}.ts` },
      width: 380,
    },
    {
      label: "Unbreakable name, narrow",
      values: { path: `${text.unbreakable}.ts`, change: "added" },
      width: 380,
    },
    { label: "Right-to-left path", values: { path: `docs/${shape.rtl}.md` } },
  ],
  render: (ctx) => {
    const source = sourceOf(ctx)
    return (
      <div className="overflow-hidden rounded-lg border bg-background">
        <PierreDiff
          path={ctx.text("path")}
          source={source}
          theme={ctx.theme}
          diffStyle={ctx.get<"unified" | "split">("style")}
          capped={ctx.on("capped")}
          windowed={ctx.on("windowed")}
        />
      </div>
    )
  },
})

interface Sample {
  readonly path: string
  readonly status: DiffListFile["status"]
  readonly before: string
  readonly after: string
}

const samples: ReadonlyArray<Sample> = [
  { path: "packages/app/src/lib/retry.ts", status: "modified", before: retryBefore, after: retryAfter },
  { path: "packages/app/src/lib/retry.test.ts", status: "added", before: "", after: testAfter },
  { path: "packages/app/src/lib/legacy-retry.ts", status: "deleted", before: legacyBefore, after: "" },
  { path: "docs/webhooks.md", status: "modified", before: webhooksBefore, after: webhooksAfter },
  { path: "public/logo.png", status: "modified", before: "", after: "" },
]

function filesOf(ctx: Ctx): ReadonlyArray<DiffListFile> {
  if (ctx.is("data", "empty")) return []
  return Array.from({ length: ctx.number("count") }, (_unused, index) => {
    const sample = samples[index % samples.length]!
    const round = Math.floor(index / samples.length)
    const path =
      index === 0 ? ctx.text("path") : round === 0 ? sample.path : sample.path.replace(/(\.\w+)$/u, `-${round + 1}$1`)
    const key = `${path}:${sample.status}`
    return {
      id: path,
      path,
      key,
      additions: count(sample.after),
      deletions: count(sample.before),
      status: sample.status,
      source: contents(path, sample.before, sample.after, key),
    }
  })
}

function ListHarness(props: { ctx: Ctx }) {
  const ctx = props.ctx
  const files = filesOf(ctx)
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() =>
    ctx.is("state", "all")
      ? new Set(files.map((file) => file.id))
      : ctx.is("state", "first") && files[0]
        ? new Set([files[0].id])
        : new Set(),
  )
  const reveal = ctx.is("state", "reveal") && files[2] ? { id: files[2].id } : undefined
  return (
    <div className="flex flex-col overflow-hidden rounded-xl border bg-card" style={{ height: 560 }}>
      <PierreDiffList
        files={files}
        collapsed={collapsed}
        onToggle={(id) =>
          setCollapsed(
            collapsed.has(id) ? new Set([...collapsed].filter((each) => each !== id)) : new Set([...collapsed, id]),
          )
        }
        diffStyle={ctx.get<"unified" | "split">("style")}
        wrap={ctx.on("wrap")}
        theme={ctx.theme}
        reveal={reveal}
        action={
          ctx.on("action")
            ? (path) =>
                files.find((file) => file.path === path)?.status === "deleted" ? null : (
                  <button type="button" className="text-xs text-muted-foreground hover:text-foreground">
                    Open file
                  </button>
                )
            : undefined
        }
        className="min-h-0 flex-1 overflow-auto overscroll-contain"
      />
    </div>
  )
}

export const list = story({
  title: "Pierre diff list",
  section: "Files and code",
  description:
    "The virtualized list of changed files behind the Changes panel: a sticky header per file with a fold chevron, name, No text changes, an optional action and the +/− counts, over its diff. It scrolls to a file when the tree asks for it. DiffList wraps it with a spinner while its chunk loads.",
  source: ["packages/ui/src/lib/pierre-diff-list.tsx"],
  dropped:
    "Data and Account: the panel passes the files; an empty workspace shows No changes instead of an empty list. The spinner while the renderer loads lives in DiffList, not here.",
  width: 960,
  controls: {
    data: control.data([
      { value: "loaded", label: "Files" },
      { value: "empty", label: "Empty list" },
    ]),
    state: control.state(
      [
        { value: "open", label: "Every file open" },
        { value: "first", label: "First file folded" },
        { value: "all", label: "Every file folded" },
        { value: "reveal", label: "Jumped to the third file (from the tree)" },
      ],
      "open",
      { when: { data: ["loaded"] } },
    ),
    style: control.select("Diff style (preference)", ["unified", "split"], "unified"),
    wrap: control.boolean("Wrap long lines (preference)", true),
    action: control.boolean("Open file button", true, { help: "Never on a deleted file." }),
    count: control.quantity("Files", 5, [1, 5, 12, 40], { when: { data: ["loaded"] } }),
    path: control.text("First file's path", "packages/app/src/lib/retry.ts", { when: { data: ["loaded"] } }),
  },
  presets: [
    { label: "Split", values: { style: "split" } },
    { label: "No wrap", values: { wrap: false } },
    { label: "Empty list", values: { data: "empty" } },
    { label: "40 files, folded", values: { count: 40, state: "all" } },
    {
      label: "Unbreakable path, narrow",
      values: { path: `packages/${text.unbreakable}/${text.identifier}.ts` },
      width: 480,
    },
    { label: "Right-to-left path", values: { path: `docs/${shape.rtl}.md` } },
  ],
  render: (ctx) => <ListHarness key={JSON.stringify(ctx.values)} ctx={ctx} />,
})

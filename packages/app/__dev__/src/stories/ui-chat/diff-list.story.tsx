import { useState } from "react"
import { Button } from "@ren/ui/button"
import { DiffList, type DiffListFile } from "@ren/ui/diff-list"
import { shape, text } from "../../kit/samples.js"
import { control, story, type Ctx } from "../../kit/story.js"

const slugifyBefore = `export function slugify(title: string, maxLength = 40): string {
  return title
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, maxLength)
}
`

const slugifyAfter = `export function slugify(title: string, taskId?: string, maxLength = 40): string {
  const id = taskId ? clean(taskId) : ""
  const room = id ? maxLength - id.length - 1 : maxLength
  return [id, clean(title).slice(0, room)].filter(Boolean).join("-")
}
`

const testAfter = `import { expect, test } from "bun:test"
import { slugify } from "./slugify"

test("keeps the task id", () => {
  expect(slugify("Fix login", "ENG-12")).toBe("eng-12-fix-login")
})

test("cuts a long title", () => {
  expect(slugify("a".repeat(60), "ENG-12").length).toBe(40)
})
`

const readmeBefore = `# Branch names

Branches are named from the task title.
`

const readmeAfter = `# Branch names

Branches are named from the task id and the task title, cut to 40 characters.
`

const legacy = `export const legacySlug = (title: string) => title.toLowerCase().replaceAll(" ", "-")
`

interface Sample {
  path: string
  status: DiffListFile["status"]
  before: string
  after: string
}

const samples: ReadonlyArray<Sample> = [
  { path: "packages/app/src/lib/slugify.ts", status: "modified", before: slugifyBefore, after: slugifyAfter },
  { path: "packages/app/src/lib/slugify.test.ts", status: "added", before: "", after: testAfter },
  { path: "docs/branches.md", status: "modified", before: readmeBefore, after: readmeAfter },
  { path: "packages/app/src/lib/legacy-slug.ts", status: "deleted", before: legacy, after: "" },
  { path: "scripts/release.sh", status: "modified", before: "", after: "" },
]

const count = (value: string) => (value ? value.replace(/\n$/u, "").split("\n").length : 0)

function filesOf(ctx: Ctx): ReadonlyArray<DiffListFile> {
  return Array.from({ length: ctx.number("count") }, (_unused, index) => {
    const sample = samples[index % samples.length]!
    const round = Math.floor(index / samples.length)
    const path =
      index === 0 ? ctx.text("path") : round === 0 ? sample.path : sample.path.replace(/(\.\w+)$/u, `-${round + 1}$1`)
    return {
      id: path,
      path,
      key: `${path}:${sample.status}`,
      additions: count(sample.after),
      deletions: count(sample.before),
      status: sample.status,
      source: { kind: "contents" as const, before: sample.before, after: sample.after, cacheKey: `${path}:${sample.status}` },
    }
  })
}

function Harness(props: { ctx: Ctx }) {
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
      <DiffList
        files={files}
        collapsed={collapsed}
        onToggle={(id) =>
          setCollapsed(collapsed.has(id) ? new Set([...collapsed].filter((each) => each !== id)) : new Set([...collapsed, id]))
        }
        diffStyle={ctx.get<"unified" | "split">("style")}
        wrap={ctx.on("wrap")}
        theme={ctx.theme}
        reveal={reveal}
        action={
          ctx.on("action")
            ? (path) =>
                files.find((file) => file.path === path)?.status === "deleted" ? null : (
                  <Button variant="ghost" size="sm" className="text-muted-foreground">
                    Open file
                  </Button>
                )
            : undefined
        }
        className="min-h-0 flex-1 overflow-auto overscroll-contain"
      />
    </div>
  )
}

export default story({
  title: "Diff list",
  section: "Files and code",
  description:
    "Every changed file of a chat's workspace, one after the other, in the Changes panel: a sticky header per file (fold chevron, name, No text changes, Open file, counts) over its diff, unified or split, virtualized. The files come from the workspace's git diff (workspace-changes).",
  source: ["packages/ui/src/components/diff-list.tsx"],
  dropped:
    "Data and Account: the panel passes the files; an empty workspace never reaches the list (the panel shows No changes instead). The spinner while the diff renderer loads shows only on the first open.",
  width: 960,
  controls: {
    state: control.state(
      [
        { value: "open", label: "Every file open" },
        { value: "first", label: "First file folded" },
        { value: "all", label: "Every file folded" },
        { value: "reveal", label: "Jumped to the third file (from the tree)" },
      ],
      "open",
    ),
    style: control.select("Diff style (preference)", ["unified", "split"], "unified"),
    wrap: control.boolean("Wrap long lines (preference)", true),
    action: control.boolean("Open file button", true, { help: "Never on a deleted file." }),
    count: control.quantity("Files", 5, [1, 5, 40]),
    path: control.text("First file's path", "packages/app/src/lib/slugify.ts"),
  },
  presets: [
    { label: "Split", values: { style: "split" } },
    { label: "No wrap", values: { wrap: false } },
    { label: "40 files, folded", values: { count: 40, state: "all" } },
    {
      label: "Unbreakable path, narrow",
      values: { path: `packages/${text.unbreakable}/${text.identifier}.ts` },
      width: 480,
    },
    { label: "Right-to-left path", values: { path: `docs/${shape.rtl}.md` } },
  ],
  render: (ctx) => <Harness key={JSON.stringify(ctx.values)} ctx={ctx} />,
})

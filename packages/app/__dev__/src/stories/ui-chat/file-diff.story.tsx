import { Button } from "@ren/ui/button"
import { FileDiffView, type FileDiffSource } from "@ren/ui/file-diff"
import { shape, text } from "../../kit/samples.js"
import { control, story, type Ctx } from "../../kit/story.js"

const before = `export function slugify(title: string, maxLength = 40): string {
  return title
    .normalize("NFKD")
    .replace(/[\\u0300-\\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, maxLength)
}
`

const after = `function clean(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/[\\u0300-\\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
}

export function slugify(title: string, taskId?: string, maxLength = 40): string {
  const id = taskId ? clean(taskId) : ""
  const room = id ? maxLength - id.length - 1 : maxLength
  return [id, clean(title).slice(0, room).replace(/-+$/g, "")].filter(Boolean).join("-")
}
`

const patch = `--- a/slugify.ts
+++ b/slugify.ts
@@ -1,9 +1,14 @@
-export function slugify(title: string, maxLength = 40): string {
-  return title
+function clean(text: string): string {
+  return text
     .normalize("NFKD")
     .replace(/[\\u0300-\\u036f]/g, "")
     .toLowerCase()
     .replace(/[^a-z0-9]+/g, "-")
     .replace(/^-+|-+$/g, "")
-    .slice(0, maxLength)
 }
+
+export function slugify(title: string, taskId?: string, maxLength = 40): string {
+  const id = taskId ? clean(taskId) : ""
+  const room = id ? maxLength - id.length - 1 : maxLength
+  return [id, clean(title).slice(0, room).replace(/-+$/g, "")].filter(Boolean).join("-")
+}
`

const extra = (count: number, prefix: string) =>
  Array.from({ length: count }, (_unused, index) => `${prefix}(${index + 1}, "case ${index + 1}")\n`).join("")

function viewOf(ctx: Ctx) {
  const count = ctx.number("count")
  const status = ctx.get<"modified" | "added" | "deleted">("status")
  const old = status === "added" ? "" : `${before}${extra(Math.round(count / 2), "check")}`
  const next = status === "deleted" ? "" : `${after}${extra(count, "expect")}`
  const source: FileDiffSource = ctx.is("source", "empty")
    ? { kind: "contents", before: old, after: old, cacheKey: `same:${ctx.text("path")}` }
    : ctx.is("source", "patch")
      ? { kind: "patch", patch }
      : { kind: "contents", before: old, after: next, cacheKey: `${status}:${count}:${ctx.text("path")}` }
  const additions = ctx.is("source", "empty") ? 0 : next.split("\n").length - 1
  const deletions = ctx.is("source", "empty") ? 0 : old.split("\n").length - 1
  const lines = [
    ...old.split("\n").filter(Boolean).map((line) => ({ type: "deletion" as const, text: line })),
    ...next.split("\n").filter(Boolean).map((line) => ({ type: "addition" as const, text: line })),
  ]
  return { status, source, additions, deletions, lines }
}

export default story({
  title: "File diff",
  section: "Files and code",
  description:
    "One file's change as a bordered card: the file icon, name, folder, Added or Deleted, the +/− counts and an optional action in the header, and the diff below (unified or split, highlighted, long diffs windowed). An edit step and the diff file use it; the change comes from the edit tool's patch or the workspace's before and after.",
  source: ["packages/ui/src/components/file-diff.tsx"],
  dropped:
    "Data and Account (the caller passes the change). The plain-lines fallback shows only for the moment the diff renderer's chunk first loads; it cannot be held still.",
  width: 760,
  controls: {
    status: control.select(
      "Change",
      [
        { value: "modified", label: "Modified" },
        { value: "added", label: "Added (label in the header)" },
        { value: "deleted", label: "Deleted (label in the header)" },
      ],
      "modified",
    ),
    source: control.select(
      "Source",
      [
        { value: "contents", label: "Before and after" },
        { value: "patch", label: "A patch (edit tool)" },
        { value: "empty", label: "No text changes (mode or binary change)" },
      ],
      "contents",
    ),
    style: control.select("Diff style (preference)", ["unified", "split"], "unified"),
    capped: control.boolean("Capped height (inside a step)", true),
    title: control.select(
      "Name",
      [
        { value: "name", label: "The file name" },
        { value: "chip", label: "A chip that opens it (title)" },
      ],
      "name",
    ),
    action: control.boolean("Open in Changes (action)", true),
    count: control.quantity("Extra lines changed", 0, [0, 12, 200, 600], {
      help: "Above 200 changed lines the diff is windowed.",
    }),
    path: control.text("File path", "packages/app/src/lib/slugify.ts"),
  },
  presets: [
    { label: "Split", values: { style: "split" } },
    { label: "Big diff, capped and windowed", values: { count: 600 } },
    { label: "Big diff, not capped", values: { count: 200, capped: false } },
    { label: "File at the root (no folder)", values: { path: "slugify.ts" } },
    {
      label: "Long path, narrow",
      values: { path: `packages/app/src/features/session/${text.identifier}.ts` },
      width: 380,
    },
    {
      label: "Unbreakable name, narrow",
      values: { path: `${text.unbreakable}.ts`, status: "added" },
      width: 380,
      note: "Fixed: the name used to keep its full width and push the counts and the action out of the header; it now truncates.",
    },
    { label: "Right-to-left name", values: { path: `docs/${shape.rtl}.md` } },
  ],
  render: (ctx) => {
    const view = viewOf(ctx)
    const name = ctx.text("path").split("/").at(-1) ?? ctx.text("path")
    return (
      <FileDiffView
        path={ctx.text("path")}
        status={view.status}
        additions={view.additions}
        deletions={view.deletions}
        source={view.source}
        lines={view.lines}
        theme={ctx.theme}
        capped={ctx.on("capped")}
        diffStyle={ctx.get<"unified" | "split">("style")}
        title={
          ctx.is("title", "chip") ? (
            <button type="button" className="underline decoration-dotted underline-offset-2">
              {name}
            </button>
          ) : undefined
        }
        action={
          ctx.on("action") ? (
            <Button variant="ghost" size="sm" className="-mr-2 text-muted-foreground">
              Open in Changes
            </Button>
          ) : undefined
        }
      />
    )
  },
})

import { FileDiff } from "@ren/chat"
import { Session } from "@ren/schema/session"
import { Button } from "@ren/ui/button"
import { DiffFile } from "../../../../src/features/session/diff-file.js"
import { InlineFile, WorkspaceFileChip } from "../../../../src/features/session/file-chip.js"
import { OpenPanel } from "../../../../src/features/session/open-panel.js"
import { shape, text } from "../../kit/samples.js"
import { control, story } from "../../kit/story.js"
import { chats } from "./chat.js"
import { quietChat } from "./steps-data.js"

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

const lines = (count: number, prefix: string) =>
  Array.from({ length: count }, (_unused, index) => `${prefix}(${index + 1}, "case ${index + 1}")\n`).join("")

const workspace = "/home/user/workspace/ses_01M8BEHYK7K898QET03YXT23GB"

export default story({
  title: "Diff file",
  section: "Files and code",
  description:
    "One changed file in a chat: its name as a chip that opens it in Files, the counts, and the diff, unified or split. It renders inside an edit step and in the Changes panel; the view comes from the edit tool's patch (PatchFiles) or the workspace's diff.",
  source: ["packages/app/src/features/session/diff-file.tsx"],
  dropped:
    "Data and Account: the diff is computed from the step it belongs to. A path outside the workspace or a deleted file gets no chip (covered by the Path and Change options).",
  width: 760,
  controls: {
    status: control.select(
      "Change",
      [
        { value: "modified", label: "Modified" },
        { value: "added", label: "Added" },
        { value: "deleted", label: "Deleted (no chip)" },
      ],
      "modified",
    ),
    style: control.select("Diff style (preference)", ["unified", "split"], "unified"),
    capped: control.boolean("Capped height (inside a step)", true),
    action: control.boolean("Open in Changes", true, { help: "Only when the chat has its workspace panel." }),
    outside: control.boolean("Path outside the workspace", false, {
      help: "An absolute path: no chip, the plain name.",
    }),
    count: control.quantity("Extra lines changed", 0, [0, 12, 200]),
    path: control.text("File path", "slugify.ts"),
  },
  presets: [
    { label: "Split", values: { style: "split" } },
    { label: "Big diff, capped", values: { count: 200 } },
    { label: "Big diff, not capped", values: { count: 200, capped: false } },
    {
      label: "Long path, narrow",
      values: { path: `packages/app/src/features/session/${text.identifier}.ts` },
      width: 380,
    },
    { label: "Unbreakable name", values: { path: `${text.unbreakable}.ts` }, width: 380 },
    { label: "Right-to-left name", values: { path: `${shape.rtl}.md` } },
  ],
  api: () => quietChat,
  render: (ctx) => {
    const extra = ctx.number("count")
    const old = ctx.is("status", "added") ? "" : `${before}${lines(Math.round(extra / 2), "check")}`
    const next = ctx.is("status", "deleted") ? "" : `${after}${lines(extra, "expect")}`
    const view = FileDiff.normalize({
      file: ctx.on("outside") ? `/etc/ren/${ctx.text("path")}` : `${workspace}/${ctx.text("path")}`,
      before: old,
      after: next,
      additions: next.split("\n").length - 1,
      deletions: old.split("\n").length - 1,
      status: ctx.get<FileDiff.Status>("status"),
    })
    return (
      <OpenPanel value={() => undefined}>
        <DiffFile
          view={view}
          capped={ctx.on("capped")}
          diffStyle={ctx.get<"unified" | "split">("style")}
          action={
            ctx.on("action") ? (
              <Button variant="ghost" size="sm" className="-mr-2 text-muted-foreground">
                Open in Changes
              </Button>
            ) : undefined
          }
        />
      </OpenPanel>
    )
  },
})

export const Chip = story({
  title: "Workspace file chip",
  section: "Files and code",
  description:
    "A file path in a chat drawn as a dotted-underlined chip: a click opens it in Files, a right click offers Copy path and Open in Files, and a tooltip shows the whole path. It names the file of a diff, and a path Ren wrote in its answer once the workspace confirms the file exists (InlineFile).",
  source: ["packages/app/src/features/session/file-chip.tsx"],
  dropped:
    "InlineFile turns code into a chip only when the chat's live workspace has the file; the workbench has no brain, so it shows the code as written (the 'Path Ren wrote' option).",
  controls: {
    part: control.select(
      "Where",
      [
        { value: "chip", label: "A diff's file name (WorkspaceFileChip)" },
        { value: "inline", label: "A path Ren wrote (InlineFile, no workspace)" },
      ],
      "chip",
    ),
    panel: control.boolean("Opens in Files", true, {
      help: "Off: no workspace panel. With no clipboard either, the chip is disabled.",
    }),
    state: control.state(
      [
        { value: "rest", label: "At rest" },
        { value: "menu", label: "Right-click menu" },
        { value: "tooltip", label: "Tooltip with the whole path" },
      ],
      "rest",
      { when: { part: ["chip"] } },
    ),
    path: control.text("Path", "packages/app/src/features/session/slugify.ts"),
  },
  presets: [
    {
      label: "Long path tooltip",
      values: { path: `packages/${text.identifier}/${text.unbreakable}.ts`, state: "tooltip" },
    },
    { label: "Right-to-left", values: { path: `docs/${shape.rtl}.md` } },
  ],
  api: () => quietChat,
  render: (ctx) => {
    const path = ctx.text("path")
    const name = path.split("/").at(-1) || path
    return (
      <OpenPanel value={ctx.on("panel") ? () => undefined : undefined}>
        <p className="text-base leading-[1.7]">
          I changed{" "}
          {ctx.is("part", "inline") ? (
            <InlineFile
              root={Session.ID.make(chats.slugify.id)}
              text={path}
              code={<code className="rounded bg-muted px-1 py-0.5 font-mono text-[90%]">{path}</code>}
            />
          ) : (
            <WorkspaceFileChip path={path}>{name}</WorkspaceFileChip>
          )}{" "}
          and its tests.
        </p>
      </OpenPanel>
    )
  },
  play: async (ctx, play) => {
    if (!ctx.is("part", "chip")) return
    const chip = await play.find("[data-slot=file-chip]")
    if (ctx.is("state", "tooltip")) {
      await play.hover(chip)
      chip.focus()
      await play.wait(700)
    }
    if (ctx.is("state", "menu")) {
      const box = chip.getBoundingClientRect()
      chip.dispatchEvent(
        new MouseEvent("contextmenu", {
          bubbles: true,
          cancelable: true,
          button: 2,
          clientX: box.left + 4,
          clientY: box.top + 4,
        }),
      )
      await play.wait(150)
    }
  },
})

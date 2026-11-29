import { Button } from "@ren/ui/button"
import { IconPlus } from "@tabler/icons-react"
import { useState } from "react"
import { NewTaskDialog, SubtaskComposer, useNewTaskShortcut } from "../../../../src/components/new-task-dialog.js"
import { after, fail, offline, pending, recorded } from "../../kit/mock/fetch.js"
import type { Play } from "../../kit/play.js"
import { shape, text } from "../../kit/samples.js"
import { control, story, type Ctx } from "../../kit/story.js"
import { holdToast, ids } from "./shared.js"

const parent = { id: ids.task, identifier: "ENG-12" }

const chips = {
  status: "Status: ",
  priority: "Priority",
  agent: "Agent",
  assignee: "Assignee",
  labels: "Labels",
  due: "Due date",
  space: "Space: ",
} as const

function Shortcut() {
  const [open, setOpen] = useState(false)
  useNewTaskShortcut(() => setOpen(true))
  return <NewTaskDialog open={open} onOpenChange={setOpen} />
}

function Surface(props: { ctx: Ctx }) {
  const [open, setOpen] = useState(true)
  const [composing, setComposing] = useState(true)
  const part = props.ctx.get("part")
  if (part === "shortcut") return <Shortcut />
  if (part === "trigger")
    return (
      <div className="p-10">
        <NewTaskDialog spaceId={ids.engineering} trigger={<Button />}>
          <IconPlus data-icon="inline-start" />
          New task
        </NewTaskDialog>
      </div>
    )
  if (part === "composer")
    return (
      <div className="w-[720px] p-10">
        {composing ? (
          <SubtaskComposer parent={parent} spaceId={ids.engineering} onClose={() => setComposing(false)} />
        ) : (
          <Button variant="ghost" onClick={() => setComposing(true)}>
            <IconPlus data-icon="inline-start" />
            Add sub-task
          </Button>
        )}
      </div>
    )
  return (
    <NewTaskDialog
      open={open}
      onOpenChange={setOpen}
      spaceId={part === "space" ? ids.engineering : undefined}
      parent={part === "subtask" ? parent : undefined}
    />
  )
}

async function chip(play: Play, label: string) {
  await play.find("[data-slot=task-chips]", 6000)
  const found = [...document.querySelectorAll<HTMLElement>("[data-task-composer] button, [data-slot=subtask-composer] button")].find((button) =>
    (button.getAttribute("aria-label") ?? "").startsWith(label),
  )
  if (!found) throw new Error(`play: no ${label} chip`)
  await play.click(found)
}

async function write(ctx: Ctx, play: Play) {
  await play.type(ctx.text("title"), await play.find('textarea[aria-label="Task title"]', 6000))
  if (!ctx.text("description")) return
  const editor = await play.find(".tiptap", 6000)
  editor.focus()
  await play.type(ctx.text("description"), editor)
}

export default story({
  title: "New task dialog",
  section: "Dialogs and sheets",
  description:
    "The task composer: NewTaskDialog, pinned near the top, opened by the C shortcut anywhere (useNewTaskShortcut), the shell's New task, the tasks page and a board column; and SubtaskComposer, the same form inline under a task's sub-tasks. A title, a markdown description and chips for status, priority, agent, assignee, labels, due date and space; it posts to POST /tasks and toasts the new identifier.",
  source: ["packages/app/src/components/new-task-dialog.tsx"],
  dropped:
    "Account: any member may create a task. Pasting or dropping a file into the description needs the OS clipboard (Markdown editor story). Each chip's menu is its own picker story; here they are opened to check placement.",
  overlay: true,
  width: 1280,
  height: 800,
  controls: {
    part: control.select(
      "Opened from",
      [
        { value: "shell", label: "The shell (no space given: first joined space)" },
        { value: "space", label: "A space's tasks page (space set)" },
        { value: "subtask", label: "A task (New sub-task, parent in the crumb)" },
        { value: "trigger", label: "Its own trigger button (closed)" },
        { value: "shortcut", label: "The C shortcut (closed until pressed)" },
        { value: "composer", label: "SubtaskComposer inline on a task page" },
      ],
      "shell",
    ),
    state: control.state([
      { value: "open", label: "Just opened" },
      { value: "written", label: "Title and description written" },
      { value: "missing", label: "Created with no title (Give the task a title.)" },
      { value: "expanded", label: "Expanded (wider, taller editor)" },
      ...Object.entries(chips).map(([value, label]) => ({
        value,
        label: `${label.replace(": ", "")} chip: menu open`,
      })),
      { value: "more", label: "Create more on" },
      { value: "creating", label: "Creating…" },
      { value: "created", label: "Created (toast; closes)" },
      { value: "createdMore", label: "Created with Create more (form clears, stays open)" },
      { value: "failed", label: "Create failed (toast)" },
      { value: "offline", label: "Create while offline (toast)" },
      { value: "pressed", label: "C pressed (shortcut only)" },
    ]),
    spaces: control.feature(
      "Joined spaces",
      [
        { value: "some", label: "Several" },
        {
          value: "none",
          label: "None joined (Create task disabled)",
          note: "With no space the space chip reads “Space” and Create task stays disabled with no reason given.",
        },
      ],
      "some",
    ),
    title: control.text("Title", "Retry webhook deliveries that fail with a 5xx"),
    description: control.text(
      "Description",
      "Slack and GitHub deliveries are dropped after the first failure. Retry three times with exponential backoff.",
      { multiline: true },
    ),
  },
  presets: [
    { label: "Sub-task, written", values: { part: "subtask", state: "written" } },
    { label: "Inline composer, written", values: { part: "composer", state: "written" } },
    { label: "Long title", values: { state: "written", title: text.paragraph } },
    {
      label: "Unbreakable title",
      values: { state: "written", title: text.unbreakable, description: text.url },
    },
    { label: "Right-to-left", values: { state: "written", title: shape.rtl, description: shape.mixed } },
    { label: "Phone width", values: { state: "written" }, width: 390 },
  ],
  api: (ctx) => ({
    "POST /tasks": ctx.is("state", "creating")
      ? pending
      : ctx.is("state", "failed")
        ? () => after(300, fail("ForbiddenError", "You can’t create tasks in this space."))
        : ctx.is("state", "offline")
          ? offline
          : async () => after(300, await recorded(`GET /tasks/${ids.task}`)),
    ...(ctx.is("spaces", "none")
      ? {
          "GET /spaces": async () => {
            const body = await recorded<{ items: Array<{ membershipId: string | null }> }>(
              "GET /spaces?page=1&pageSize=100",
            )
            return { ...body, items: body.items.map((space) => ({ ...space, membershipId: null })) }
          },
        }
      : {}),
  }),
  render: (ctx) => <Surface ctx={ctx} />,
  play: async (ctx, play) => {
    const state = ctx.get("state")
    if (ctx.is("part", "trigger")) return
    if (ctx.is("part", "shortcut")) {
      if (state !== "pressed") return
      await play.wait(300)
      const active = document.activeElement
      if (active instanceof HTMLElement) active.blur()
      document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "c", code: "KeyC", bubbles: true }))
      return
    }
    if (state === "open" || state === "pressed") return
    if (state === "expanded") {
      await write(ctx, play)
      return play.click('[aria-label="Expand task composer"]')
    }
    if (state in chips) {
      if (state === "space" && ctx.is("part", "subtask", "composer")) return
      return chip(play, chips[state as keyof typeof chips])
    }
    if (state !== "missing") await write(ctx, play)
    if (state === "written") return
    const more = document.querySelector<HTMLElement>("[data-part=more] [role=switch]")
    if ((state === "more" || state === "createdMore") && more) await play.click(more)
    if (state === "more") return
    const submit = document.querySelector<HTMLElement>(
      "[data-task-composer] button[type=submit], [data-slot=subtask-composer] button[type=submit]",
    )
    if (!submit) throw new Error("play: no submit button")
    await play.click(submit)
    if (state === "created" || state === "createdMore" || state === "failed" || state === "offline")
      await holdToast(play)
  },
})

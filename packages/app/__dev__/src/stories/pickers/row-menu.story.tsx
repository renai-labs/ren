import { IconArchive, IconCircleCheck, IconCircleX, IconCopy, IconExternalLink, IconTrash } from "@tabler/icons-react"
import { RowContextMenu, RowMenu, type RowMenuItem } from "../../../../src/components/row-menu.js"
import { text } from "../../kit/samples.js"
import { control, story, type Ctx } from "../../kit/story.js"

const nothing = () => undefined

function itemsOf(ctx: Ctx): RowMenuItem[] {
  const run = (): Promise<unknown> | undefined =>
    ctx.is("state", "working")
      ? new Promise(() => undefined)
      : ctx.is("state", "failed")
        ? Promise.reject(new Error("The task changed since you opened it."))
        : undefined
  const archive: RowMenuItem = {
    label: "Archive",
    icon: IconArchive,
    onSelect: run,
    confirm: {
      title: "Archive ENG-412?",
      description: "It leaves the task list. Its chats stay.",
      action: "Archive",
    },
  }
  const sets: Readonly<Record<string, RowMenuItem[]>> = {
    task: [
      { label: ctx.text("first") || "Open", icon: IconExternalLink, onSelect: nothing },
      { label: "Copy ID", icon: IconCopy, onSelect: nothing },
      { label: "Mark done", icon: IconCircleCheck, onSelect: nothing },
      { label: "Dismiss", icon: IconCircleX, onSelect: nothing },
      archive,
    ],
    confirmOnly: [archive],
    destructive: [
      { label: ctx.text("first") || "Open", icon: IconExternalLink, onSelect: nothing },
      { label: "Delete now", icon: IconTrash, onSelect: nothing, destructive: true },
      archive,
    ],
  }
  const base = sets[ctx.get("items")] ?? []
  const count = ctx.number("count")
  if (count === 5 || count === base.length) return base
  return Array.from({ length: count }, (_unused, index) => {
    const item = base[index % base.length]!
    return index < base.length ? item : { ...item, label: `${item.label} ${index + 1}` }
  })
}

export default story({
  title: "Row menu",
  section: "Pickers",
  description:
    "The ⋯ menu at the end of a list or table row (tasks, members, apps, keys, credentials, files) and the same actions on right-click of a task row or board card. The caller passes the items; one with a confirmation opens the confirm dialog after the menu closes, and a separator sets the confirmed ones apart.",
  source: ["packages/app/src/components/row-menu.tsx"],
  dropped:
    "Data and Account: the caller decides which items a viewer gets (an admin sees Remove, a member does not). The row around the trigger is drawn by the story.",
  width: 560,
  controls: {
    kind: control.select(
      "Opens from",
      [
        { value: "menu", label: "⋯ button (RowMenu)" },
        { value: "context", label: "Right-click on the row (RowContextMenu)" },
      ],
      "menu",
    ),
    side: control.select("Side", ["bottom", "top", "left", "right"], "bottom", { when: { kind: ["menu"] } }),
    items: control.select(
      "Items",
      [
        { value: "task", label: "Task actions (Archive confirmed, after a separator)" },
        { value: "confirmOnly", label: "Only a confirmed item (no separator)" },
        { value: "destructive", label: "A destructive item without a confirmation, then a confirmed one" },
      ],
      "task",
    ),
    state: control.state([
      { value: "open", label: "Menu open" },
      { value: "closed", label: "Closed" },
      { value: "confirm", label: "Confirmed item chosen: confirm dialog" },
      { value: "working", label: "Confirmed: action still running" },
      { value: "failed", label: "Action failed: dialog stays open" },
    ]),
    count: control.quantity("Items", 5, [0, 1, 2, 5, 24], {
      help: "5: the chosen set as it is. Any other count repeats its items. 0: RowMenu draws nothing at all; the context menu opens empty.",
    }),
    title: control.text("Row title", "Retry webhook deliveries that fail with a 5xx"),
    first: control.text("First item label", "Open"),
  },
  presets: [
    { label: "Long item label (Remove from a long space name)", values: { first: text.sentences } },
    { label: "Unbreakable item label", values: { first: text.unbreakable } },
    { label: "Right-click, open", values: { kind: "context" } },
    {
      label: "Nothing to offer",
      values: { count: 0, state: "closed" },
      note: "RowMenu renders nothing, so the row's end is empty with no gap reserved. Right-click opens an empty sliver (no caller passes an empty list today).",
    },
  ],
  render: (ctx) => {
    const items = itemsOf(ctx)
    const title = ctx.text("title")
    const row = "flex h-11 items-center gap-2 rounded-lg px-2 text-sm hover:bg-muted"
    return ctx.is("kind", "context") ? (
      <RowContextMenu items={items} render={<div className={row} />}>
        <span className="min-w-0 flex-1 truncate">{title}</span>
      </RowContextMenu>
    ) : (
      <div className={row}>
        <span className="min-w-0 flex-1 truncate">{title}</span>
        <RowMenu label={`Actions for ${title}`} items={items} side={ctx.get<"bottom">("side")} />
      </div>
    )
  },
  play: async (ctx, play) => {
    if (ctx.is("state", "closed")) return
    if (ctx.number("count") === 0 && ctx.is("kind", "menu")) return
    if (ctx.is("kind", "context")) {
      const row = await play.find("[data-slot=context-menu-trigger]")
      const box = row.getBoundingClientRect()
      row.dispatchEvent(
        new MouseEvent("contextmenu", {
          bubbles: true,
          cancelable: true,
          button: 2,
          clientX: box.left + box.width / 2,
          clientY: box.top + box.height / 2,
        }),
      )
      await play.find("[data-slot=context-menu-content]")
    } else {
      await play.click("[data-slot=dropdown-menu-trigger]")
      await play.find("[data-slot=dropdown-menu-content]")
    }
    if (ctx.is("state", "open")) return
    const archive = [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find(
      (item) => (item.textContent ?? "").trim() === "Archive",
    )
    if (!archive) return
    await play.click(archive)
    await play.find("[data-dialog=confirm]")
    if (ctx.is("state", "confirm")) return
    await play.click("[data-dialog=confirm] [data-slot=dialog-footer] button:last-of-type")
  },
})

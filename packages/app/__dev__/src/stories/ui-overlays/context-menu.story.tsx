import { IconArchive, IconCopy, IconEdit, IconExternalLink, IconLink, IconPin, IconTrash } from "@tabler/icons-react"
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@ren/ui/context-menu"
import { shape, text } from "../../kit/samples.js"
import { control, story } from "../../kit/story.js"

const items = [
  { label: "Open in new tab", icon: IconExternalLink },
  { label: "Copy link", icon: IconLink },
  { label: "Copy ID", icon: IconCopy },
  { label: "Rename", icon: IconEdit },
  { label: "Pin to sidebar", icon: IconPin },
  { label: "Archive", icon: IconArchive },
] as const

export default story({
  title: "Context menu",
  section: "Overlays",
  description:
    "The right-click menu on list rows, tabs and links in chat (row-menu.tsx, tab-strip.tsx, markdown-link.tsx): ContextMenu, ContextMenuTrigger, ContextMenuContent, ContextMenuItem (default, destructive, disabled) and ContextMenuSeparator. It opens at the pointer.",
  source: ["packages/ui/src/components/context-menu.tsx"],
  dropped: "Data and Account (callers pass the items). It has no labels, shortcuts or submenus: the file draws none.",
  overlay: true,
  width: 960,
  height: 640,
  controls: {
    state: control.state([
      { value: "open", label: "Open (right-clicked)" },
      { value: "closed", label: "Closed: only the row" },
      { value: "highlighted", label: "Open, first item highlighted" },
    ]),
    destructive: control.boolean("Destructive item after a separator", true),
    disabled: control.boolean("A disabled item", false),
    first: control.text("First item label", "Open in new tab"),
    row: control.text("Row text", "Retry webhook deliveries that fail with a 5xx"),
    count: control.quantity("Items", 4, [1, 4, 6, 40]),
  },
  presets: [
    { label: "Long menu, scrolls", values: { count: 40 } },
    { label: "Long label", values: { first: text.sentences } },
    { label: "Unbreakable label", values: { first: text.unbreakable } },
    { label: "Right-to-left", values: { first: shape.rtl, row: shape.rtl } },
  ],
  render: (ctx) => (
    <div style={{ display: "grid", placeItems: "center", height: 640 }}>
      <ContextMenu>
        <ContextMenuTrigger
          data-story-row=""
          render={<div className="w-96 truncate rounded-md border px-3 py-2 text-sm" />}
        >
          {ctx.text("row")}
        </ContextMenuTrigger>
        <ContextMenuContent className="w-44">
          {Array.from({ length: ctx.number("count") }, (_unused, index) => {
            const item = items[index % items.length]!
            const Icon = item.icon
            return (
              <ContextMenuItem key={`${item.label}-${index}`} disabled={ctx.on("disabled") && index === 1}>
                <Icon />
                {index === 0
                  ? ctx.text("first")
                  : index < items.length
                    ? item.label
                    : `${item.label} ${Math.floor(index / items.length) + 1}`}
              </ContextMenuItem>
            )
          })}
          {ctx.on("destructive") ? (
            <>
              <ContextMenuSeparator />
              <ContextMenuItem variant="destructive">
                <IconTrash />
                Delete
              </ContextMenuItem>
            </>
          ) : null}
        </ContextMenuContent>
      </ContextMenu>
    </div>
  ),
  play: async (ctx, play) => {
    if (ctx.is("state", "closed")) return
    const row = await play.find("[data-story-row]")
    const box = row.getBoundingClientRect()
    row.dispatchEvent(
      new MouseEvent("contextmenu", {
        bubbles: true,
        cancelable: true,
        button: 2,
        clientX: box.left + 40,
        clientY: box.top + box.height / 2,
      }),
    )
    await play.find("[data-slot=context-menu-content]")
    if (ctx.is("state", "highlighted")) {
      await play.focus("[data-slot=context-menu-content]")
      await play.press("ArrowDown")
    }
  },
})

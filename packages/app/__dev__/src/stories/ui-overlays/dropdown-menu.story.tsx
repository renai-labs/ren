import { IconArchive, IconCopy, IconDots, IconExternalLink, IconLink, IconTrash } from "@tabler/icons-react"
import { Button } from "@ren/ui/button"
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@ren/ui/dropdown-menu"
import { shape, text } from "../../kit/samples.js"
import { control, story } from "../../kit/story.js"

const actions = [
  { label: "Open in new tab", icon: IconExternalLink, keys: "⌘↵" },
  { label: "Copy link", icon: IconLink, keys: "⌘L" },
  { label: "Copy ID", icon: IconCopy, keys: "⌘." },
  { label: "Archive", icon: IconArchive, keys: "E" },
] as const

const statuses = ["Backlog", "Todo", "In progress", "In review", "Done", "Canceled"] as const
const labels = ["Bug", "Frontend", "Brain", "Billing", "Security"] as const

export default story({
  title: "Dropdown menu",
  section: "Overlays",
  description:
    "The menu behind every ⋯ button, the account menu, filters and display options: DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuGroup, DropdownMenuLabel, DropdownMenuItem (default, destructive, disabled, inset), DropdownMenuShortcut, DropdownMenuCheckboxItem, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuSub, DropdownMenuSubTrigger and DropdownMenuSubContent.",
  source: ["packages/ui/src/components/dropdown-menu.tsx"],
  dropped:
    "Data and Account (callers pass the items). DropdownMenuPortal is not composed by hand anywhere: DropdownMenuContent renders its own portal.",
  overlay: true,
  width: 960,
  height: 640,
  controls: {
    state: control.state([
      { value: "open", label: "Open" },
      { value: "closed", label: "Closed: only the trigger" },
      { value: "sub", label: "Open, Status submenu open" },
      { value: "highlighted", label: "Open, first item highlighted (keyboard)" },
    ]),
    side: control.select("Side", ["bottom", "top", "left", "right"], "bottom"),
    align: control.select("Align", ["start", "center", "end"], "end"),
    label: control.boolean("Group label", true),
    shortcuts: control.boolean("Shortcuts", true),
    submenu: control.boolean("Submenu with radio items", true),
    checkboxes: control.boolean("Checkbox items", false),
    inset: control.boolean("Inset items (no icon, aligned to checks)", false),
    disabled: control.boolean("A disabled item", false),
    destructive: control.boolean("Destructive item", true),
    first: control.text("First item label", "Open in new tab"),
    count: control.quantity("Actions", 4, [1, 4, 12, 60]),
  },
  presets: [
    {
      label: "Filters (checkboxes)",
      values: { checkboxes: true, submenu: false, shortcuts: false, destructive: false, count: 1 },
    },
    { label: "Long menu, scrolls", values: { count: 60 } },
    { label: "Submenu open", values: { state: "sub" } },
    {
      label: "Long label",
      values: { first: text.sentences },
      note: "Menus have a fixed width (w-44 to w-72): a long label wraps onto more lines and the row grows.",
    },
    { label: "Unbreakable label", values: { first: text.unbreakable } },
    { label: "Right-to-left", values: { first: shape.rtl } },
  ],
  render: (ctx) => {
    const count = ctx.number("count")
    const inset = ctx.on("inset")
    return (
      <div style={{ display: "grid", placeItems: "center", height: 640 }}>
        <DropdownMenu defaultOpen={!ctx.is("state", "closed")}>
          <DropdownMenuTrigger render={<Button variant="ghost" size="icon" aria-label="Task actions" />}>
            <IconDots />
          </DropdownMenuTrigger>
          <DropdownMenuContent
            side={ctx.get<"bottom" | "top" | "left" | "right">("side")}
            align={ctx.get<"start" | "center" | "end">("align")}
            className="w-56"
          >
            <DropdownMenuGroup>
              {ctx.on("label") ? <DropdownMenuLabel inset={inset}>ENG-142</DropdownMenuLabel> : null}
              {Array.from({ length: count }, (_unused, index) => {
                const action = actions[index % actions.length]!
                const Icon = action.icon
                const label =
                  index === 0
                    ? ctx.text("first")
                    : index < actions.length
                      ? action.label
                      : `${action.label} ${Math.floor(index / actions.length) + 1}`
                return (
                  <DropdownMenuItem
                    key={`${action.label}-${index}`}
                    inset={inset}
                    disabled={ctx.on("disabled") && index === 1}
                  >
                    {inset ? null : <Icon />}
                    {label}
                    {ctx.on("shortcuts") ? <DropdownMenuShortcut>{action.keys}</DropdownMenuShortcut> : null}
                  </DropdownMenuItem>
                )
              })}
            </DropdownMenuGroup>
            {ctx.on("submenu") ? (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuSub>
                  <DropdownMenuSubTrigger inset={inset}>Status</DropdownMenuSubTrigger>
                  <DropdownMenuSubContent>
                    <DropdownMenuRadioGroup defaultValue="In progress">
                      {statuses.map((status) => (
                        <DropdownMenuRadioItem key={status} value={status}>
                          {status}
                        </DropdownMenuRadioItem>
                      ))}
                    </DropdownMenuRadioGroup>
                  </DropdownMenuSubContent>
                </DropdownMenuSub>
              </>
            ) : null}
            {ctx.on("checkboxes") ? (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuGroup>
                  <DropdownMenuLabel>Labels</DropdownMenuLabel>
                  {labels.map((label, index) => (
                    <DropdownMenuCheckboxItem key={label} defaultChecked={index < 2}>
                      {label}
                    </DropdownMenuCheckboxItem>
                  ))}
                </DropdownMenuGroup>
              </>
            ) : null}
            {ctx.on("destructive") ? (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem variant="destructive" inset={inset}>
                  {inset ? null : <IconTrash />}
                  Delete task
                  {ctx.on("shortcuts") ? <DropdownMenuShortcut>⌘⌫</DropdownMenuShortcut> : null}
                </DropdownMenuItem>
              </>
            ) : null}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    )
  },
  play: async (ctx, play) => {
    if (ctx.is("state", "sub") && ctx.on("submenu")) {
      await play.focus("[data-slot=dropdown-menu-sub-trigger]")
      await play.press("ArrowRight")
      await play.find("[data-slot=dropdown-menu-sub-content]")
    }
    if (ctx.is("state", "highlighted")) {
      await play.focus("[data-slot=dropdown-menu-content]")
      await play.press("ArrowDown")
    }
  },
})

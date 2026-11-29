import { IconSearch } from "@tabler/icons-react"
import { Button } from "@ren/ui/button"
import { Kbd, KbdGroup } from "@ren/ui/kbd"
import { Tooltip, TooltipContent, TooltipTrigger } from "@ren/ui/tooltip"
import { control, story } from "../../kit/story.js"

const combos = {
  single: ["⌘K"],
  slash: ["/"],
  group: ["Ctrl", "B"],
  arrows: ["↑", "↓"],
  word: ["Esc"],
} as const

export default story({
  title: "Key cap",
  section: "Primitives",
  description:
    "A keyboard key or shortcut: the search tooltip in the sidebar (⌘K), the settings search's “/”, the command palette's hints, “Move to background” (Ctrl B) in a chat. The keys are the app's own; the modifier follows the platform.",
  source: ["packages/ui/src/components/kbd.tsx"],
  dropped: "Data and Account (no data). Content: the keys are fixed by the app, never user text.",
  controls: {
    keys: control.select(
      "Keys",
      [
        { value: "single", label: "One cap (⌘K)" },
        { value: "slash", label: "One character (/)" },
        { value: "group", label: "Group (KbdGroup: Ctrl B)" },
        { value: "arrows", label: "Arrows (palette hints)" },
        { value: "word", label: "A word (Esc)" },
      ],
      "single",
    ),
    place: control.state(
      [
        { value: "inline", label: "Beside a label" },
        { value: "button", label: "In a ghost button" },
        { value: "tooltip", label: "In a tooltip (open)" },
      ],
      "inline",
      { label: "Where" },
    ),
  },
  presets: [
    { label: "Sidebar search tooltip", values: { keys: "single", place: "tooltip" } },
    { label: "Move to background", values: { keys: "group", place: "button" } },
  ],
  render: (ctx) => {
    const keys = combos[ctx.get<keyof typeof combos>("keys")]
    const caps =
      keys.length > 1 ? (
        <KbdGroup className={ctx.is("place", "button") ? "text-muted-foreground" : undefined}>
          {keys.map((key) => (
            <Kbd key={key}>{key}</Kbd>
          ))}
        </KbdGroup>
      ) : (
        <Kbd>{keys[0]}</Kbd>
      )
    if (ctx.is("place", "tooltip"))
      return (
        <Tooltip>
          <TooltipTrigger render={<Button variant="ghost" size="icon-sm" aria-label="Search" />}>
            <IconSearch />
          </TooltipTrigger>
          <TooltipContent>Search {caps}</TooltipContent>
        </Tooltip>
      )
    if (ctx.is("place", "button"))
      return (
        <Button variant="ghost" size="sm">
          Move to background
          {caps}
        </Button>
      )
    return (
      <span className="flex items-center gap-2 text-sm text-muted-foreground">
        {caps}
        Open
      </span>
    )
  },
  play: async (ctx, play) => {
    if (!ctx.is("place", "tooltip")) return
    await play.hover("[data-slot=tooltip-trigger]")
    await play.find("[data-slot=tooltip-content]")
  },
})

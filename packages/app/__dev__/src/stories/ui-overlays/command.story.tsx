import { IconFolder, IconMessage, IconPlus, IconSettings, IconUser } from "@tabler/icons-react"
import { Button } from "@ren/ui/button"
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
  CommandShortcut,
} from "@ren/ui/command"
import { Popover, PopoverContent, PopoverTrigger } from "@ren/ui/popover"
import { people, shape, text } from "../../kit/samples.js"
import { control, story } from "../../kit/story.js"

const spaces = ["Engineering", "General", "Growth", "Support", "Software Factory", "QA personal"] as const
const actions = [
  { label: "New chat", icon: IconPlus, keys: "C" },
  { label: "New task", icon: IconPlus, keys: "T" },
  { label: "Open settings", icon: IconSettings, keys: "G S" },
] as const

export default story({
  title: "Command list",
  section: "Overlays",
  description:
    "The searchable list behind every picker (assignee, agent, labels, spaces, apps), the add-members dialog and the search palette: Command, CommandInput, CommandList, CommandEmpty, CommandGroup, CommandItem (checked, disabled), CommandShortcut and CommandSeparator; CommandDialog wraps it in a dialog.",
  source: ["packages/ui/src/components/command.tsx"],
  dropped:
    "Data and Account (callers pass the items and filter them). CommandDialog has no caller in the app today: the search palette builds its own dialog around Command.",
  overlay: true,
  width: 960,
  height: 640,
  controls: {
    host: control.select(
      "Where it sits",
      [
        { value: "popover", label: "In a popover (pickers)" },
        { value: "dialog", label: "In CommandDialog" },
        { value: "inline", label: "On its own" },
      ],
      "popover",
    ),
    state: control.state([
      { value: "open", label: "Open, nothing typed" },
      { value: "typed", label: "A query that matches" },
      { value: "no-match", label: "A query that matches nothing" },
      { value: "closed", label: "Closed (popover and dialog only)" },
    ]),
    groups: control.boolean("Groups with headings and a separator", true),
    checked: control.boolean("Current value checked", true),
    shortcuts: control.boolean("Shortcuts on actions", true),
    disabled: control.boolean("A disabled item", false),
    first: control.text("First item label", "Engineering"),
    placeholder: control.text("Placeholder", "Move to space…"),
    count: control.quantity("Items", 6, [0, 1, 6, 60]),
  },
  presets: [
    { label: "Palette in a dialog", values: { host: "dialog", placeholder: "Search chats, spaces and settings…" } },
    { label: "Nothing matches", values: { state: "no-match" } },
    { label: "No items", values: { count: 0, groups: false } },
    { label: "Long list", values: { count: 60 } },
    {
      label: "Long label",
      values: { first: text.sentences },
      note: "Rows wrap; the check stays on the right.",
    },
    { label: "Unbreakable label", values: { first: text.unbreakable } },
    { label: "Right-to-left", values: { first: shape.rtl, placeholder: shape.rtl } },
  ],
  render: (ctx) => {
    const count = ctx.number("count")
    const names = Array.from({ length: count }, (_unused, index) =>
      index === 0
        ? ctx.text("first")
        : index < spaces.length
          ? spaces[index]!
          : `${people[index % people.length]!.name.split(" ")[0]}’s space ${index}`,
    )
    const list = (
      <>
        <CommandInput placeholder={ctx.text("placeholder")} />
        <CommandList>
          <CommandEmpty>No spaces match.</CommandEmpty>
          <CommandGroup heading={ctx.on("groups") ? "Spaces" : undefined}>
            {names.map((name, index) => (
              <CommandItem
                key={`${name}-${index}`}
                value={`${name}-${index}`}
                data-checked={ctx.on("checked") && index === 0}
                disabled={ctx.on("disabled") && index === 1}
              >
                {index % 3 === 2 ? <IconUser /> : <IconFolder />}
                {name}
              </CommandItem>
            ))}
          </CommandGroup>
          {ctx.on("groups") ? (
            <>
              <CommandSeparator />
              <CommandGroup heading="Actions">
                {actions.map((action) => (
                  <CommandItem key={action.label} value={action.label}>
                    <action.icon />
                    {action.label}
                    {ctx.on("shortcuts") ? <CommandShortcut>{action.keys}</CommandShortcut> : null}
                  </CommandItem>
                ))}
                <CommandItem value="Recent chat">
                  <IconMessage />
                  Retry webhook deliveries that fail with a 5xx
                </CommandItem>
              </CommandGroup>
            </>
          ) : null}
        </CommandList>
      </>
    )
    const open = !ctx.is("state", "closed")
    const host = ctx.get("host")
    return (
      <div style={{ display: "grid", placeItems: "center", height: 640 }}>
        {host === "inline" ? (
          <Command className="h-auto w-80 rounded-lg border">{list}</Command>
        ) : host === "dialog" ? (
          <>
            <Button variant="outline">Search</Button>
            <CommandDialog open={open} onOpenChange={() => undefined} title="Search" description="Find a space">
              <Command>{list}</Command>
            </CommandDialog>
          </>
        ) : (
          <Popover defaultOpen={open}>
            <PopoverTrigger render={<Button variant="outline" />}>Engineering</PopoverTrigger>
            <PopoverContent align="start" className="w-60 gap-0 p-0">
              <Command>{list}</Command>
            </PopoverContent>
          </Popover>
        )}
      </div>
    )
  },
  play: async (ctx, play) => {
    if (!ctx.is("state", "typed", "no-match")) return
    await play.type(ctx.is("state", "typed") ? "eng" : "zzzz", "[data-slot=command-input]")
  },
})

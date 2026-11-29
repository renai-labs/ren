import type { LabelPage, SpacePage } from "@ren/client"
import {
  IconActivity,
  IconAntennaBars5,
  IconCalendar,
  IconCalendarEvent,
  IconCalendarMonth,
  IconCalendarWeek,
  IconCircle,
  IconCube,
  IconHandStop,
  IconProgress,
  IconShield,
  IconTag,
} from "@tabler/icons-react"
import { useState } from "react"
import {
  FilterChips,
  FilterMenu,
  spaceOptions,
  type FilterProperty,
  type Filters,
} from "../../../../src/components/filter-menu.js"
import { PriorityIcon, StatusGlyph, labelColor, priorities, statuses } from "../../../../src/components/task-meta.js"
import { useRecorded } from "../../kit/data.js"
import type { Play } from "../../kit/play.js"
import { shape, text } from "../../kit/samples.js"
import { control, story, type Ctx } from "../../kit/story.js"

const engineering = "spc_01M8BC4QA84ZWS2AFJ95WW89GK"

const names = {
  recorded: undefined,
  long: [text.typical, text.unbreakable, text.identifier, text.sentences],
  scripts: [shape.rtl, shape.cjk, shape.emoji, shape.diacritics, shape.mixed],
} as const

function rename<Item extends { value: string; label: string }>(items: ReadonlyArray<Item>, ctx: Ctx, count: number) {
  const replaced = names[ctx.get<keyof typeof names>("names")]
  if (items.length === 0) return []
  return Array.from({ length: count }, (_unused, index) => {
    const item = items[index % items.length]!
    const base = replaced ? replaced[index % replaced.length]! : item.label
    const round = index >= (replaced ?? items).length
    return { ...item, value: index < items.length ? item.value : `${item.value}-${index}`, label: round ? `${base} ${index + 1}` : base }
  })
}

function useProperties(ctx: Ctx): FilterProperty[] {
  const spaces = useRecorded<SpacePage>("GET /spaces?page=1&pageSize=100").items.filter(
    (space) => space.membershipId !== null,
  )
  const labels = useRecorded<LabelPage>("GET /labels?page=1&pageSize=100").items.filter((label) => !label.isSystem)
  const counts = ctx.on("counts")
  const counted = <Option extends { value: string }>(options: ReadonlyArray<Option>) =>
    options.map((option, index) => (counts ? { ...option, count: [12, 1, 0, 27, 5, 3, 140][index % 7]! } : option))
  const spaceProperty: FilterProperty = {
    key: "space",
    label: "Space",
    any: "All spaces",
    icon: IconCube,
    single: ctx.is("set", "tasks"),
    options: counted(rename(spaceOptions(spaces), ctx, spaces.length)),
  }
  const labelProperty: FilterProperty = {
    key: "label",
    label: "Label",
    any: "Any",
    icon: IconTag,
    options: counted(
      rename(
        labels.map((label) => ({ value: label.name, label: label.name, color: labelColor(label.color, label.name) })),
        ctx,
        ctx.number("options"),
      ),
    ),
  }
  if (ctx.is("set", "members"))
    return [
      {
        key: "role",
        label: "Role",
        any: "Any",
        icon: IconShield,
        options: [
          { value: "owner", label: "Owner" },
          { value: "admin", label: "Admin" },
          { value: "member", label: "Member" },
        ],
      },
    ]
  if (ctx.is("set", "chats"))
    return [
      { ...spaceProperty, single: false },
      {
        key: "status",
        label: "Status",
        any: "Any",
        icon: IconActivity,
        options: [
          { value: "busy", label: "Working", icon: IconProgress },
          { value: "idle", label: "Idle", icon: IconCircle },
        ],
      },
      {
        key: "updated",
        label: "Updated",
        any: "Any time",
        icon: IconCalendar,
        single: true,
        options: [
          { value: "today", label: "Today", icon: IconCalendarEvent },
          { value: "week", label: "This week", icon: IconCalendarWeek },
          { value: "month", label: "This month", icon: IconCalendarMonth },
        ],
      },
    ]
  return [
    spaceProperty,
    {
      key: "status",
      label: "Status",
      any: "Any",
      icon: IconProgress,
      options: counted(
        Object.entries(statuses).map((entry) => ({
          value: entry[0],
          label: entry[1].label,
          icon: (glyph: { className?: string | undefined }) => (
            <StatusGlyph status={entry[0]} className={glyph.className} />
          ),
        })),
      ),
    },
    {
      key: "priority",
      label: "Priority",
      any: "Any",
      icon: IconAntennaBars5,
      options: counted(
        [{ value: "none", label: "No priority" }, ...Object.entries(priorities).map((entry) => ({ value: entry[0], label: entry[1] }))].map(
          (option) => ({
            ...option,
            icon: (glyph: { className?: string | undefined }) => (
              <PriorityIcon priority={option.value === "none" ? null : option.value} className={glyph.className} />
            ),
          }),
        ),
      ),
    },
    labelProperty,
    {
      key: "review",
      label: "Review",
      any: "Any",
      icon: IconHandStop,
      single: true,
      options: [{ value: "needed", label: "Needs review", icon: IconHandStop }],
    },
  ]
}

const chosen: Readonly<Record<string, Filters>> = {
  none: {},
  one: { status: ["in_progress"] },
  stale: { space: ["spc_01M8ZZZZZZZZZZZZZZZZZZZZZZ"] },
  several: { status: ["todo", "in_progress"], label: ["bug", "security", "performance"], space: [engineering] },
}

function Menu(props: { ctx: Ctx }) {
  const ctx = props.ctx
  const properties = useProperties(ctx)
  const chats = ctx.is("set", "chats")
  const defaults: Filters | undefined = ctx.on("defaults") ? { status: ["busy"] } : undefined
  const [value, setValue] = useState<Filters>(
    ctx.is("value", "defaults")
      ? (defaults ?? {})
      : chats && ctx.is("value", "one")
        ? { status: ["busy"] }
        : ctx.is("set", "members") && !ctx.is("value", "none")
          ? { role: ["admin"] }
          : (chosen[ctx.get("value")] ?? {}),
  )
  return (
    <FilterMenu
      label={chats ? "Filter chats" : ctx.is("set", "members") ? "Filter members" : "Filter tasks"}
      trigger={ctx.is("trigger", "sidebar") ? "sidebar" : "toolbar"}
      properties={properties}
      value={value}
      onChange={setValue}
      defaults={defaults}
      onSaveDefaults={ctx.on("save") ? () => undefined : undefined}
      noun={ctx.on("counts") ? "task" : undefined}
    />
  )
}

async function openSub(play: Play, label: string) {
  await play.click("[data-slot=dropdown-menu-trigger]")
  await play.find("[role=menu]")
  const trigger = [...document.querySelectorAll<HTMLElement>("[data-slot=dropdown-menu-sub-trigger]")].find((each) =>
    (each.textContent ?? "").startsWith(label),
  )
  if (!trigger) throw new Error(`play: no ${label} submenu`)
  await play.wait(300)
  await play.focus(trigger)
  await play.press("ArrowRight")
  const opened = await play.find("[data-slot=dropdown-menu-sub-content]", 1500).catch(() => undefined)
  if (opened) return
  await play.hover(trigger)
  await play.click(trigger)
  await play.find("[data-slot=dropdown-menu-sub-content]")
}

export default story({
  title: "Filter menu",
  section: "Pickers",
  description:
    "The funnel button that filters a list by properties, each a submenu of checkboxes (or radios for one-of): the tasks page (with counts), the chat sidebar (saved defaults), members, spaces and channel pages. A dot marks filters that differ from the defaults; Reset returns to them and Save (sidebar) keeps them. The caller passes the properties; here they are built from the recorded spaces and labels.",
  source: ["packages/app/src/components/filter-menu.tsx"],
  dropped:
    "Data and Account: the menu takes its options as props; the callers load them and decide who sees the menu.",
  controls: {
    set: control.select(
      "Properties",
      [
        { value: "tasks", label: "Tasks page (5 properties, one-of Space and Review)" },
        { value: "chats", label: "Chat sidebar (Space, Status, Updated)" },
        { value: "members", label: "Members page (Role only)" },
      ],
      "tasks",
    ),
    trigger: control.select(
      "Trigger",
      [
        { value: "toolbar", label: "Page toolbar" },
        { value: "sidebar", label: "Sidebar (small, no dot ring)" },
      ],
      "toolbar",
    ),
    value: control.select(
      "Filters on",
      [
        { value: "none", label: "None" },
        { value: "one", label: "One value (Status is In progress; Working; Admin)" },
        { value: "several", label: "Several properties, several values" },
        { value: "stale", label: "A saved space that is no longer offered (1 selected)" },
        { value: "defaults", label: "Exactly the saved defaults (no dot)" },
      ],
      "none",
    ),
    defaults: control.boolean("Has saved defaults (Working)", false),
    save: control.boolean("Offers Save", false, { help: "Only the chat sidebar saves its filters." }),
    counts: control.boolean("Counts per option (tasks page)", false),
    state: control.state([
      { value: "closed", label: "Closed" },
      { value: "open", label: "Open (properties)" },
      { value: "status", label: "Status submenu (checkboxes)" },
      { value: "space", label: "Space submenu (radios on the tasks page)" },
      { value: "label", label: "Label submenu (search, colour dots)" },
      { value: "labelSearch", label: "Label submenu, search matches nothing" },
    ]),
    options: control.quantity("Labels", 10, [0, 1, 10, 60], {
      help: "0: the submenu says Nothing to filter by yet. Over 5 options adds a search field.",
    }),
    names: control.select("Option names (spaces, labels)", ["recorded", "long", "scripts"], "recorded", {
      group: "Content",
    }),
  },
  presets: [
    { label: "Chat sidebar", values: { set: "chats", trigger: "sidebar", defaults: true, save: true, value: "one", state: "open" } },
    { label: "Tasks page, counts", values: { counts: true, state: "status" } },
    { label: "No labels in the organization", values: { options: 0, state: "label" } },
    {
      label: "Long label names",
      values: { names: "long", state: "label", value: "several" },
      note: "Long names wrap inside the submenu; the property row's summary stays one line.",
    },
  ],
  render: (ctx) => <Menu key={JSON.stringify(ctx.values)} ctx={ctx} />,
  play: async (ctx, play) => {
    if (ctx.is("state", "closed")) return
    if (ctx.is("state", "open")) {
      await play.click("[data-slot=dropdown-menu-trigger]")
      await play.find("[data-slot=dropdown-menu-content]")
      return
    }
    const label = ctx.is("state", "status")
      ? "Status"
      : ctx.is("state", "space")
        ? "Space"
        : ctx.is("set", "tasks")
          ? "Label"
          : "Status"
    await openSub(play, ctx.is("set", "members") ? "Role" : label)
    if (ctx.is("state", "labelSearch")) {
      const input = document.querySelector<HTMLElement>("[data-slot=dropdown-menu-sub-content] [data-slot=menu-search] input")
      if (input) await play.type("zzzz", input)
    }
  },
})

export const Chips = story({
  title: "Filter chips",
  section: "Pickers",
  description:
    "The row of active filters above the tasks list (Property · is / is any of · values · ×), with Clear at the end. It renders nothing when no filter is on. The properties are the tasks page's.",
  source: ["packages/app/src/components/filter-menu.tsx"],
  dropped:
    "Data and Account: it takes the filters as props. State: nothing opens from it. No filters: it renders nothing at all (not an option here, since there is nothing to look at).",
  width: 720,
  controls: {
    value: control.select(
      "Filters on",
      [
        { value: "one", label: "One property, one value (is)" },
        { value: "several", label: "Several properties, several values (is any of)" },
      ],
      "several",
    ),
    names: control.select("Option names", ["recorded", "long", "scripts"], "recorded", { group: "Content" }),
    options: control.quantity("Labels chosen", 3, [1, 3, 10]),
  },
  presets: [
    {
      label: "Many labels, narrow",
      values: { options: 10 },
      width: 420,
    },
    { label: "Long names", values: { names: "long", options: 3 } },
    { label: "Long names, 320px", values: { names: "long", options: 10 }, width: 320 },
  ],
  render: (ctx) => <ChipsRow key={JSON.stringify(ctx.values)} ctx={ctx} />,
})

function ChipsRow(props: { ctx: Ctx }) {
  const ctx = props.ctx
  const properties = useProperties({ ...ctx, number: (key) => (key === "options" ? 60 : ctx.number(key)) })
  const labelOptions = properties.find((property) => property.key === "label")?.options ?? []
  const picked = labelOptions.slice(0, ctx.number("options")).map((option) => option.value)
  const initial: Filters = ctx.is("value", "one")
    ? { status: ["in_progress"] }
    : { status: ["todo", "in_progress"], label: picked, space: [engineering], review: ["needed"] }
  const [value, setValue] = useState<Filters>(initial)
  return <FilterChips properties={properties} value={value} onChange={setValue} />
}

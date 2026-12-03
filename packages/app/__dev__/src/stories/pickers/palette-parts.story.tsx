import type { SpaceInfo } from "@ren/client"
import { Search } from "@ren/schema/search"
import { IconCube, IconLock } from "@tabler/icons-react"
import { Button } from "@ren/ui/button"
import { useState, type KeyboardEvent } from "react"
import { PaletteDialog, PaletteEmpty, PaletteHeading, PaletteRow } from "../../../../src/components/palette.js"
import { useRecorded } from "../../kit/data.js"
import { many, shape, text } from "../../kit/samples.js"
import { control, story, type Ctx } from "../../kit/story.js"
import { spaceList } from "../shell/mock.js"

const names = {
  recorded: undefined,
  long: [text.typical, text.unbreakable, text.identifier, text.sentences],
  scripts: [shape.rtl, shape.cjk, shape.emoji, shape.diacritics, shape.mixed],
} as const

function spacesOf(body: { items: SpaceInfo[] }, ctx: Ctx): SpaceInfo[] {
  const joined = body.items.filter((space) => space.membershipId !== null)
  const replaced = names[ctx.get<keyof typeof names>("names")]
  return many(joined, ctx.number("count")).map((space, index) => ({
    ...space,
    name: replaced
      ? `${replaced[index % replaced.length]!}${index >= replaced.length ? ` ${index + 1}` : ""}`
      : index < joined.length
        ? space.name
        : `${space.name} ${index + 1}`,
  }))
}

const grouped = (list: ReadonlyArray<SpaceInfo>) =>
  [
    { label: "Personal", spaces: list.filter((space) => space.kind === "private") },
    { label: "Shared", spaces: list.filter((space) => space.kind !== "private") },
  ].filter((group) => group.spaces.length > 0)

function Palette(props: { ctx: Ctx }) {
  const ctx = props.ctx
  const recorded = useRecorded<{ items: SpaceInfo[] }>(spaceList)
  const spaces = spacesOf(recorded, ctx)
  const ordered = grouped(spaces).flatMap((group) => group.spaces)
  const [open, setOpen] = useState(!ctx.is("state", "closed"))
  const [query, setQuery] = useState(ctx.is("state", "no-match") ? "zzzz" : ctx.is("state", "filtered") ? "e" : "")
  const [selected, setSelected] = useState<string | undefined>(() => {
    if (ctx.is("selected", "none")) return undefined
    return ctx.is("selected", "second") ? ordered[1]?.id : ordered[0]?.id
  })
  const matches = spaces.filter((space) => Search.matches(query, space.name))
  const groups = grouped(matches)
  const rows = groups.flatMap((group) => group.spaces)
  const [active, setActive] = useState<string | undefined>(() => (ctx.is("state", "moved") ? rows[1]?.id : undefined))
  const current = rows.find((space) => space.id === active) ?? rows.find((space) => space.id === selected) ?? rows[0]
  const chosen = spaces.find((space) => space.id === selected)
  const pick = (space: SpaceInfo) => {
    setSelected(space.id)
    setActive(space.id)
    setOpen(false)
  }
  const move = (delta: number) => {
    if (rows.length === 0) return
    const next = rows.at(((current ? rows.indexOf(current) : -1) + delta + rows.length) % rows.length)
    if (next) setActive(next.id)
  }
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown") {
      event.preventDefault()
      move(1)
    }
    if (event.key === "ArrowUp") {
      event.preventDefault()
      move(-1)
    }
    if (event.key === "Enter") {
      event.preventDefault()
      if (current) pick(current)
    }
    if (event.key === "Escape") {
      event.preventDefault()
      setOpen(false)
    }
  }
  return (
    <div className="flex flex-col items-center gap-3">
      <Button variant="outline" aria-label={`Space: ${chosen?.name ?? "Choose a space"}`} onClick={() => setOpen(true)}>
        {chosen?.name ?? "Choose a space"}
      </Button>
      <PaletteDialog
        open={open}
        onOpenChange={setOpen}
        title="Choose space"
        search={{
          value: query,
          label: "Search spaces",
          onChange: (value) => {
            setQuery(value)
            setActive(undefined)
          },
          onKeyDown,
        }}
        className="max-h-[min(--spacing(120),calc(100dvh-(--spacing(24))))]"
      >
        <div className="flex min-h-0 flex-1 scrollbar-thin flex-col gap-1 overflow-y-auto overscroll-contain px-1.5 pb-1.5">
          {rows.length === 0 ? (
            <PaletteEmpty>{query.trim() ? `No spaces match “${query.trim()}”` : "No spaces yet"}</PaletteEmpty>
          ) : null}
          {groups.map((group) => (
            <div key={group.label} className="flex flex-col gap-1">
              <PaletteHeading>{group.label}</PaletteHeading>
              {group.spaces.map((space) => (
                <PaletteRow
                  key={space.id}
                  id={space.id}
                  active={current?.id === space.id}
                  selected={space.id === selected}
                  {...(ctx.on("icons") ? { icon: space.kind === "private" ? <IconLock /> : <IconCube /> } : {})}
                  onPoint={() => setActive(space.id)}
                  onPick={() => pick(space)}
                >
                  <span className="min-w-0 truncate">{space.name}</span>
                </PaletteRow>
              ))}
            </div>
          ))}
        </div>
      </PaletteDialog>
    </div>
  )
}

const part = { section: "Pickers", source: ["packages/app/src/components/palette.tsx"], width: 360 } as const
export const heading = story({
  ...part,
  title: "Palette group heading",
  controls: { label: control.text("Group name", "Shared spaces") },
  render: (ctx) => <PaletteHeading>{ctx.text("label")}</PaletteHeading>,
})
export const empty = story({
  ...part,
  title: "Palette empty message",
  controls: { message: control.text("Message", "No spaces match your search.") },
  render: (ctx) => <PaletteEmpty>{ctx.text("message")}</PaletteEmpty>,
})
function SingleRow({ ctx }: { ctx: Ctx }) {
  const [active, setActive] = useState(ctx.on("active"))
  const [selected, setSelected] = useState(ctx.on("selected"))
  return (
    <PaletteRow
      id="engineering"
      active={active}
      selected={selected}
      icon={ctx.on("icon") ? <IconCube /> : undefined}
      onPoint={() => setActive(true)}
      onPick={() => setSelected(true)}
    >
      <span className="truncate">{ctx.text("name")}</span>
    </PaletteRow>
  )
}
export const row = story({
  ...part,
  title: "Palette result row",
  controls: {
    name: control.text("Name", "Engineering"),
    active: control.boolean("Active"),
    selected: control.boolean("Selected"),
    icon: control.boolean("Space icon", true),
  },
  render: (ctx) => <SingleRow ctx={ctx} />,
})
export default story({
  title: "Searchable palette dialog",
  section: "Pickers",
  description:
    "The parts every searchable palette is built from: PaletteDialog (the search field and the scrolling list), PaletteHeading (the group titles), PaletteRow (a selectable entry with an optional icon and a check when selected) and PaletteEmpty (the line when nothing matches). The space palette above the composer and in New task (WorkingIn) and the model palette (ModelPicker) use them; the spaces come from GET /spaces.",
  source: ["packages/app/src/components/palette.tsx"],
  dropped:
    "Data failure and loading: the palette takes its rows as children, so the caller owns the request; WorkingIn and ModelPicker show their own loading and error states. Account: any member may pick a space. Choose a space to close the dialog. Reopen it to see the selected row.",
  overlay: true,
  width: 720,
  height: 560,
  controls: {
    state: control.state(
      [
        { value: "closed", label: "Closed (trigger only)" },
        { value: "open", label: "Palette open" },
        { value: "moved", label: "Palette open, second row active" },
        { value: "filtered", label: "Palette open, search “e”" },
        { value: "no-match", label: "Palette open, search matches nothing" },
      ],
      "open",
    ),
    selected: control.select(
      "Selected row",
      [
        { value: "first", label: "First row" },
        { value: "second", label: "Second row" },
        { value: "none", label: "None" },
      ],
      "first",
    ),
    icons: control.boolean("Icons", true),
    count: control.quantity("Spaces", 6, [0, 1, 2, 6, 60]),
    names: control.select("Space names", ["recorded", "long", "scripts"], "recorded", { group: "Content" }),
  },
  presets: [
    {
      label: "Long space names",
      values: { names: "long", state: "open" },
      note: "Rows truncate; the trigger keeps the full name and can grow past its container.",
    },
    { label: "Many spaces", values: { count: 60, state: "open" } },
    {
      label: "No spaces",
      values: { count: 0, state: "open" },
      note: "PaletteEmpty shows “No spaces yet”.",
    },
    { label: "Right-to-left names", values: { names: "scripts", state: "open" } },
    { label: "No icons", values: { icons: false, state: "open" } },
  ],
  render: (ctx) => (
    <Palette
      key={`${ctx.get("state")}-${ctx.get("selected")}-${ctx.number("count")}-${ctx.get("names")}-${ctx.on("icons")}`}
      ctx={ctx}
    />
  ),
  play: async (ctx, play) => {
    if (ctx.is("state", "closed")) return
    await play.focus('input[aria-label="Search spaces"]')
  },
})

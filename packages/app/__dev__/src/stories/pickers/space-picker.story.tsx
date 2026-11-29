import type { SpaceInfo, SpacePage } from "@ren/client"
import { IconCube } from "@tabler/icons-react"
import { Button } from "@ren/ui/button"
import { useState } from "react"
import { SpacePicker } from "../../../../src/components/space-picker.js"
import { useSpaces } from "../../../../src/lib/use-spaces.js"
import { fail, offline, recorded } from "../../kit/mock/fetch.js"
import { many, shape, text } from "../../kit/samples.js"
import { control, story, type Ctx } from "../../kit/story.js"

const engineering = "spc_01M8BC4QA84ZWS2AFJ95WW89GK"
const spacesKey = "GET /spaces?page=1&pageSize=100"

const names = {
  recorded: undefined,
  long: [text.typical, text.unbreakable, text.identifier, text.sentences],
  scripts: [shape.rtl, shape.cjk, shape.emoji, shape.diacritics, shape.mixed],
} as const

function spacesOf(body: SpacePage, ctx: Ctx): SpaceInfo[] {
  const joined = body.items.filter((space) => space.membershipId !== null)
  const others = body.items.filter((space) => space.membershipId === null)
  const replaced = names[ctx.get<keyof typeof names>("names")]
  const listed = many(joined, ctx.number("count")).map((space, index) => ({
    ...space,
    name: replaced
      ? `${replaced[index % replaced.length]!}${index >= replaced.length ? ` ${index + 1}` : ""}`
      : index < joined.length
        ? space.name
        : `${space.name} ${index + 1}`,
  }))
  return [...listed, ...others]
}

function Picker(props: { where: "task" | "newTask" }) {
  const spaces = useSpaces()
  const [value, setValue] = useState(
    spaces.joined.find((space) => space.id === engineering)?.id ?? spaces.joined[0]?.id ?? engineering,
  )
  const name = spaces.spaceName(value)
  return props.where === "task" ? (
    <SpacePicker
      value={value}
      heading="Move to a space"
      note="Moving a task does not start work."
      onChange={setValue}
      trigger={<Button variant="ghost" className="font-medium" aria-label={`Space: ${name}`} />}
    >
      <IconCube />
      {name}
    </SpacePicker>
  ) : (
    <SpacePicker
      value={value}
      heading="Create in a space"
      onChange={setValue}
      trigger={
        <Button
          variant="outline"
          size="sm"
          className="rounded-full px-3 font-normal text-foreground"
          aria-label={`Space: ${name}`}
        />
      }
    >
      <IconCube />
      {name}
    </SpacePicker>
  )
}

export default story({
  title: "Space picker",
  section: "Pickers",
  description:
    "The searchable popover that picks a task's space: Move to a space on the task page (with a note that moving does not start work) and Create in a space in the new task dialog. It lists the spaces you have joined, from GET /spaces.",
  source: ["packages/app/src/components/space-picker.tsx"],
  dropped:
    "Account: the list is the viewer's joined spaces, so an admin and a member differ only in which spaces they joined (Quantity covers it). Spaces you can join but have not are never listed. Loading: the picker has no loading state; useSpaces suspends the trigger itself, so the caller's page or dialog waits (the task page and New task load spaces before they render).",
  controls: {
    where: control.select(
      "Where",
      [
        { value: "task", label: "Task page: Move to a space (with note)" },
        { value: "newTask", label: "New task dialog: Create in a space" },
      ],
      "task",
    ),
    state: control.state([
      { value: "open", label: "Open" },
      { value: "closed", label: "Closed" },
      { value: "search", label: "Open, searching “gro”" },
      { value: "noMatch", label: "Open, search matches nothing" },
    ]),
    data: control.data([
      { value: "loaded", label: "Loaded" },
      {
        value: "failed",
        label: "Spaces failed to load",
        throws: true,
        note: "No error state of its own: the failure throws to the page's error screen.",
      },
      { value: "offline", label: "Offline", throws: true },
    ]),
    count: control.quantity("Joined spaces", 6, [0, 1, 6, 60], {
      help: "0 cannot happen in the app (everyone has a personal space); the list then says No spaces match although nothing was searched.",
    }),
    names: control.select("Space names", ["recorded", "long", "scripts"], "recorded", { group: "Content" }),
  },
  presets: [
    { label: "New task dialog", values: { where: "newTask" } },
    {
      label: "Long names",
      values: { names: "long" },
      note: "Long names wrap inside the 240px popover; an unbreakable one breaks mid-word.",
    },
  ],
  api: (ctx) => ({
    "GET /spaces": ctx.is("data", "failed")
        ? () => fail("UnavailableError", "The server is restarting.")
        : ctx.is("data", "offline")
          ? offline
          : async () => {
              const body = await recorded<SpacePage>(spacesKey)
              const items = spacesOf(body, ctx)
              return { ...body, items, total: items.length }
            },
  }),
  render: (ctx) => <Picker where={ctx.is("where", "newTask") ? "newTask" : "task"} />,
  play: async (ctx, play) => {
    if (ctx.is("state", "closed") || !ctx.is("data", "loaded")) return
    await play.click("[data-slot=popover-trigger]")
    const input = await play.find("[data-slot=command-input]")
    if (ctx.is("state", "search")) await play.type("gro", input)
    if (ctx.is("state", "noMatch")) await play.type("zzzz", input)
  },
})

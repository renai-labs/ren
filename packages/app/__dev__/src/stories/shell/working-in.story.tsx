import type { SpaceInfo } from "@ren/client"
import { useState } from "react"
import { WorkingIn } from "../../../../src/components/working-in.js"
import { useRecorded } from "../../kit/data.js"
import { many, shape, text } from "../../kit/samples.js"
import { control, story, type Ctx } from "../../kit/story.js"
import { ids, spaceList } from "./mock.js"

function Picker(props: { ctx: Ctx }) {
  const ctx = props.ctx
  const listed = useRecorded<{ items: SpaceInfo[] }>(spaceList).items.filter((space) => space.membershipId !== null)
  const personal = listed.filter((space) => space.kind === "private")
  const shared = many(
    listed.filter((space) => space.kind !== "private"),
    Math.max(0, ctx.number("spaces") - 1),
  ).map((space, index) => (index === 2 ? { ...space, name: ctx.text("name") } : space))
  const spaces = [...personal, ...shared].slice(0, ctx.number("spaces"))
  const [spaceId, setSpaceId] = useState<string | undefined>(ctx.is("chosen", "none") ? undefined : ids.engineering)
  return (
    <WorkingIn
      spaces={spaces}
      spaceId={spaceId}
      disabled={ctx.on("disabled")}
      label={ctx.is("label", "hidden") ? null : ctx.is("label", "custom") ? "Create in" : undefined}
      onChange={setSpaceId}
    />
  )
}

export default story({
  title: "Working in (space palette)",
  section: "Shell",
  description:
    "The 'Working in' space chooser above the composer and in New task (WorkingIn): a ghost button with the chosen space that opens a palette (PaletteDialog with PaletteHeading groups for Personal and Shared, PaletteRow rows and PaletteEmpty when the search matches nothing). The spaces are passed in by the caller from GET /spaces.",
  source: ["packages/app/src/components/working-in.tsx", "packages/app/src/components/palette.tsx"],
  dropped:
    "Data and Account: the caller passes the spaces it already loaded; who may pick a space is the caller's rule.",
  width: 720,
  controls: {
    chosen: control.select(
      "Chosen space",
      [
        { value: "engineering", label: "Engineering" },
        { value: "none", label: "None yet: 'Choose a space'" },
      ],
      "engineering",
    ),
    label: control.select(
      "Label",
      [
        { value: "default", label: "Working in" },
        { value: "custom", label: "Another label" },
        { value: "hidden", label: "No label" },
      ],
      "default",
    ),
    disabled: control.boolean("Disabled", false),
    state: control.state([
      { value: "closed", label: "Closed" },
      { value: "open", label: "Palette open" },
      { value: "moved", label: "Palette open, moved down with the arrow keys" },
      { value: "filtered", label: "Palette open, search 'sup'" },
      { value: "no-match", label: "Palette open, search matches nothing" },
    ]),
    spaces: control.quantity("Spaces", 6, [1, 2, 6, 60]),
    name: control.text("Space name (third shared)", "Growth"),
  },
  presets: [
    {
      label: "Long name chosen",
      values: { name: text.unbreakable, state: "open" },
      note: "Rows truncate; the trigger keeps the full name and can grow past its container.",
    },
    { label: "Right-to-left", values: { name: shape.rtl, state: "open" } },
    { label: "Many spaces", values: { spaces: 60, state: "open" } },
  ],
  render: (ctx) => <Picker ctx={ctx} />,
  play: async (ctx, play) => {
    if (ctx.is("state", "closed")) return
    await play.click('button[aria-haspopup="dialog"]')
    const input = await play.find('input[aria-label="Search spaces"]')
    if (ctx.is("state", "moved")) {
      await play.focus(input)
      await play.press("ArrowDown")
      await play.press("ArrowDown")
    }
    if (ctx.is("state", "filtered")) await play.type("sup", input)
    if (ctx.is("state", "no-match")) await play.type("zzzz", input)
  },
})

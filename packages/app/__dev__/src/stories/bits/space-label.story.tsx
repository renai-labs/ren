import type { SpaceInfo } from "@ren/client"
import { SpaceLabel } from "../../../../src/components/space-label.js"
import { fail, recorded } from "../../kit/mock/fetch.js"
import { shape, text } from "../../kit/samples.js"
import { control, story } from "../../kit/story.js"

const spaces = {
  engineering: "spc_01M8BC4QA84ZWS2AFJ95WW89GK",
  general: "spc_01M8A7MYPNFBJFSVFP6BQCXJH8",
  personal: "spc_01M8A7MYPVWGMA9JS92HH8JFEJ",
  factory: "spc_01M8BC4VV9MZM69ZWNH3W3VKWC",
  missing: "spc_01M8ZZZZZZZZZZZZZZZZZZZZZZ",
} as const

export default story({
  title: "Space label",
  section: "Spaces",
  description:
    "A space's icon and name on one line (SpaceLabel), in the space column of the automations list. The space comes from the spaces list, looked up by id.",
  source: ["packages/app/src/components/space-label.tsx"],
  dropped:
    "Account: the label reads no role. Quantity: one space. Loading: the label suspends, and in the automations list the spaces are loaded with the page, so its skeleton shows instead (Automations stories).",
  width: 220,
  controls: {
    space: control.select(
      "Space",
      [
        { value: "engineering", label: "Engineering (azure glyph)" },
        { value: "general", label: "General (neutral glyph)" },
        { value: "personal", label: "QA personal (private: lock)" },
        {
          value: "factory",
          label: "Software Factory (glyph the picker does not offer)",
          note: "Its icon (IconBuildingFactory2) is not in the picker's list, so the plain cube shows.",
        },
        { value: "missing", label: "A space not in the list (“Space”)" },
      ],
      "engineering",
    ),
    data: control.data([
      { value: "loaded", label: "Loaded" },
      { value: "failed", label: "Spaces failed to load", throws: true },
    ]),
    name: control.text("Name", "", { help: "Empty: the space's recorded name." }),
  },
  presets: [
    { label: "Long name, narrow", values: { name: text.sentences }, width: 160 },
    { label: "Unbreakable name", values: { name: text.unbreakable } },
    { label: "Right-to-left", values: { name: shape.rtl } },
    { label: "Emoji name", values: { name: shape.emoji } },
  ],
  api: (ctx) => ({
    "GET /spaces": ctx.is("data", "failed")
      ? fail("UnavailableError", "The server is restarting.")
      : async () => {
          const body = await recorded<{ items: SpaceInfo[]; total: number }>("GET /spaces?page=1&pageSize=100")
          const name = ctx.text("name")
          const chosen = spaces[ctx.get<keyof typeof spaces>("space")]
          return name
            ? { ...body, items: body.items.map((space) => (space.id === chosen ? { ...space, name } : space)) }
            : body
        },
  }),
  render: (ctx) => <SpaceLabel spaceId={spaces[ctx.get<keyof typeof spaces>("space")]} />,
})

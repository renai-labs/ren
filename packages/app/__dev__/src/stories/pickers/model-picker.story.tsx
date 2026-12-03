import type { SessionModelChoices } from "@ren/client"
import type { SessionModel } from "@ren/schema/session/model"
import { InputGroup, InputGroupAddon, InputGroupTextarea } from "@ren/ui/input-group"
import { useState } from "react"
import { ModelPicker, pickModel } from "../../../../src/components/model-picker.js"
import { useRecorded } from "../../kit/data.js"
import type { Play } from "../../kit/play.js"
import { shape, text } from "../../kit/samples.js"
import { control, story, type Ctx } from "../../kit/story.js"

const modelsKey = "GET /sessions/ses_01M8BD3PYSGQ42B0NVHZTMYG23/models?spaceId=spc_01M8BC4QA84ZWS2AFJ95WW89GK"

const names = {
  recorded: undefined,
  long: [text.typical, text.unbreakable, text.identifier, text.sentences],
  scripts: [shape.rtl, shape.cjk, shape.emoji, shape.diacritics, shape.mixed],
} as const

const values = {
  sonnet: { id: "anthropic/claude-sonnet-5-5", providerID: "ren" },
  gpt: { id: "openai/gpt-6-sol", providerID: "ren", variant: "xhigh" },
  noEffort: { id: "deepseek/deepseek-chat", providerID: "ren" },
  missing: { id: "anthropic/claude-retired-4", providerID: "ren" },
} as const

const recent = {
  none: [],
  three: ["ren/openai/gpt-6-sol", "ren/google/gemini-3.1-pro-preview", "ren/moonshotai/kimi-k3"],
} as const

function modelsOf(all: SessionModelChoices["models"], ctx: Ctx): SessionModel.Choice[] {
  const replaced = names[ctx.get<keyof typeof names>("names")]
  const count = ctx.number("count")
  return Array.from({ length: count }, (_unused, index) => {
    const model = all[index % all.length]!
    const round = Math.floor(index / all.length)
    const copy = round === 0 ? model : { ...model, id: `${model.id}-${round + 1}` }
    return {
      ...copy,
      name: replaced
        ? `${replaced[index % replaced.length]!}${index >= replaced.length ? ` ${index + 1}` : ""}`
        : round === 0
          ? model.name
          : `${model.name} (${round + 1})`,
    }
  })
}

function Composer(props: { ctx: Ctx }) {
  const ctx = props.ctx
  const recorded = useRecorded<SessionModelChoices>(modelsKey)
  const models = modelsOf(recorded.models, ctx)
  const wanted = values[ctx.get<keyof typeof values>("value")]
  const initial = ctx.is("value", "missing") ? wanted : (pickModel(models, [wanted]) ?? wanted)
  const [value, setValue] = useState<SessionModel.Ref | undefined>(initial)
  return (
    <InputGroup layout="editor">
      <InputGroupTextarea aria-label="Message" placeholder="Ask Ren anything" className="min-h-16" />
      <InputGroupAddon align="block-end" className="px-3 pt-0 pb-3">
        <ModelPicker
          models={models}
          value={value}
          loading={ctx.is("data", "loading")}
          disabled={ctx.on("disabled")}
          onChange={setValue}
        />
      </InputGroupAddon>
    </InputGroup>
  )
}

async function openDialog(play: Play) {
  await play.click("[data-composer-part=model]")
  return play.find('[data-dialog=palette] input[aria-label="Search models"]')
}

function moveOver(row: HTMLElement) {
  const box = row.getBoundingClientRect()
  row.dispatchEvent(
    new MouseEvent("mousemove", {
      bubbles: true,
      clientX: box.left + 40,
      clientY: box.top + box.height / 2,
      movementX: 0,
      movementY: 2,
    }),
  )
}

export default story({
  title: "Model picker",
  section: "Pickers",
  description:
    "The model and effort chips at the end of the composer (chat, New chat) and in the default-model settings of an agent, a space and the organization. The model chip opens a searchable palette grouped by vendor, with your recent models first and a flyout of efforts and details per row; the effort chip is a small menu. The caller passes the space's models (GET /sessions/:id/models) and keeps the choice; recent picks are a preference.",
  source: ["packages/app/src/components/model-picker.tsx"],
  dropped:
    "Account: any member may choose a model. Data failure: the caller shows the loading chip or nothing; the picker never sees an error. modelRef and modelSetting are converters with no UI; pickModel chooses the starting model here as the composer does.",
  width: 720,
  controls: {
    value: control.select(
      "Chosen model",
      [
        { value: "sonnet", label: "Claude Sonnet 5.5 (no effort set: Medium)" },
        { value: "gpt", label: "GPT-6 Sol at Extra high" },
        { value: "noEffort", label: "DeepSeek V3 (no efforts: no effort chip)" },
        {
          value: "missing",
          label: "A model the space no longer offers",
          note: "The picker renders nothing: the composer loses its model chip with no hint.",
        },
      ],
      "sonnet",
    ),
    disabled: control.boolean("Disabled (sending)", false),
    data: control.data([
      { value: "loaded", label: "Models loaded" },
      { value: "loading", label: "Models loading (disabled Choose model chip)" },
    ]),
    recent: control.select(
      "Recent picks",
      [
        { value: "none", label: "None (only the current model is Recent)" },
        { value: "three", label: "Three recent models" },
      ],
      "three",
      { group: "Preferences" },
    ),
    state: control.state([
      { value: "closed", label: "Closed" },
      { value: "open", label: "Palette open" },
      { value: "flyout", label: "Palette open, a row hovered (efforts and details flyout)" },
      { value: "keyboard", label: "Palette open, moved down with the arrow keys" },
      { value: "search", label: "Searching “sol” (matches highlighted, no Recent)" },
      { value: "noMatch", label: "Search matches nothing" },
      { value: "effort", label: "Effort menu open" },
    ]),
    count: control.quantity("Models offered", 56, [1, 8, 56, 300]),
    names: control.select("Model names", ["recorded", "long", "scripts"], "recorded", { group: "Content" }),
  },
  presets: [
    { label: "One model only", values: { count: 1, state: "open" } },
    {
      label: "Long model names",
      values: { names: "long", state: "flyout", value: "gpt" },
      note: "The chip truncates the name at 288px and drops the vendor first; rows truncate.",
    },
    {
      label: "Long names, narrow composer",
      values: { names: "long" },
      width: 360,
      note: "The vendor collapses to nothing but its “/” stays, so the chip starts with a stray slash.",
    },
  ],
  storage: (ctx) => ({ "chat.model-recent.v1": recent[ctx.get<keyof typeof recent>("recent")] }),
  render: (ctx) => <Composer ctx={ctx} />,
  play: async (ctx, play) => {
    const state = ctx.get("state")
    if (state === "closed" || ctx.is("data", "loading") || ctx.on("disabled") || ctx.is("value", "missing")) return
    if (state === "effort") {
      if (ctx.is("value", "noEffort")) return
      await play.click("[data-composer-part=effort]")
      await play.find("[role=menu]")
      return
    }
    const input = await openDialog(play)
    if (state === "search") return play.type("sol", input)
    if (state === "noMatch") return play.type("zzzz", input)
    if (state === "keyboard") {
      await play.focus(input)
      await play.press("ArrowDown")
      await play.press("ArrowDown")
      await play.find("[role=dialog][aria-label$=' options']").catch(() => undefined)
      return
    }
    if (state === "flyout") {
      await play.wait(300)
      const rows = [...document.querySelectorAll<HTMLElement>("[data-dialog=palette] [data-row]")]
      const row = rows[2] ?? rows[0]
      if (row) moveOver(row)
      await play.wait(200)
    }
  },
})

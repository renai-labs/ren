import { MermaidDiagram } from "../../../../src/components/mermaid-diagram.js"
import { shape, text } from "../../kit/samples.js"
import { control, story, type Ctx } from "../../kit/story.js"

const factory = (names: ReadonlyArray<string>) =>
  [
    "flowchart LR",
    `  a0["${names[0]}<br/>up to 3 runs"]`,
    `  a1["${names[1]}"]`,
    `  a2["${names[2]}<br/>up to 2 runs"]`,
    `  a3["${names[3]}<br/>hands off to anyone"]:::free`,
    '  finish(["Finish"])',
    "  a0 --> a1",
    '  a1 -->|"new session"| a2',
    '  a2 -->|"up to 3×, then a person"| a1',
    "  a2 --> finish",
    "  classDef free stroke-dasharray: 4 3",
  ].join("\n")

const big = (count: number) =>
  [
    "flowchart LR",
    ...Array.from({ length: count }, (_unused, index) => `  a${index}["agent-${index + 1}<br/>up to ${(index % 3) + 1} runs"]`),
    ...Array.from({ length: count - 1 }, (_unused, index) =>
      index % 4 === 3 ? `  a${index} -->|"continues its session"| a${index + 1}` : `  a${index} --> a${index + 1}`,
    ),
    `  a${count - 1} -->|"up to 2×, then a person"| a0`,
  ].join("\n")

const chartOf = (ctx: Ctx) => {
  if (ctx.is("chart", "broken")) return "flowchart LR\n  a0[planner] --> --> a1\n  not a diagram"
  if (ctx.is("chart", "one")) return `flowchart LR\n  a0["${ctx.text("agent")}<br/>hands off to anyone"]:::free\n  classDef free stroke-dasharray: 4 3`
  if (ctx.is("chart", "big")) return big(ctx.number("agents"))
  return factory([ctx.text("agent"), "builder", "reviewer", "triage"])
}

export default story({
  title: "Mermaid diagram",
  section: "Files and code",
  description:
    "A Mermaid chart drawn as SVG on a canvas that pans (drag, arrows) and zooms (Ctrl+wheel, + and −, the corner buttons). The Software Factory tab draws its flow with it, from spec.yaml.",
  source: ["packages/app/src/components/mermaid-diagram.tsx"],
  dropped:
    "Loading: a spinner while Mermaid's module loads for the first time, then cached, so it cannot be held. Data and Account: the chart comes from the caller.",
  width: 880,
  height: 420,
  controls: {
    chart: control.select(
      "Chart",
      [
        { value: "factory", label: "Factory flow (4 agents)" },
        { value: "one", label: "One agent" },
        { value: "big", label: "Many agents (fit zooms out)" },
        { value: "broken", label: "Does not parse (“Couldn’t draw”)" },
      ],
      "factory",
    ),
    state: control.state([
      { value: "fit", label: "Fit to view" },
      { value: "in", label: "Zoomed in three steps" },
      { value: "out", label: "Zoomed out three steps" },
      { value: "focused", label: "Canvas focused (keyboard)" },
    ]),
    agent: control.text("First agent", "planner"),
    agents: control.quantity("Agents", 12, [2, 12, 30], { when: { chart: ["big"] } }),
  },
  presets: [
    { label: "Long agent name", values: { agent: text.unbreakable } },
    { label: "Right-to-left name", values: { agent: shape.rtl } },
    { label: "Narrow", values: {}, width: 360 },
  ],
  render: (ctx) => (
    <div className="flex h-full min-h-[420px] flex-col overflow-hidden rounded-xl border bg-card">
      <MermaidDiagram chart={chartOf(ctx)} label="How tasks move between the agents" />
    </div>
  ),
  play: async (ctx, play) => {
    const state = ctx.get("state")
    if (state === "fit" || ctx.is("chart", "broken")) return
    const canvas = await play.find("[role=application]", 8000)
    if (state === "focused") return play.focus(canvas)
    const button = state === "in" ? '[aria-label="Zoom in"]' : '[aria-label="Zoom out"]'
    for (const _step of [1, 2, 3]) await play.click(button)
  },
})

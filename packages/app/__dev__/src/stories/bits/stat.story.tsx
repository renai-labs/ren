import { Stat, Trend } from "../../../../src/components/stat.js"
import { shape, text } from "../../kit/samples.js"
import { control, story } from "../../kit/story.js"

export default story({
  title: "Stat and trend",
  section: "Data display",
  description:
    "One figure of a summary card (Stat: label, value, detail) and its change against the previous period (Trend): usage totals, a space's overview and an inference key's usage. Numbers come from the insights request.",
  source: ["packages/app/src/components/stat.tsx"],
  dropped:
    "Data and Account: the caller passes formatted values; loading belongs to the card (Usage page). Quantity: one figure.",
  width: 220,
  controls: {
    detail: control.select(
      "Detail",
      [
        { value: "trend", label: "Trend" },
        { value: "text", label: "Text (“12% failed”)" },
        { value: "none", label: "None" },
      ],
      "trend",
    ),
    change: control.select(
      "Change",
      [
        { value: "upGood", label: "Up, and up is good (green)" },
        { value: "upBad", label: "Up, and up is bad (red: cost)" },
        { value: "down", label: "Down, up is good (red)" },
        { value: "flat", label: "No change" },
        { value: "huge", label: "Up more than 10× (shown as ×)" },
        { value: "noPrevious", label: "No previous period (nothing)" },
      ],
      "upGood",
      { when: { detail: ["trend"] } },
    ),
    since: control.boolean("With “vs prior 30 days”", true, { when: { detail: ["trend"] } }),
    label: control.text("Label", "Chats"),
    value: control.text("Value", "1,204"),
  },
  presets: [
    { label: "Cost going up", values: { label: "Cost", value: "$412.38", change: "upBad" } },
    { label: "Large number, narrow", values: { value: `$${shape.numbers[5]}.00` }, width: 120, note: "A value wider than its column runs past it: it never wraps or truncates." },
    { label: "Long label, narrow", values: { label: text.sentences }, width: 140 },
  ],
  render: (ctx) => {
    const change = ctx.get("change")
    const pairs: Readonly<Record<string, readonly [number, number | undefined, boolean]>> = {
      upGood: [1204, 980, true],
      upBad: [412, 301, false],
      down: [640, 980, true],
      flat: [980, 980, true],
      huge: [12_400, 9, true],
      noPrevious: [1204, undefined, true],
    }
    const pair = pairs[change] ?? pairs["upGood"]!
    const detail = ctx.is("detail", "none") ? undefined : ctx.is("detail", "text") ? "12.4% failed" : (
      <Trend
        current={pair[0]}
        previous={pair[1]}
        upIsGood={pair[2]}
        since={ctx.on("since") ? "vs prior 30\u00a0days" : undefined}
      />
    )
    return <Stat label={ctx.text("label")} value={ctx.text("value")} detail={detail} />
  },
})

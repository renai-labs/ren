import { useState } from "react"
import { PeriodSelect } from "../../../../src/components/period-select.js"
import { periods as keyPeriods } from "../../../../src/features/inference-keys/periods.js"
import { Insights } from "../../../../src/lib/insights.js"
import { control, story } from "../../kit/story.js"

interface Option {
  readonly value: string
  readonly label: string
}

const sets: Readonly<Record<string, ReadonlyArray<Option>>> = {
  insights: Insights.periods,
  keys: keyPeriods,
}

function Period(props: { options: ReadonlyArray<Option>; value: string; label: string | undefined }) {
  const [value, setValue] = useState(props.value)
  return <PeriodSelect value={value} options={props.options} onChange={setValue} label={props.label} />
}

export default story({
  title: "Period select",
  section: "Pickers",
  description:
    "The fixed-width select for a reporting period in a page's toolbar: the space overview and Usage (7, 30 or 90 days) and the inference keys page (plus All time). The options are the caller's constants.",
  source: ["packages/app/src/components/period-select.tsx"],
  dropped:
    "Data and Account (no request, no permission). Content and Quantity: every caller passes the product's own three or four labels, which all fit the 144px trigger.",
  controls: {
    options: control.select(
      "Options",
      [
        { value: "insights", label: "Overview and Usage (7, 30, 90 days)" },
        { value: "keys", label: "Inference keys (with All time)" },
      ],
      "insights",
    ),
    value: control.select(
      "Selected",
      [
        { value: "7d", label: "Last 7 days" },
        { value: "30d", label: "Last 30 days" },
        { value: "90d", label: "Last 90 days" },
        { value: "all", label: "All time (inference keys only)" },
      ],
      "30d",
    ),
    label: control.select(
      "Accessible name",
      [
        { value: "default", label: "Default (Period)" },
        { value: "usage", label: "Usage period" },
      ],
      "default",
    ),
    state: control.state([
      { value: "closed", label: "Closed" },
      { value: "open", label: "Open" },
    ]),
  },
  render: (ctx) => {
    const options = sets[ctx.get("options")] ?? Insights.periods
    const wanted = ctx.get("value")
    const value = options.some((option) => option.value === wanted) ? wanted : "30d"
    return (
      <Period
        key={`${ctx.get("options")}-${value}`}
        options={options}
        value={value}
        label={ctx.is("label", "usage") ? "Usage period" : undefined}
      />
    )
  },
  play: async (ctx, play) => {
    if (ctx.is("state", "closed")) return
    await play.click("[data-slot=select-trigger]")
    await play.find("[data-slot=select-content]")
  },
})

import { Progress, ProgressLabel, ProgressValue } from "@ren/ui/progress"
import { shape, text } from "../../kit/samples.js"
import { control, story } from "../../kit/story.js"

export default story({
  title: "Progress",
  section: "Data display",
  description:
    "A thin bar for how much of something is used or left: credits remaining on the billing page, a provider subscription's usage meters. The value and the meter's title come from billing and the provider connection.",
  source: ["packages/ui/src/components/progress.tsx"],
  dropped:
    "Data and Account (the caller passes the value). Indeterminate (no value): every caller passes a number. ProgressTrack and ProgressIndicator are drawn by Progress itself; callers recolour them through classes, as the Tone control does.",
  width: 360,
  controls: {
    value: control.number("Value (%)", 62, { min: 0, max: 100, step: 1, presets: [0, 1, 37, 62, 99, 100] }),
    tone: control.select(
      "Tone",
      [
        { value: "default", label: "Default" },
        { value: "meter", label: "Meter (chart colour, credits and usage)" },
        { value: "depleted", label: "Depleted (destructive)" },
      ],
      "meter",
    ),
    parts: control.select(
      "Label and value",
      [
        { value: "none", label: "None (aria-label only)" },
        { value: "parts", label: "ProgressLabel and ProgressValue" },
      ],
      "parts",
    ),
    label: control.text("Label", "5-hour limit", { when: { parts: ["parts"] } }),
  },
  presets: [
    { label: "Credits left", values: { parts: "none", value: 62 } },
    { label: "Depleted", values: { tone: "depleted", value: 0 } },
    { label: "Full", values: { value: 100 } },
    { label: "Long label, narrow", values: { label: text.sentences }, width: 320 },
    { label: "Right-to-left", values: { label: shape.rtl } },
  ],
  render: (ctx) => (
    <Progress
      value={ctx.number("value")}
      aria-label={ctx.is("parts", "none") ? "Credits remaining" : undefined}
      className={
        ctx.is("tone", "default")
          ? "w-full"
          : ctx.is("tone", "depleted")
            ? "w-full **:data-[slot=progress-indicator]:bg-destructive **:data-[slot=progress-track]:bg-secondary"
            : "w-full **:data-[slot=progress-indicator]:bg-chart-1 **:data-[slot=progress-track]:bg-secondary"
      }
    >
      {ctx.is("parts", "parts") ? (
        <>
          <ProgressLabel>{ctx.text("label")}</ProgressLabel>
          <ProgressValue />
        </>
      ) : null}
    </Progress>
  ),
})

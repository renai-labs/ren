import { StatusBadge, type StatusTone } from "../../../../src/components/status-badge.js"
import { StatusDot } from "../../../../src/components/status-dot.js"
import { statusLabel, type Status } from "../../../../src/lib/apps.js"
import { shape, text } from "../../kit/samples.js"
import { control, story } from "../../kit/story.js"

export default story({
  title: "Status badge",
  section: "Data display",
  description:
    "A coloured pill for a state in a table cell or a card (StatusBadge): connected, failed, build status, invoice status, a rule's allow or deny. Tone and label come from the caller's mapping of the API value.",
  source: ["packages/app/src/components/status-badge.tsx"],
  dropped: "Data and Account: the caller passes tone and label. Quantity: one badge.",
  controls: {
    tone: control.select(
      "Tone",
      [
        { value: "ok", label: "OK (green)" },
        { value: "warn", label: "Warning (amber)" },
        { value: "error", label: "Error (red)" },
        { value: "neutral", label: "Neutral" },
      ],
      "ok",
    ),
    cell: control.boolean("In a table cell, label truncated (apps table)", false),
    label: control.text("Label", "Connected"),
  },
  presets: [
    { label: "Failed build", values: { tone: "error", label: "Build failed" } },
    { label: "Not confirmed", values: { tone: "error", label: "3 not confirmed" } },
    { label: "Draft invoice", values: { tone: "neutral", label: "Draft" } },
    {
      label: "Long label in a cell",
      values: { label: text.sentences, cell: true },
      width: 160,
    },
    { label: "Right-to-left", values: { label: shape.rtl, tone: "warn" } },
  ],
  render: (ctx) => {
    const badge = (
      <StatusBadge
        tone={ctx.get<StatusTone>("tone")}
        className={ctx.on("cell") ? "max-w-full justify-start" : undefined}
      >
        {ctx.on("cell") ? <span className="truncate">{ctx.text("label")}</span> : ctx.text("label")}
      </StatusBadge>
    )
    return ctx.on("cell") ? <div className="flex w-full min-w-0 flex-col">{badge}</div> : badge
  },
})

export const Dot = story({
  title: "App status dot",
  section: "Apps",
  description:
    "The small dot before an app's connection state in the composer's apps menu (StatusDot): green when connected or on Ren credits, amber when expired or missing a connection. The status comes from the app and the member's app profiles.",
  source: ["packages/app/src/components/status-dot.tsx"],
  dropped: "Data, Account and Quantity: the caller passes the status; the label is the app's fixed copy.",
  controls: {
    status: control.select(
      "Status",
      [
        { value: "connected", label: "Connected" },
        { value: "credits", label: "Ren credits" },
        { value: "expired", label: "Expired" },
        { value: "missing", label: "Not connected" },
      ],
      "connected",
    ),
  },
  render: (ctx) => {
    const status = ctx.get<Status>("status")
    return (
      <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <StatusDot status={status} />
        {statusLabel[status]}
      </span>
    )
  },
})

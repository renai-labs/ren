import { formatCount, formatTokens, formatUsd, formatUsdRate } from "@ren/ui/format"
import {
  civilDate,
  formatClock,
  formatCountdown,
  formatDate,
  formatDateTime,
  formatInZone,
  formatShortDate,
  formatTimeInZone,
  formatUtcDate,
  localTimeZone,
  timeZones,
} from "@ren/ui/time"
import { control, story } from "../../kit/story.js"

const minute = 60_000
const offsets = {
  soon: 4 * minute,
  hours: 3 * 60 * minute + 20 * minute,
  days: 2 * 24 * 60 * minute + 5 * 60 * minute,
  past: -400 * 24 * 60 * minute,
  newYear: 0,
} as const

function Rows(props: { rows: ReadonlyArray<readonly [string, string]> }) {
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">
      {props.rows.map((row) => (
        <div key={row[0]} className="contents">
          <dt className="font-mono text-xs text-muted-foreground">{row[0]}</dt>
          <dd className="tabular-nums">{row[1]}</dd>
        </div>
      ))}
    </dl>
  )
}

export default story({
  title: "Dates and times",
  section: "Foundations",
  description:
    "How the app writes dates, times and countdowns: invoice dates (UTC), task and member dates, a message's time in the sender's zone, schedule runs, a usage meter's “in 3h”, the activity clock. Inputs are timestamps from the API; the stage clock is the recording time.",
  source: ["packages/ui/src/components/time.tsx"],
  dropped:
    "Data and Account (pure functions of a timestamp and a zone). formatCountdown for a past time: its one caller (usage meters) only asks for future resets.",
  width: 560,
  controls: {
    instant: control.select(
      "Timestamp",
      [
        { value: "soon", label: "In 4 minutes" },
        { value: "hours", label: "In 3 hours 20 minutes" },
        { value: "days", label: "In 2 days 5 hours" },
        { value: "past", label: "400 days ago" },
        { value: "newYear", label: "New Year's Eve, 23:30 UTC" },
      ],
      "hours",
    ),
    zone: control.select(
      "Time zone",
      ["UTC", "America/Los_Angeles", "Europe/Berlin", "Asia/Kolkata", "Asia/Kathmandu", "Pacific/Chatham"],
      "Europe/Berlin",
    ),
  },
  render: (ctx) => {
    const now = Date.now()
    const instant = ctx.is("instant", "newYear")
      ? new Date(Date.UTC(new Date(now).getUTCFullYear(), 11, 31, 23, 30))
      : new Date(now + offsets[ctx.get<keyof typeof offsets>("instant")])
    const iso = instant.toISOString()
    const zone = ctx.get("zone")
    return (
      <Rows
        rows={[
          ["formatDate", formatDate(iso)],
          ["formatUtcDate", formatUtcDate(iso)],
          ["formatShortDate", formatShortDate(iso)],
          ["formatDateTime", formatDateTime(iso)],
          ["formatClock", formatClock(instant)],
          ["formatCountdown", formatCountdown(iso, now)],
          ["formatInZone", formatInZone(iso, zone)],
          ["formatTimeInZone", formatTimeInZone(iso, zone)],
          ["civilDate", civilDate(instant)],
          ["localTimeZone", localTimeZone()],
          ["timeZones", `${timeZones().length} zones, first ${timeZones()[0]}`],
        ]}
      />
    )
  },
})

export const Numbers = story({
  title: "Amounts and counts",
  section: "Foundations",
  description:
    "How the app writes money, token counts and counts: usage and key spend (formatUsd), a tool's price per call (formatUsdRate), tokens used (formatTokens), activity counts (formatCount). Values come from usage, billing and the app registry.",
  source: ["packages/ui/src/components/format.tsx"],
  dropped: "Data and Account (pure functions of a number). Negative values: no caller passes one.",
  width: 480,
  controls: {
    value: control.number("Value", 12.5, {
      presets: [0, 0.004, 0.5, 12.5, 999.999, 9999.99, 10_000, 999_499, 999_500, 1_250_000, 12_500_000],
    }),
  },
  presets: [
    {
      label: "Just under a million tokens",
      values: { value: 999_600 },
      note: "Was “1000k” before the fix in format.tsx; now “1M”.",
    },
    {
      label: "Over a million dollars",
      values: { value: 1_250_000 },
      note: "formatUsd has no millions step: $1,250,000 reads “$1250k”.",
    },
  ],
  render: (ctx) => {
    const value = ctx.number("value")
    return (
      <Rows
        rows={[
          ["formatUsd", formatUsd(value)],
          ["formatUsdRate", formatUsdRate(value)],
          ["formatTokens", formatTokens(value)],
          ["formatCount", formatCount(value)],
        ]}
      />
    )
  },
})

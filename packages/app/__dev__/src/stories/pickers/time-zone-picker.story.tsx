import { useState } from "react"
import { TimeZonePicker } from "../../../../src/components/time-zone-picker.js"
import { control, story } from "../../kit/story.js"

const zones = {
  automatic: "",
  berlin: "Europe/Berlin",
  newYork: "America/New_York",
  long: "America/Argentina/Buenos_Aires",
  utc: "UTC",
} as const

function Zone(props: { value: string; automatic: boolean; variant: "outline" | "ghost"; className: string }) {
  const [value, setValue] = useState(props.value)
  return (
    <TimeZonePicker
      value={value}
      onChange={setValue}
      automatic={props.automatic}
      variant={props.variant}
      className={props.className}
    />
  )
}

const callers = {
  automation: { automatic: false, variant: "outline", className: "" },
  preferences: { automatic: true, variant: "ghost", className: "gap-2 text-muted-foreground" },
  preferencesDeep: { automatic: true, variant: "outline", className: "gap-2" },
} as const

export default story({
  title: "Time zone picker",
  section: "Pickers",
  description:
    "The searchable menu of every IANA time zone: an automation's schedule (always a zone) and Preferences (with Automatic, the browser's own zone). The list comes from the browser (Intl), not from the API.",
  source: ["packages/app/src/components/time-zone-picker.tsx"],
  dropped:
    "Data and Account (no request, no permission). Content: the zone names are the browser's own IANA list; the longest real one is an option of Current zone. Quantity: the list is always the full set (around 420).",
  controls: {
    caller: control.select(
      "Where",
      [
        { value: "automation", label: "Automation schedule (outline, no Automatic)" },
        { value: "preferences", label: "Preferences (ghost, with Automatic)" },
        { value: "preferencesDeep", label: "Preferences, deep settings look (outline, with Automatic)" },
      ],
      "automation",
    ),
    zone: control.select(
      "Current zone",
      [
        { value: "berlin", label: "Europe/Berlin" },
        { value: "newYork", label: "America/New_York (underscore shown as a space)" },
        { value: "utc", label: "UTC" },
        { value: "long", label: "America/Argentina/Buenos_Aires (one of the longest)" },
        { value: "automatic", label: "Automatic (only where Automatic is offered)" },
      ],
      "berlin",
    ),
    state: control.state([
      { value: "closed", label: "Closed" },
      { value: "open", label: "Open" },
      { value: "search", label: "Open, searching “york” (Automatic hidden)" },
      { value: "noMatch", label: "Open, search matches nothing" },
    ]),
  },
  presets: [
    { label: "Preferences, Automatic", values: { caller: "preferences", zone: "automatic", state: "open" } },
    {
      label: "Longest zone, narrow",
      values: { zone: "long" },
      width: 200,
      note: "The label truncates; the full zone is in the trigger's accessible name and in the open list.",
    },
  ],
  render: (ctx) => {
    const caller = callers[ctx.get<keyof typeof callers>("caller")]
    const zone = ctx.get<keyof typeof zones>("zone")
    return (
      <Zone
        key={`${ctx.get("caller")}-${zone}`}
        value={zones[zone]}
        automatic={caller.automatic}
        variant={caller.variant}
        className={caller.className}
      />
    )
  },
  play: async (ctx, play) => {
    if (ctx.is("state", "closed")) return
    await play.click("[data-slot=dropdown-menu-trigger]")
    const input = await play.find("[data-slot=menu-search] input")
    if (ctx.is("state", "search")) await play.type("york", input)
    if (ctx.is("state", "noMatch")) await play.type("Atlantis", input)
  },
})

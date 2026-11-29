import { IconCalendarEvent } from "@tabler/icons-react"
import { Button } from "@ren/ui/button"
import { useState } from "react"
import { DueDatePicker } from "../../../../src/components/due-date-picker.js"
import { control, story } from "../../kit/story.js"

const dates = {
  none: null,
  upcoming: "2026-12-08T12:00:00.000Z",
  today: "2026-11-28T12:00:00.000Z",
  overdue: "2026-11-24T12:00:00.000Z",
  far: "2027-06-15T12:00:00.000Z",
} as const

const shown = (value: string) =>
  new Date(value).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" })

function Due(props: { value: string | null }) {
  const [value, setValue] = useState(props.value)
  return (
    <DueDatePicker
      value={value}
      onChange={setValue}
      trigger={<Button variant="ghost" aria-label={value ? `Due date: ${shown(value)}` : "Set due date"} />}
    >
      <IconCalendarEvent />
      {value ? shown(value) : "Set due date"}
    </DueDatePicker>
  )
}

export default story({
  title: "Due date picker",
  section: "Pickers",
  description:
    "The calendar popover that sets a task's due date, from the task page's Due property and the new task dialog. It saves noon UTC of the picked day; Today picks the stage's today and Clear (only with a date) removes it.",
  source: ["packages/app/src/components/due-date-picker.tsx"],
  dropped:
    "Data and Account (no request; the caller decides whether the task can change). Content and Quantity (the calendar draws its own month). Overdue styling belongs to the caller's trigger, not to this picker.",
  controls: {
    value: control.select(
      "Due date",
      [
        { value: "none", label: "No date (no Clear button)" },
        { value: "upcoming", label: "Upcoming (Dec 8)" },
        { value: "today", label: "Today" },
        { value: "overdue", label: "Overdue (Nov 24)" },
        { value: "far", label: "Another month (Jun 2027)" },
      ],
      "upcoming",
    ),
    state: control.state([
      { value: "open", label: "Open" },
      { value: "closed", label: "Closed" },
    ]),
  },
  render: (ctx) => {
    const value = ctx.get<keyof typeof dates>("value")
    return <Due key={value} value={dates[value]} />
  },
  play: async (ctx, play) => {
    if (ctx.is("state", "closed")) return
    await play.click("[data-slot=popover-trigger]")
    await play.find("[data-slot=popover-content]")
  },
})

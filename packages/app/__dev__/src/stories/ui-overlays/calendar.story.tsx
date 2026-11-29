import { Calendar } from "@ren/ui/calendar"
import { Popover, PopoverContent, PopoverTrigger } from "@ren/ui/popover"
import { Button } from "@ren/ui/button"
import { useState, type ComponentProps } from "react"
import { control, story } from "../../kit/story.js"

interface DateRange {
  from: Date | undefined
  to?: Date | undefined
}

type Shared = Omit<ComponentProps<typeof Calendar>, "mode" | "selected" | "onSelect">

function Single(props: { initial: Date | undefined; shared: Shared }) {
  const [value, setValue] = useState(props.initial)
  return <Calendar {...props.shared} mode="single" selected={value} onSelect={setValue} />
}

function Range(props: { initial: DateRange; shared: Shared }) {
  const [value, setValue] = useState<DateRange | undefined>(props.initial)
  return <Calendar {...props.shared} mode="range" selected={value} onSelect={setValue} />
}

const day = (offset: number) => {
  const date = new Date()
  date.setHours(12, 0, 0, 0)
  date.setDate(date.getDate() + offset)
  return date
}

export default story({
  title: "Calendar",
  section: "Pickers",
  description:
    "The month grid in the due-date picker and the automation's one-off date: Calendar (react-day-picker) with CalendarDayButton for each day. It sits in a popover; today comes from the stage clock (28 Nov 2026).",
  source: ["packages/ui/src/components/calendar.tsx"],
  dropped:
    "Data and Account (the caller passes the selection). Range and multiple selection, dropdown captions, week numbers and two months have no caller in the app today; they are under Variants so the redesign can be judged on them anyway.",
  overlay: true,
  width: 720,
  height: 560,
  controls: {
    selection: control.select(
      "Selected",
      [
        { value: "none", label: "Nothing (no due date)" },
        { value: "today", label: "Today" },
        { value: "next-week", label: "A day next week" },
        { value: "next-month", label: "A day next month (month changes)" },
      ],
      "next-week",
    ),
    disablePast: control.boolean("Past days disabled (automation date)", false),
    outside: control.boolean("Days of the next and previous month", true),
    mode: control.select(
      "Mode",
      [
        { value: "single", label: "Single (every caller)" },
        { value: "range", label: "Range (no caller)" },
      ],
      "single",
      { group: "Variants" },
    ),
    caption: control.select(
      "Caption",
      [
        { value: "label", label: "Label (every caller)" },
        { value: "dropdown", label: "Month and year dropdowns (no caller)" },
      ],
      "label",
      { group: "Variants" },
    ),
    weeks: control.boolean("Week numbers (no caller)", false, { group: "Variants" }),
    months: control.select("Months shown", ["1", "2"], "1", { group: "Variants" }),
    host: control.select(
      "Where it sits",
      [
        { value: "popover", label: "In the due-date popover" },
        { value: "plain", label: "On the page" },
      ],
      "popover",
    ),
  },
  presets: [
    { label: "Automation date (past disabled)", values: { disablePast: true, selection: "none" } },
    { label: "Range", values: { mode: "range" } },
    { label: "Two months with week numbers", values: { months: "2", weeks: true } },
  ],
  render: (ctx) => {
    const selection = ctx.get("selection")
    const selected =
      selection === "today"
        ? day(0)
        : selection === "next-week"
          ? day(6)
          : selection === "next-month"
            ? day(35)
            : undefined
    const shared: Shared = {
      captionLayout: ctx.get<"label" | "dropdown">("caption"),
      showOutsideDays: ctx.on("outside"),
      showWeekNumber: ctx.on("weeks"),
      numberOfMonths: Number(ctx.get("months")),
      defaultMonth: selected ?? day(0),
      ...(ctx.on("disablePast") ? { disabled: { before: day(0) } } : {}),
      className: "p-0",
    }
    const calendar = ctx.is("mode", "range") ? (
      <Range initial={{ from: day(2), to: day(9) }} shared={shared} />
    ) : (
      <Single initial={selected} shared={shared} />
    )
    return (
      <div style={{ display: "grid", placeItems: "start center", height: 560, paddingTop: 48 }}>
        {ctx.is("host", "plain") ? (
          calendar
        ) : (
          <Popover defaultOpen>
            <PopoverTrigger render={<Button variant="outline" size="sm" />}>Due date</PopoverTrigger>
            <PopoverContent align="start" className="w-auto gap-2 p-3">
              {calendar}
            </PopoverContent>
          </Popover>
        )}
      </div>
    )
  },
})

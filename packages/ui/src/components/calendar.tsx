import type { ComponentProps } from "react"
import { cn } from "cn"
import {
  DayButton,
  DayPicker,
  getDefaultClassNames,
  type ClassNames,
  type DayButtonProps,
  type Locale,
} from "react-day-picker"

import { buttonVariants } from "#components/button"
import { IconChevronLeft, IconChevronRight, IconChevronDown } from "@tabler/icons-react"

const defaults: Readonly<Record<string, string>> = getDefaultClassNames()
const styles = {
  months: "relative flex flex-col gap-4 md:flex-row",
  month: "flex w-full flex-col gap-4",
  nav: "absolute inset-x-0 top-0 flex w-full items-center justify-between gap-1",
  month_caption: "flex h-(--cell-size) w-full items-center justify-center px-(--cell-size)",
  month_grid: "w-full border-collapse",
  weekdays: "flex",
  weekday: "flex-1 rounded-(--cell-radius) text-[0.8rem] font-normal text-muted-foreground select-none",
  week: "mt-2 flex w-full",
  today: "rounded-(--cell-radius) bg-muted text-foreground data-[selected=true]:rounded-none",
  outside: "text-muted-foreground aria-selected:text-muted-foreground",
  disabled: "text-muted-foreground opacity-50",
  hidden: "invisible",
} satisfies Partial<ClassNames>
const classes = Object.fromEntries(Object.entries(styles).map(([slot, style]) => [slot, cn(style, defaults[slot])]))
const chevrons = { left: IconChevronLeft, right: IconChevronRight, up: IconChevronDown, down: IconChevronDown }

function Calendar({
  className,
  classNames,
  showOutsideDays = true,
  components,
  ...props
}: ComponentProps<typeof DayPicker>) {
  const navigation = cn(
    buttonVariants({ variant: "ghost" }),
    "size-(--cell-size) p-0 select-none aria-disabled:opacity-50",
  )

  return (
    <DayPicker
      data-slot="calendar"
      showOutsideDays={showOutsideDays}
      classNames={{
        ...classes,
        button_previous: cn(navigation, defaults.button_previous),
        button_next: cn(navigation, defaults.button_next),
        caption_label: cn("text-sm font-medium select-none", defaults.caption_label),
        day: cn(
          "group/day relative aspect-square size-full rounded-(--cell-radius) p-0 text-center select-none [&:first-child[data-selected=true]_button]:rounded-l-(--cell-radius) [&:last-child[data-selected=true]_button]:rounded-r-(--cell-radius)",
          defaults.day,
        ),
        ...classNames,
        root: cn(
          classNames?.root ?? ["w-fit", defaults.root],
          "group/calendar bg-background p-2 [--cell-radius:var(--radius-md)] [--cell-size:--spacing(7)] in-data-[slot=card-content]:bg-transparent in-data-[slot=popover-content]:bg-transparent in-data-[slot=popover-content]:[--cell-radius:var(--ui-r-pill)] in-data-[slot=popover-content]:[--cell-size:28px]",
          String.raw`rtl:**:[.rdp-button\_next>svg]:rotate-180`,
          String.raw`rtl:**:[.rdp-button\_previous>svg]:rotate-180`,
          className,
        ),
      }}
      components={{
        Chevron: ({ className, orientation = "down", ...props }) => {
          const Icon = chevrons[orientation]
          return <Icon className={cn("size-4", className)} {...props} />
        },
        DayButton: CalendarDayButton,
        ...components,
      }}
      {...props}
    />
  )
}

function CalendarDayButton({
  className,
  day,
  modifiers,
  locale,
  ...props
}: DayButtonProps & { locale?: Partial<Locale> }) {
  return (
    <DayButton
      day={day}
      modifiers={modifiers}
      data-slot="button"
      data-variant="ghost"
      data-size="icon"
      data-day={day.isoDate}
      data-selected-single={modifiers.selected}
      className={cn(
        buttonVariants({ variant: "ghost", size: "icon" }),
        "relative isolate z-10 flex aspect-square size-auto w-full min-w-(--cell-size) flex-col gap-1 border-0 leading-none font-normal group-data-[focused=true]/day:relative group-data-[focused=true]/day:z-10 group-data-[focused=true]/day:border-ring group-data-[focused=true]/day:ring-[3px] group-data-[focused=true]/day:ring-ring/50 dark:hover:text-foreground [&>span]:text-xs [&>span]:opacity-70",
        "ui-round! ui-text-mini! ui-ink-secondary! tabular-nums in-data-[outside=true]:ui-ink-muted! data-[selected-single=true]:bg-(--ui-accent)! data-[selected-single=true]:ui-weight-medium! data-[selected-single=true]:text-(--ui-accent-fg)!",
        defaults.day,
        className,
      )}
      {...props}
    />
  )
}

export { Calendar }

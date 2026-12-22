import { cn } from "cn"
import { Number } from "effect"
import { useState, type KeyboardEvent } from "react"
import { Tooltip, TooltipContent, TooltipTrigger } from "@ren/ui/tooltip"
import { Keyboard } from "../platform/keyboard.js"

export type BarSeries = { readonly label: string; readonly fill: string; readonly swatch: string }

export type Bar = {
  readonly key: string
  readonly label: string
  readonly values: ReadonlyArray<number>
  readonly partial?: boolean | undefined
}

const niceSteps = [1, 2, 2.5, 5, 10]

function niceMax(max: number) {
  if (max <= 0) return 1
  const scale = 10 ** Math.floor(Math.log10(max))
  return (niceSteps.find((step) => step * scale >= max) ?? 10) * scale
}

export function BarChart(props: {
  label: string
  series: ReadonlyArray<BarSeries>
  bars: ReadonlyArray<Bar>
  format: (value: number) => string
  minStep?: number
  className?: string | undefined
}) {
  const range = niceMax(Math.max(0, ...props.bars.map((bar) => Number.sumAll(bar.values))))
  const interval = 2 * (props.minStep ?? 1)
  const top = Math.ceil(range / interval) * interval
  const last = props.bars.length - 1
  const [chosen, setChosen] = useState<number | null>(null)
  const current = Math.min(chosen ?? last, last)
  const step = (event: KeyboardEvent<HTMLButtonElement>) => {
    const next = Keyboard.destination(event.key, current, last, "horizontal")
    if (next === undefined) return
    event.preventDefault()
    event.currentTarget.parentElement?.querySelectorAll("button")[next]?.focus()
  }
  const columns = props.bars.map((bar, index) => {
    const title = `${bar.label}${bar.partial ? " (so far)" : ""}`
    let total = 0
    const segments = props.series.map((series, i) => {
      const value = bar.values[i] ?? 0
      total += value
      return value === 0 ? null : (
        <rect key={series.label} y={top - total} width="1" height={value} className={series.fill} />
      )
    })
    const details =
      props.series.length > 1
        ? props.series.map((item, i) => ({ label: item.label, value: props.format(bar.values[i] ?? 0) }))
        : [{ label: "", value: props.format(Number.sumAll(bar.values)) }]
    const describe = (divider: string) =>
      details.map((item) => (item.label ? `${item.label}${divider}${item.value}` : item.value))
    return (
      <Tooltip key={bar.key}>
        <TooltipTrigger
          type="button"
          tabIndex={index === current ? 0 : -1}
          aria-label={[title, ...describe(" ")].join(", ")}
          onFocus={() => setChosen(index)}
          onKeyDown={step}
          data-slot="bar-chart-bar"
          className="min-w-0 flex-1 rounded-sm px-px outline-none hover:bg-(--ui-hover) focus-visible:bg-(--ui-hover) focus-visible:outline-1 focus-visible:outline-offset-1 focus-visible:outline-(--ui-accent) focus-visible:outline-solid"
        >
          <svg
            viewBox={`0 0 1 ${top}`}
            preserveAspectRatio="none"
            aria-hidden
            className={cn("size-full", bar.partial && "opacity-50")}
          >
            {segments}
          </svg>
        </TooltipTrigger>
        <TooltipContent>
          <div className="flex flex-col gap-0.5 tabular-nums">
            <span className="font-medium">{title}</span>
            {describe(": ").map((text) => (
              <span key={text}>{text}</span>
            ))}
          </div>
        </TooltipContent>
      </Tooltip>
    )
  })
  return (
    <figure
      data-slot="bar-chart"
      className={cn("flex flex-col gap-2 ui-caption [&_div[aria-hidden]]:border-(--ui-line-2)", props.className)}
    >
      <figcaption className="sr-only">{props.label}</figcaption>
      <div className="flex h-40 gap-3">
        <div
          aria-hidden
          className="flex w-12 shrink-0 flex-col justify-between text-right text-xs whitespace-nowrap text-muted-foreground tabular-nums"
        >
          <span className="-translate-y-1/2">{props.format(top)}</span>
          <span>{props.format(top / 2)}</span>
          <span className="translate-y-1/2">{props.format(0)}</span>
        </div>
        <div className="relative min-w-0 flex-1">
          <div aria-hidden className="absolute inset-x-0 top-0 border-t border-dashed" />
          <div aria-hidden className="absolute inset-x-0 top-1/2 border-t border-dashed" />
          <div aria-hidden className="absolute inset-x-0 bottom-0 border-t" />
          <div className="absolute inset-0 flex gap-1">{columns}</div>
        </div>
      </div>
      <div aria-hidden className="flex min-h-lh justify-between ps-15 text-xs text-muted-foreground tabular-nums">
        <span>{props.bars.at(0)?.label}</span>
        <span>{props.bars.at(-1)?.label}</span>
      </div>
    </figure>
  )
}

export function ChartLegend(props: { series: ReadonlyArray<BarSeries>; totals?: ReadonlyArray<string> | undefined }) {
  return (
    <ul data-slot="chart-legend" className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
      {props.series.map((series, index) => (
        <li key={series.label} className="flex items-center gap-1.5">
          <span className={cn("size-2 rounded-sm", series.swatch)} />
          {series.label}
          {props.totals?.[index] ? (
            <span className="font-medium text-foreground tabular-nums">{props.totals[index]}</span>
          ) : null}
        </li>
      ))}
    </ul>
  )
}

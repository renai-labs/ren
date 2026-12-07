import { IconInfoCircle, IconPlus, IconTable } from "@tabler/icons-react"
import { useEffect, useRef, useState } from "react"

type Group = "closed" | "open" | "production"

interface Point {
  id: string
  name: string
  group: Group
  cost: number
  f1: number
  costExact: boolean
  f1Exact: boolean
  note?: string
  hollow?: boolean
  label?: { text: string; dx: number; dy: number; anchor: "start" | "middle" | "end" }
}

const GROUPS: { id: Group; label: string; color: string }[] = [
  { id: "closed", label: "Closed frontier", color: "var(--chart-closed)" },
  { id: "open", label: "Open-weight", color: "var(--chart-open)" },
  { id: "production", label: "In production at Uber", color: "var(--chart-production)" },
]

const POINTS: Point[] = [
  {
    id: "frontier-a",
    name: "Frontier Model A",
    group: "closed",
    cost: 2.42,
    f1: 0.483,
    costExact: true,
    f1Exact: true,
    label: { text: "Frontier Model A", dx: 10, dy: -14, anchor: "end" },
  },
  {
    id: "frontier-b-1",
    name: "Frontier Model B, first harness",
    group: "closed",
    cost: 2.22,
    f1: 0.475,
    costExact: true,
    f1Exact: false,
    note: "Same model as the $0.94 point, in a different harness.",
  },
  {
    id: "frontier-b-2",
    name: "Frontier Model B, second harness",
    group: "closed",
    cost: 0.94,
    f1: 0.469,
    costExact: true,
    f1Exact: false,
    note: "Same model as the $2.22 point, in a different harness.",
    label: { text: "Frontier Model B, two harnesses", dx: 4, dy: 22, anchor: "start" },
  },
  {
    id: "closed-other",
    name: "Closed frontier model",
    group: "closed",
    cost: 1.06,
    f1: 0.395,
    costExact: false,
    f1Exact: false,
    label: { text: "Closed frontier model", dx: 12, dy: 4, anchor: "start" },
  },
  {
    id: "frontier-c",
    name: "Frontier Model C",
    group: "production",
    cost: 0.47,
    f1: 0.5,
    costExact: true,
    f1Exact: true,
    note: "The configuration Uber runs in production.",
    label: { text: "Frontier Model C · what Uber runs", dx: -12, dy: -12, anchor: "end" },
  },
  {
    id: "production-other",
    hollow: true,
    name: "Frontier Model C, other configuration",
    group: "production",
    cost: 0.46,
    f1: 0.481,
    costExact: false,
    f1Exact: false,
    label: { text: "Frontier Model C, other setup", dx: 12, dy: -4, anchor: "start" },
  },
  {
    id: "open-a",
    name: "Open-Weight Model A",
    group: "open",
    cost: 0.28,
    f1: 0.48,
    costExact: true,
    f1Exact: true,
    label: { text: "Open-Weight Model A", dx: -12, dy: 4, anchor: "end" },
  },
  {
    id: "open-b-1",
    name: "Open-Weight Model B",
    group: "open",
    cost: 0.36,
    f1: 0.457,
    costExact: false,
    f1Exact: false,
    note: "Uber’s chart labels this point and the $0.26 point together.",
    label: { text: "Open-Weight Model B, two setups", dx: -4, dy: 24, anchor: "start" },
  },
  {
    id: "open-b-2",
    name: "Open-Weight Model B",
    group: "open",
    cost: 0.26,
    f1: 0.457,
    costExact: false,
    f1Exact: false,
    note: "Uber’s chart labels this point and the $0.36 point together.",
  },
  {
    id: "open-c",
    name: "Open-Weight Model C",
    group: "open",
    cost: 0.06,
    f1: 0.31,
    costExact: true,
    f1Exact: true,
    note: "The cheapest configuration.",
    label: { text: "Open-Weight Model C", dx: 12, dy: 4, anchor: "start" },
  },
]

const FRONTIER = ["open-c", "open-b-2", "open-a", "frontier-c"]
const HARNESSES = ["frontier-b-2", "frontier-b-1"]
const X_TICKS = [0.05, 0.1, 0.2, 0.5, 1, 2]
const Y_TICKS = [0.25, 0.3, 0.35, 0.4, 0.45, 0.5, 0.55]
const COST_RANGE = { min: 0.04, max: 3 }
const F1_RANGE = { min: 0.25, max: 0.55 }
const MARGIN = { top: 16, right: 16, bottom: 48, left: 56 }

const median = (values: number[]) => {
  const sorted = values.toSorted((a, b) => a - b)
  const middle = sorted.length / 2
  return ((sorted.at(Math.floor(middle - 0.5)) ?? 0) + (sorted.at(Math.ceil(middle - 0.5)) ?? 0)) / 2
}
const MEDIAN_COST = median(POINTS.map((point) => point.cost))
const MEDIAN_F1 = median(POINTS.map((point) => point.f1))

const POINT_BY_ID = new Map(POINTS.map((point) => [point.id, point]))
const GROUP_BY_ID = new Map(GROUPS.map((group) => [group.id, group]))

const round = (value: number) => Math.round(value * 100) / 100
const money = (cost: number) => `$${cost.toFixed(2)}`
const approx = (exact: boolean) => (exact ? "" : "≈ ")
const groupOf = (id: Group) => GROUP_BY_ID.get(id)

function DataTable() {
  return (
    <div className="mt-6 overflow-x-auto overscroll-x-contain">
      <table className="w-full l-small tabular-nums">
        <thead>
          <tr className="text-left text-l-muted">
            <th className="py-2 pr-4 font-normal">Configuration</th>
            <th className="py-2 pr-4 font-normal">Group</th>
            <th className="py-2 pr-4 text-right font-normal">Cost per review</th>
            <th className="py-2 text-right font-normal">F1</th>
          </tr>
        </thead>
        <tbody>
          {POINTS.toSorted((a, b) => b.f1 - a.f1).map((point) => (
            <tr key={point.id} className="border-t border-l-line text-l-fg">
              <td className="py-2.5 pr-4">{point.name}</td>
              <td className="py-2.5 pr-4 text-l-muted">
                <span className="flex items-center gap-2">
                  <span
                    aria-hidden="true"
                    className="size-2 rounded-full"
                    style={{ background: groupOf(point.group)?.color }}
                  />
                  {groupOf(point.group)?.label}
                </span>
              </td>
              <td className="py-2.5 pr-4 text-right">
                {approx(point.costExact)}
                {money(point.cost)}
              </td>
              <td className="py-2.5 text-right">
                {approx(point.f1Exact)}
                {point.f1.toFixed(3)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export function UReviewChart() {
  const frame = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(720)
  const [active, setActive] = useState<string | undefined>(undefined)
  const [hidden, setHidden] = useState<Group[]>([])
  const [asTable, setAsTable] = useState(false)

  useEffect(() => {
    const element = frame.current
    if (!element) return
    const observer = new ResizeObserver((entries) => setWidth(Math.round(entries.at(0)?.contentRect.width ?? 720)))
    observer.observe(element)
    return () => observer.disconnect()
  }, [asTable])

  const labelled = width >= 600
  const height = labelled ? 420 : 300
  const plotWidth = width - MARGIN.left - MARGIN.right
  const plotHeight = height - MARGIN.top - MARGIN.bottom
  const x = (cost: number) =>
    round(MARGIN.left + (Math.log(cost / COST_RANGE.min) / Math.log(COST_RANGE.max / COST_RANGE.min)) * plotWidth)
  const y = (f1: number) => round(MARGIN.top + (1 - (f1 - F1_RANGE.min) / (F1_RANGE.max - F1_RANGE.min)) * plotHeight)
  const visible = POINTS.filter((point) => !hidden.includes(point.group))
  const line = (ids: string[]) =>
    ids
      .flatMap((id) => POINT_BY_ID.get(id) ?? [])
      .map((point, index) => `${index === 0 ? "M" : "L"}${x(point.cost)},${y(point.f1)}`)
      .join(" ")
  const shown = visible.find((point) => point.id === active)
  const toggle = (id: Group) =>
    setHidden((previous) => (previous.includes(id) ? previous.filter((each) => each !== id) : [...previous, id]))

  return (
    <div className="[--chart-closed:oklch(0.68_0.13_250)] [--chart-open:oklch(0.82_0.15_75)] [--chart-production:oklch(0.74_0.17_155)] [--chart-quadrant:color-mix(in_oklch,var(--l-fg)_5%,transparent)] [[data-theme=light]_&]:[--chart-closed:oklch(0.52_0.15_250)] [[data-theme=light]_&]:[--chart-open:oklch(0.66_0.16_60)] [[data-theme=light]_&]:[--chart-production:oklch(0.55_0.14_155)] [[data-theme=light]_&]:[--chart-quadrant:color-mix(in_oklch,var(--l-fg)_4%,transparent)]">
      <div className="flex items-start justify-between gap-6">
        <div>
          <p className="text-xl/7 tracking-[-0.02em] text-l-fg">Review quality vs. cost per review</p>
          <p className="mt-1 max-w-[30rem] l-small text-l-muted">
            F1 against human reviewers vs. average cost per review (USD), for 10 configurations on Uber’s uReview
            benchmark
          </p>
        </div>
        <button
          type="button"
          aria-pressed={asTable}
          aria-label="Show as table"
          onClick={() => setAsTable((previous) => !previous)}
          className="grid size-9 shrink-0 place-items-center rounded-lg text-l-muted transition-colors-quick hover:bg-l-soft hover:text-l-fg focus-visible:outline-2 focus-visible:outline-l-muted aria-pressed:bg-l-soft aria-pressed:text-l-fg"
        >
          <IconTable aria-hidden="true" size={18} stroke={1.5} />
        </button>
      </div>

      {asTable ? (
        <DataTable />
      ) : (
        <>
          <div className="mt-6 flex flex-wrap items-center gap-x-5 gap-y-2 l-small text-l-fg">
            <span aria-hidden="true" className="flex items-center gap-2">
              <span className="h-3 w-4 rounded-[2px] bg-(--chart-quadrant)" />
              Most attractive quadrant
            </span>
            <span aria-hidden="true" className="flex items-center gap-2">
              <svg width="20" height="4" className="text-l-fg">
                <line
                  x1="1"
                  x2="19"
                  y1="2"
                  y2="2"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeDasharray="0 4"
                  strokeLinecap="round"
                />
              </svg>
              Pareto line
            </span>
            <fieldset className="-mx-2 flex flex-wrap gap-x-1 gap-y-1">
              <legend className="sr-only">Show groups</legend>
              {GROUPS.map((group) => (
                <button
                  key={group.id}
                  type="button"
                  aria-pressed={!hidden.includes(group.id)}
                  onClick={() => toggle(group.id)}
                  className="flex items-center gap-2 rounded-md px-2 py-1 l-small text-l-fg transition-[background-color,opacity] duration-150 ease-out hover:bg-l-soft focus-visible:outline-2 focus-visible:outline-l-muted aria-[pressed=false]:opacity-40"
                >
                  <span aria-hidden="true" className="size-2.5 rounded-full" style={{ background: group.color }} />
                  {group.label}
                </button>
              ))}
            </fieldset>
          </div>

          <div ref={frame} className="relative mt-4">
            <svg
              width={width}
              height={height}
              viewBox={`0 0 ${width} ${height}`}
              aria-hidden="true"
              className="block max-w-full overflow-visible font-l-sans"
            >
              <rect
                aria-hidden="true"
                x={MARGIN.left}
                y={MARGIN.top}
                width={round(x(MEDIAN_COST) - MARGIN.left)}
                height={round(y(MEDIAN_F1) - MARGIN.top)}
                fill="var(--chart-quadrant)"
              />

              {Y_TICKS.map((value) => (
                <g key={value} aria-hidden="true">
                  <text
                    x={MARGIN.left - 10}
                    y={y(value)}
                    dy="0.32em"
                    textAnchor="end"
                    className="fill-l-muted text-[11px] tabular-nums"
                  >
                    {Math.round(value * 100)}
                  </text>
                </g>
              ))}
              {X_TICKS.map((value) => (
                <g key={value} aria-hidden="true">
                  <text
                    x={x(value)}
                    y={MARGIN.top + plotHeight + 20}
                    textAnchor="middle"
                    className="fill-l-muted text-[11px] tabular-nums"
                  >
                    {`$${value}`}
                  </text>
                </g>
              ))}
              <text
                aria-hidden="true"
                x={MARGIN.left + plotWidth / 2}
                y={height - 4}
                textAnchor="middle"
                className="fill-l-fg text-xs"
              >
                Cost per review (USD, log scale)
              </text>
              <text
                aria-hidden="true"
                transform={`translate(14 ${round(MARGIN.top + plotHeight / 2)}) rotate(-90)`}
                textAnchor="middle"
                className="fill-l-fg text-xs"
              >
                F1 vs. human reviewers (×100)
              </text>

              {hidden.includes("closed") ? null : (
                <path
                  aria-hidden="true"
                  d={line(HARNESSES)}
                  fill="none"
                  stroke="var(--chart-closed)"
                  strokeWidth={1.5}
                  strokeDasharray="4 4"
                  opacity={0.6}
                />
              )}
              <path
                aria-hidden="true"
                d={line(FRONTIER)}
                fill="none"
                className="stroke-l-fg"
                strokeWidth={2}
                strokeDasharray="0 5"
                strokeLinecap="round"
              />

              {visible.map((point) => (
                <g key={point.id}>
                  <circle
                    aria-hidden="true"
                    cx={x(point.cost)}
                    cy={y(point.f1)}
                    r={Math.max(active === point.id ? 8 : 0, point.hollow ? 5.5 : 6.5)}
                    fill={point.hollow ? "var(--l-bg)" : groupOf(point.group)?.color}
                    stroke={point.hollow ? groupOf(point.group)?.color : undefined}
                    strokeWidth={point.hollow ? 2 : undefined}
                    className="pointer-events-none transition-[r] duration-150 ease-out"
                  />
                  {active === point.id ? (
                    <circle
                      aria-hidden="true"
                      cx={x(point.cost)}
                      cy={y(point.f1)}
                      r={12}
                      fill="none"
                      stroke={groupOf(point.group)?.color}
                      strokeWidth={1.5}
                      className="pointer-events-none"
                    />
                  ) : null}
                  {labelled && point.label ? (
                    <text
                      aria-hidden="true"
                      x={x(point.cost) + point.label.dx}
                      y={y(point.f1) + point.label.dy}
                      textAnchor={point.label.anchor}
                      className="pointer-events-none fill-l-fg text-[11px]"
                    >
                      {point.label.text}
                    </text>
                  ) : null}
                </g>
              ))}
            </svg>

            {visible.map((point) => (
              <button
                key={point.id}
                type="button"
                aria-label={`${point.name}: ${point.costExact ? "" : "about "}${money(point.cost)} per review, F1 ${point.f1Exact ? "" : "about "}${point.f1.toFixed(3)}`}
                className="absolute size-7 -translate-x-1/2 -translate-y-1/2 cursor-pointer rounded-full focus-visible:outline-2 focus-visible:outline-l-fg"
                style={{ left: x(point.cost), top: y(point.f1) }}
                onPointerEnter={() => setActive(point.id)}
                onPointerLeave={(event) => {
                  if (event.pointerType === "mouse") setActive(undefined)
                }}
                onFocus={() => setActive(point.id)}
                onBlur={() => setActive(undefined)}
                onClick={() => setActive((previous) => (previous === point.id ? undefined : point.id))}
              />
            ))}

            {shown ? (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute z-10 w-max max-w-64 -translate-x-1/2 -translate-y-full rounded-lg bg-l-bg px-3 py-2 shadow-[0_0_0_1px_var(--l-line),0_8px_24px_rgb(0_0_0/0.25)]"
                style={{ left: Math.min(Math.max(x(shown.cost), 120), width - 120), top: y(shown.f1) - 16 }}
              >
                <p className="flex items-center gap-2 l-label text-l-fg">
                  <span className="size-2 rounded-full" style={{ background: groupOf(shown.group)?.color }} />
                  {shown.name}
                </p>
                <p className="mt-1 l-small text-l-muted tabular-nums">
                  {approx(shown.costExact)}
                  {money(shown.cost)} per review · F1 {approx(shown.f1Exact)}
                  {shown.f1.toFixed(3)}
                </p>
                {shown.note ? <p className="mt-1 l-small text-l-muted">{shown.note}</p> : null}
              </div>
            ) : null}
          </div>
        </>
      )}

      <details className="group mt-4">
        <summary className="flex w-fit cursor-pointer list-none items-center gap-2 py-2 l-small text-l-muted transition-colors-quick hover:text-l-fg [&::-webkit-details-marker]:hidden">
          <span className="flex items-center gap-2">
            <IconInfoCircle aria-hidden="true" size={16} stroke={1.5} />
            How to read this chart
          </span>
          <IconPlus
            aria-hidden="true"
            size={14}
            stroke={1.5}
            className="transition-[rotate] duration-200 ease-out group-open:rotate-45"
          />
        </summary>
        <ul className="flex flex-col gap-2 pb-4 l-small text-l-muted">
          <li>Each dot is one model in one harness. Higher is closer to human reviewers; further left is cheaper.</li>
          <li>
            The shaded area holds configurations that cost less than the median ({money(MEDIAN_COST)}) and score above
            the median F1 ({MEDIAN_F1.toFixed(3)}).
          </li>
          <li>The dotted Pareto line is Uber’s: it joins the configurations with the best quality for their cost.</li>
          <li>Uber labels only some values. ≈ marks a value read off its chart.</li>
        </ul>
      </details>
    </div>
  )
}

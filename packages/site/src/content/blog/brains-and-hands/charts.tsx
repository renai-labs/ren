import { useEffect, useRef, useState, type CSSProperties } from "react"

const NAME: Record<string, string> = {
  ec2: "EC2",
  e2b: "E2B",
  do: "DO",
  mac: "Mac",
}
const COLOR: Record<string, string> = {
  ec2: "var(--chart-ec2)",
  e2b: "var(--chart-e2b)",
  do: "var(--chart-do)",
  mac: "var(--chart-mac)",
}
const TIERS = ["Colocated", "Same provider", "Across providers", "Laptop and cloud"]
const EASE = "cubic-bezier(0.165, 0.84, 0.44, 1)"
const THEME =
  "[--chart-limit:oklch(0.65_0.2_25)] [--chart-ec2:oklch(0.74_0.15_150)] [--chart-e2b:oklch(0.7_0.15_255)] [--chart-do:oklch(0.76_0.14_60)] [--chart-mac:oklch(0.7_0_0)] [[data-theme=light]_&]:[--chart-ec2:oklch(0.5_0.12_150)] [[data-theme=light]_&]:[--chart-e2b:oklch(0.62_0.17_255)] [[data-theme=light]_&]:[--chart-do:oklch(0.64_0.14_55)] [[data-theme=light]_&]:[--chart-mac:oklch(0.62_0_0)]"

const brainOf = (pair: string) => pair.split("+").at(0) ?? ""
const handOf = (pair: string) => pair.split("+").at(1) ?? ""
const label = (pair: string) =>
  handOf(pair) === "own"
    ? `${NAME[brainOf(pair)]}, colocated`
    : `${NAME[brainOf(pair)]} brain, ${NAME[handOf(pair)]} hand`
const tierOf = (pair: string) => {
  if (handOf(pair) === "own") return 0
  if (brainOf(pair) === handOf(pair)) return 1
  return brainOf(pair) === "mac" || handOf(pair) === "mac" ? 3 : 2
}

function useFrame() {
  const frame = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(680)
  const [seen, setSeen] = useState(false)
  useEffect(() => {
    const element = frame.current
    if (!element) return
    const resize = new ResizeObserver((entries) => setWidth(Math.round(entries.at(0)?.contentRect.width ?? 680)))
    const view = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) setSeen(true)
      },
      { threshold: 0.3 },
    )
    resize.observe(element)
    view.observe(element)
    return () => {
      resize.disconnect()
      view.disconnect()
    }
  }, [])
  return { frame, width, seen }
}

const grow = ({ seen, delay }: { seen: boolean; delay: number }) => ({
  transform: seen ? "scaleX(1)" : "scaleX(0)",
  transformBox: "fill-box" as const,
  transformOrigin: "left center",
  transition: `transform 450ms ${EASE} ${delay}ms`,
})
const fade = ({ seen, delay }: { seen: boolean; delay: number }) => ({
  opacity: seen ? 1 : 0,
  transition: `opacity 240ms ease-out ${delay}ms`,
})

interface Row {
  pair: string
  name?: string
  total: number
  part?: number
  note?: string
  text?: string
}

function Bars(props: {
  rows: Row[]
  max: number
  step: number
  unit: (value: number) => string
  groups?: { names: string[]; of: (pair: string) => number }
}) {
  const groupOf = props.groups?.of ?? tierOf
  const names = props.groups?.names ?? TIERS
  const { frame, width, seen } = useFrame()
  const wide = width >= 560
  const rowHeight = 30
  const gap = 18
  const left = wide ? 240 : 160
  const right = 110
  const rows = props.rows.toSorted((a, b) => groupOf(a.pair) - groupOf(b.pair) || a.total - b.total)
  const groups = new Set(rows.map((row) => groupOf(row.pair))).size
  const height = rows.length * rowHeight + (groups - 1) * gap + 30
  const x = (value: number) => left + (value / props.max) * (width - left - right)
  const ticks = Array.from({ length: Math.floor(props.max / props.step) + 1 }, (_, index) => index * props.step)
  const placed = rows.reduce<{ row: Row; index: number; y: number; first: boolean }[]>((done, row, index) => {
    const previous = done.at(-1)
    const first = !previous || groupOf(previous.row.pair) !== groupOf(row.pair)
    done.push({
      row,
      index,
      first,
      y: previous ? previous.y + rowHeight + (first ? gap : 0) : 0,
    })
    return done
  }, [])

  return (
    <div ref={frame} className="relative">
      <svg
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        aria-hidden="true"
        className="block max-w-full font-l-sans"
      >
        {ticks.map((tick) => (
          <g key={tick} style={fade({ seen, delay: 0 })}>
            <line x1={x(tick)} x2={x(tick)} y1={0} y2={height - 24} className="stroke-l-line" strokeDasharray="3 3" />
            <text x={x(tick)} y={height - 6} textAnchor="middle" className="fill-l-muted text-xs tabular-nums">
              {props.unit(tick)}
            </text>
          </g>
        ))}
        {placed.map((item) => {
          const color = COLOR[brainOf(item.row.pair)]
          const delay = 40 + 30 * item.index
          return (
            <g key={item.row.pair}>
              {wide && item.first ? (
                <text x={0} y={item.y + 19} className="fill-l-muted text-xs" style={fade({ seen, delay: 0 })}>
                  {names[groupOf(item.row.pair)]}
                </text>
              ) : null}
              <text
                x={left - 12}
                y={item.y + 19}
                textAnchor="end"
                className="fill-l-fg text-[13px]"
                style={fade({ seen, delay })}
              >
                {item.row.name ?? label(item.row.pair)}
              </text>
              <rect
                x={left}
                y={item.y + 5}
                width={Math.max(3, x(item.row.total) - left)}
                height={20}
                fill={color}
                opacity={item.row.part ? 0.4 : 1}
                style={grow({ seen, delay })}
              />
              {!item.row.part ? null : (
                <rect
                  x={left}
                  y={item.y + 5}
                  width={Math.max(2, x(item.row.part) - left)}
                  height={20}
                  fill={color}
                  style={grow({ seen, delay })}
                />
              )}
              <text
                x={x(item.row.total) + 8}
                y={item.y + 19}
                className="fill-l-fg text-[13px] tabular-nums"
                style={fade({ seen, delay: delay + 300 })}
              >
                {item.row.text ?? props.unit(item.row.total)}
                {item.row.note ? ` (${item.row.note})` : ""}
              </text>
            </g>
          )
        })}
      </svg>
    </div>
  )
}

const ms = (value: number) => (value >= 1000 ? `${(value / 1000).toLocaleString("en-US")} s` : `${value} ms`)

const FIRST_TOKEN: Record<"plain" | "mcp", Row[]> = {
  plain: [
    { pair: "ec2+own", total: 528, part: 33 },
    { pair: "e2b+own", total: 603, part: 39 },
    { pair: "mac+own", total: 846, part: 13 },
    { pair: "e2b+e2b", total: 783, part: 217 },
    { pair: "ec2+e2b", total: 778, part: 266 },
    { pair: "e2b+ec2", total: 929, part: 287 },
    { pair: "do+e2b", total: 1031, part: 154 },
    { pair: "do+ec2", total: 1052, part: 138 },
    { pair: "ec2+mac", total: 803, part: 251 },
    { pair: "e2b+mac", total: 829, part: 278 },
    { pair: "mac+ec2", total: 852, part: 76 },
    { pair: "mac+e2b", total: 945, part: 161 },
    { pair: "do+mac", total: 1097, part: 144 },
  ],
  mcp: [
    { pair: "ec2+own", total: 546, part: 34 },
    { pair: "e2b+own", total: 594, part: 41 },
    { pair: "mac+own", total: 822, part: 12 },
    { pair: "e2b+e2b", total: 967, part: 378 },
    { pair: "ec2+e2b", total: 1300, part: 758 },
    { pair: "do+ec2", total: 1365, part: 518 },
    { pair: "e2b+ec2", total: 1469, part: 863 },
    { pair: "do+e2b", total: 1993, part: 1253 },
    { pair: "ec2+mac", total: 2223, part: 1656 },
    { pair: "e2b+mac", total: 2811, part: 2161 },
    { pair: "mac+ec2", total: 2897, part: 2099 },
    { pair: "mac+e2b", total: 2968, part: 2117 },
    { pair: "do+mac", total: 3046, part: 2347 },
  ],
}

function Toggle<T extends string>(props: {
  legend: string
  options: [T, string][]
  value: T
  onChange: (value: T) => void
}) {
  return (
    <fieldset className="inline-flex flex-wrap rounded-lg bg-l-soft p-0.5">
      <legend className="sr-only">{props.legend}</legend>
      {props.options.map(([value, text]) => (
        <button
          key={value}
          type="button"
          aria-pressed={props.value === value}
          onClick={() => props.onChange(value)}
          className="rounded-md px-3 py-1 l-small text-l-muted transition-colors-quick hover:text-l-fg aria-pressed:bg-l-bg aria-pressed:text-l-fg aria-pressed:shadow-[0_1px_2px_rgb(0_0_0/0.08)]"
        >
          {text}
        </button>
      ))}
    </fieldset>
  )
}

export function FirstTokenChart() {
  const [mode, setMode] = useState<"plain" | "mcp">("plain")
  return (
    <div className={THEME}>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <Toggle
          legend="Prompt"
          options={[
            ["plain", "Plain prompt"],
            ["mcp", "With a stdio MCP server"],
          ]}
          value={mode}
          onChange={setMode}
        />
        <div aria-hidden="true" className="flex gap-4 l-small text-l-muted">
          <span className="flex items-center gap-2">
            <span className="h-2.5 w-3.5 rounded-[2px] bg-l-fg" />
            opencode
          </span>
          <span className="flex items-center gap-2">
            <span className="h-2.5 w-3.5 rounded-[2px] bg-l-fg opacity-40" />
            model and network
          </span>
        </div>
      </div>
      <div className="mt-6">
        <Bars
          key={mode}
          rows={FIRST_TOKEN[mode]}
          max={mode === "plain" ? 1500 : 3500}
          step={mode === "plain" ? 500 : 1000}
          unit={ms}
        />
      </div>
    </div>
  )
}

export function ToolCallChart() {
  return (
    <ZoneLine
      points={[
        ["mac+own", 9],
        ["e2b+own", 11],
        ["ec2+own", 12],
        ["e2b+e2b", 43],
        ["do+ec2", 90],
        ["e2b+ec2", 156],
        ["ec2+e2b", 162],
        ["do+e2b", 246],
        ["mac+ec2", 518],
        ["ec2+mac", 538],
        ["e2b+mac", 559],
        ["mac+e2b", 602],
        ["do+mac", 637],
      ]}
      max={700}
      step={100}
      unit={(value) => `${value} ms`}
    />
  )
}

const REPLAY: [string, number][] = [
  ["ec2+own", 1.9],
  ["e2b+own", 5.5],
  ["mac+own", 11.6],
  ["e2b+e2b", 8.4],
  ["do+ec2", 7.4],
  ["ec2+e2b", 14.9],
  ["do+e2b", 16.3],
  ["e2b+ec2", 21.8],
  ["do+mac", 47.5],
  ["ec2+mac", 47.5],
  ["e2b+mac", 52],
  ["mac+ec2", 63.2],
  ["mac+e2b", 66.6],
]

function ZoneLine(props: { points: [string, number][]; max: number; step: number; unit: (value: number) => string }) {
  const { frame, width, seen } = useFrame()
  const height = 380
  const left = 60
  const right = 12
  const top = 36
  const bottom = 56
  const max = props.max
  const gap = 0.8
  const zones = TIERS.map((name, tier) => ({
    name,
    points: props.points.filter(([pair]) => tierOf(pair) === tier).toSorted(([, first], [, second]) => first - second),
  }))
  const slot = (width - left - right) / (props.points.length + (zones.length - 1) * gap)
  const y = (value: number) => top + (1 - value / max) * (height - top - bottom)
  const placed = zones.map((zone, index) => {
    const start = left + slot * (zones.slice(0, index).reduce((sum, each) => sum + each.points.length, 0) + index * gap)
    return {
      name: zone.name,
      start,
      end: start + slot * zone.points.length,
      points: zone.points.map(([pair, value], at) => ({ pair, value, x: start + slot * (at + 0.5) })),
    }
  })
  const path = placed
    .flatMap((zone) => zone.points)
    .map((point, index) => `${index === 0 ? "M" : "L"}${point.x},${y(point.value)}`)
    .join(" ")
  return (
    <div className={THEME}>
      <div ref={frame} className="relative">
        <svg
          width={width}
          height={height}
          viewBox={`0 0 ${width} ${height}`}
          aria-hidden="true"
          className="block max-w-full font-l-sans"
        >
          {Array.from({ length: Math.floor(props.max / props.step) + 1 }, (_, index) => index * props.step).map(
            (tick) => (
              <g key={tick} style={fade({ seen, delay: 0 })}>
                <line
                  x1={left}
                  x2={width - right}
                  y1={y(tick)}
                  y2={y(tick)}
                  className="stroke-l-line"
                  strokeDasharray="3 3"
                />
                <text
                  x={left - 8}
                  y={y(tick)}
                  dy="0.32em"
                  textAnchor="end"
                  className="fill-l-muted text-xs tabular-nums"
                >
                  {props.unit(tick)}
                </text>
              </g>
            ),
          )}
          {placed.map((zone, index) => (
            <g key={zone.name} style={fade({ seen, delay: 0 })}>
              {index === 0 ? null : (
                <line
                  x1={zone.start - (slot * gap) / 2}
                  x2={zone.start - (slot * gap) / 2}
                  y1={top - 24}
                  y2={height - bottom + 40}
                  className="stroke-l-muted"
                  strokeDasharray="2 4"
                />
              )}
              <text x={(zone.start + zone.end) / 2} y={14} textAnchor="middle" className="fill-l-muted text-xs">
                {zone.name}
              </text>
            </g>
          ))}
          <path
            d={path}
            fill="none"
            className="stroke-l-fg"
            strokeWidth={1.5}
            opacity={0.5}
            style={{
              clipPath: seen ? "inset(0 0 0 0)" : "inset(0 100% 0 0)",
              transition: `clip-path 700ms ${EASE} 80ms`,
            }}
          />
          {placed.map((zone, index) =>
            zone.points.map((point, at) => {
              const hand = handOf(point.pair)
              return (
                <g key={point.pair} style={fade({ seen, delay: 200 + 120 * index + 40 * at })}>
                  <circle cx={point.x} cy={y(point.value)} r={5} fill={COLOR[brainOf(point.pair)]} />
                  <text
                    x={point.x}
                    y={y(point.value) - 12}
                    textAnchor="middle"
                    className="fill-l-fg text-[11px] tabular-nums"
                  >
                    {props.unit(point.value)}
                  </text>
                  <text x={point.x} y={height - bottom + 18} textAnchor="middle" className="fill-l-fg text-[11px]">
                    {NAME[brainOf(point.pair)]}
                  </text>
                  <text x={point.x} y={height - bottom + 32} textAnchor="middle" className="fill-l-muted text-[11px]">
                    {hand === "own" ? "same" : NAME[hand]}
                  </text>
                </g>
              )
            }),
          )}
          <text x={left - 8} y={height - bottom + 18} textAnchor="end" className="fill-l-muted text-[11px]">
            Brain
          </text>
          <text x={left - 8} y={height - bottom + 32} textAnchor="end" className="fill-l-muted text-[11px]">
            Hand
          </text>
        </svg>
      </div>
    </div>
  )
}

export function ReplayChart() {
  return <ZoneLine points={REPLAY} max={70} step={10} unit={(value) => `${value} s`} />
}

const DASH = { dashed: "5 4", dotted: "2 4" }

interface Series {
  name: string
  pair: string
  values: number[]
  line?: keyof typeof DASH
}

function Lines(props: {
  xs: string[]
  xTitle: string
  yTitle: string
  series: Series[]
  yMin: number
  yMax: number
  yTicks: number[]
  unit: (value: number) => string
  threshold?: number
}) {
  const { frame, width, seen } = useFrame()
  const height = 360
  const left = 56
  const right = width >= 560 ? 200 : 120
  const top = 32
  const bottom = 44
  const x = (index: number) => left + (index / (props.xs.length - 1)) * (width - left - right)
  const y = (value: number) =>
    top +
    (1 - (Math.log10(value) - Math.log10(props.yMin)) / (Math.log10(props.yMax) - Math.log10(props.yMin))) *
      (height - top - bottom)
  const ends = props.series
    .map((series) => ({
      series,
      y: y(series.values.at(-1) ?? props.yMin),
      x: x(series.values.length - 1),
    }))
    .toSorted((a, b) => a.y - b.y)
    .reduce<{ series: Series; y: number; x: number; tag: number }[]>((placed, end) => {
      placed.push({
        ...end,
        tag: Math.max(end.y, (placed.at(-1)?.tag ?? -99) + 22),
      })
      return placed
    }, [])

  return (
    <div ref={frame} className="relative">
      <svg
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        aria-hidden="true"
        className="block max-w-full overflow-visible font-l-sans"
      >
        {props.yTicks.map((tick) => (
          <g key={tick} style={fade({ seen, delay: 0 })}>
            <line
              x1={left}
              x2={width - right}
              y1={y(tick)}
              y2={y(tick)}
              className="stroke-l-line"
              strokeDasharray="3 3"
            />
            <text x={left - 8} y={y(tick)} dy="0.32em" textAnchor="end" className="fill-l-muted text-xs tabular-nums">
              {props.unit(tick)}
            </text>
          </g>
        ))}
        {!props.threshold ? null : (
          <g style={fade({ seen, delay: 0 })}>
            <line
              x1={left}
              x2={width - right}
              y1={y(props.threshold)}
              y2={y(props.threshold)}
              stroke="var(--chart-limit)"
              strokeWidth={2}
              strokeDasharray="8 5"
            />
            <rect x={left + 8} y={y(props.threshold) - 22} width={70} height={18} rx={4} fill="var(--chart-limit)" />
            <text x={left + 14} y={y(props.threshold) - 9} className="fill-white text-xs font-medium">
              {`${props.unit(props.threshold)} limit`}
            </text>
          </g>
        )}
        {props.xs.map((tick, index) => (
          <text
            key={tick}
            x={x(index)}
            y={height - 24}
            textAnchor="middle"
            className="fill-l-muted text-xs tabular-nums"
            style={fade({ seen, delay: 0 })}
          >
            {tick}
          </text>
        ))}
        <text x={(left + width - right) / 2} y={height - 4} textAnchor="middle" className="fill-l-fg text-xs">
          {props.xTitle}
        </text>
        <text x={0} y={12} className="fill-l-fg text-xs">
          {props.yTitle}
        </text>
        {props.series.map((series, at) => (
          <g key={series.name}>
            <path
              d={series.values.map((value, index) => `${index === 0 ? "M" : "L"}${x(index)},${y(value)}`).join(" ")}
              fill="none"
              stroke={COLOR[brainOf(series.pair)]}
              strokeWidth={2}
              strokeDasharray={series.line && DASH[series.line]}
              style={{
                clipPath: seen ? "inset(0 0 0 0)" : "inset(0 100% 0 0)",
                transition: `clip-path 600ms ${EASE} 80ms`,
              }}
            />
            {series.line === "dotted"
              ? null
              : series.values.map((value, index) => (
                  <circle
                    key={props.xs[index]}
                    cx={x(index)}
                    cy={y(value)}
                    r={3.5}
                    fill={COLOR[brainOf(series.pair)]}
                    style={fade({ seen, delay: 420 + 12 * (at * series.values.length + index) })}
                  />
                ))}
          </g>
        ))}
        {ends.map((end) => (
          <g key={end.series.name} style={fade({ seen, delay: 620 })}>
            <line
              x1={end.x}
              x2={width - right + 10}
              y1={end.y}
              y2={end.tag}
              stroke={COLOR[brainOf(end.series.pair)]}
              opacity={0.5}
            />
            <rect
              x={width - right + 10}
              y={end.tag - 9}
              width={end.series.name.length * 6.6 + 12}
              height={18}
              rx={4}
              fill={COLOR[brainOf(end.series.pair)]}
            />
            <text x={width - right + 16} y={end.tag + 4} className="fill-white text-xs font-medium">
              {end.series.name}
            </text>
          </g>
        ))}
      </svg>
    </div>
  )
}

export function SessionsChart() {
  const [view, setView] = useState<"count" | "curve">("count")
  return (
    <div className={THEME}>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <Toggle
          legend="View"
          options={[
            ["count", "Sessions per machine"],
            ["curve", "Extra wait by sessions"],
          ]}
          value={view}
          onChange={setView}
        />
        {view === "curve" ? (
          <div aria-hidden="true" className="flex gap-4 l-small text-l-muted">
            {(
              [
                ["colocated", undefined],
                ["near hand", DASH.dashed],
                ["far hand", DASH.dotted],
              ] as const
            ).map(([name, dash]) => (
              <span key={name} className="flex items-center gap-2">
                <svg width="18" height="4">
                  <line x1="0" x2="18" y1="2" y2="2" className="stroke-l-fg" strokeWidth="2" strokeDasharray={dash} />
                </svg>
                {name}
              </span>
            ))}
          </div>
        ) : (
          <div aria-hidden="true" className="flex gap-4 l-small text-l-muted">
            <span className="flex items-center gap-2">
              <span className="h-2.5 w-3.5 rounded-[2px] bg-l-fg" />
              responsive
            </span>
            <span className="flex items-center gap-2">
              <span className="h-2.5 w-3.5 rounded-[2px] bg-l-fg opacity-40" />
              no failures
            </span>
          </div>
        )}
      </div>
      <div className="mt-6">
        {view === "count" ? (
          <Bars
            rows={[
              { pair: "do+brain", name: "Durable Object brain", total: 1, note: "one session per object" },
              { pair: "ec2+brain", name: "EC2 brain", total: 16, part: 4, text: "4 and 16" },
              { pair: "e2b+brain", name: "E2B brain", total: 16, part: 4, text: "4 and 16" },
              { pair: "ec2+hand", name: "EC2 hand", total: 64, text: "64+, 3% CPU" },
              { pair: "e2b+hand", name: "E2B hand", total: 64, text: "64+, 7% CPU" },
            ]}
            groups={{ names: ["Brains", "Hands"], of: (pair) => (handOf(pair) === "hand" ? 1 : 0) }}
            max={64}
            step={16}
            unit={(value) => `${value}`}
          />
        ) : (
          <Lines
            xs={["1", "4", "16", "64"]}
            xTitle="Sessions at once"
            yTitle="p95 extra wait before the first token (log scale)"
            yMin={200}
            yMax={100_000}
            yTicks={[500, 1000, 2000, 5000, 10_000, 30_000, 100_000]}
            unit={ms}
            threshold={1500}
            series={[
              { name: "EC2, colocated", pair: "ec2+own", values: [400, 1300, 3800] },
              { name: "EC2, near hand", pair: "ec2+ec2", values: [500, 1200, 4200], line: "dashed" },
              { name: "EC2, far hand", pair: "ec2+ec2", values: [500, 1200, 4700], line: "dotted" },
              { name: "E2B, colocated", pair: "e2b+own", values: [500, 1400, 4400, 27_000] },
              { name: "E2B, near hand", pair: "e2b+e2b", values: [500, 1900, 4300, 76_000], line: "dashed" },
              { name: "E2B, far hand", pair: "e2b+ec2", values: [800, 1700, 5500, 82_000], line: "dotted" },
            ]}
          />
        )}
      </div>
    </div>
  )
}

export function StartChart() {
  const { frame, width, seen } = useFrame()
  const rows = [
    { label: "EC2 hand, running", value: 0.002, color: COLOR.ec2, text: "2 ms tool call" },
    { label: "Mac, running", value: 0.009, color: COLOR.mac, text: "9 ms tool call" },
    { label: "Paused E2B sandbox", value: 0.39, color: COLOR.e2b, text: "0.39 s (p95 0.64 s)" },
    { label: "Durable Object, cold", value: 0.74, color: COLOR.do, text: "0.74 s" },
    { label: "New E2B sandbox", value: 2.8, color: COLOR.e2b, text: "2.8 s (p95 3.1 s)" },
  ]
  const wide = width >= 560
  const left = wide ? 200 : 160
  const right = wide ? 190 : 120
  const height = rows.length * 34 + 30
  const x = (value: number) => left + (value / 4) * (width - left - right)
  return (
    <div className={THEME}>
      <div ref={frame} className="relative">
        <svg
          width={width}
          height={height}
          viewBox={`0 0 ${width} ${height}`}
          aria-hidden="true"
          className="block max-w-full font-l-sans"
        >
          {(wide ? [0, 1, 2, 3, 4] : [0, 2, 4]).map((tick) => (
            <g key={tick} style={fade({ seen, delay: 0 })}>
              <line x1={x(tick)} x2={x(tick)} y1={0} y2={height - 24} className="stroke-l-line" strokeDasharray="3 3" />
              <text x={x(tick)} y={height - 6} textAnchor="middle" className="fill-l-muted text-xs tabular-nums">
                {`${tick} s`}
              </text>
            </g>
          ))}
          {rows.map((row, index) => (
            <g key={row.label}>
              <text
                x={left - 12}
                y={index * 34 + 19}
                textAnchor="end"
                className="fill-l-fg text-[13px]"
                style={fade({ seen, delay: 40 + 30 * index })}
              >
                {row.label}
              </text>
              <rect
                x={left}
                y={index * 34 + 5}
                width={Math.max(3, x(row.value) - left)}
                height={20}
                fill={row.color}
                style={grow({ seen, delay: 40 + 30 * index })}
              />
              <text
                x={x(row.value) + 8}
                y={index * 34 + 19}
                className="fill-l-fg text-[13px] tabular-nums"
                style={fade({ seen, delay: 340 + 30 * index })}
              >
                {row.text}
              </text>
            </g>
          ))}
        </svg>
      </div>
    </div>
  )
}

const MONTH_HOURS = 720
const EC2_MONTH = MONTH_HOURS * 0.0494
const E2B_HOUR = 0.0828
const DO_MINUTE = ((60 * 128) / 1024) * 0.0000125
const SESSIONS = 1000
const BUSY_MINUTES = {
  five: 5,
  ten: 10,
  thirty: 30,
  hour: 60,
  threeHours: 180,
  fiveHours: 300,
  tenHours: 600,
  day: 1440,
}
const COST_PAIRS = [
  "ec2+own",
  "ec2+mac",
  "ec2+e2b",
  "mac+ec2",
  "do+ec2",
  "e2b+ec2",
  "do+mac",
  "e2b+own",
  "mac+e2b",
  "e2b+mac",
  "do+e2b",
  "e2b+e2b",
]
const alwaysOn = (pair: string) => brainOf(pair) === "ec2" || handOf(pair) === "ec2"

const E2B_AWAKE_HOURS: Record<number, { brain: number; hand: number }> = {
  5: { brain: 78.5, hand: 78.5 },
  10: { brain: 148.4, hand: 148.4 },
  30: { brain: 361.3, hand: 359.4 },
  60: { brain: 567.1, hand: 539.6 },
  180: { brain: 1181, hand: 709.2 },
  300: { brain: 1754.7, hand: 719.2 },
  600: { brain: 3111.1, hand: 720 },
  1440: { brain: 6780.5, hand: 720 },
}

const EC2_BRAINS: Record<number, number> = { 600: 2, 1440: 3 }

function monthly(pair: string, busyMinutes: number) {
  const awake = E2B_AWAKE_HOURS[busyMinutes] ?? { brain: 0, hand: 0 }
  const brain: Record<string, number> = {
    ec2: EC2_MONTH * (EC2_BRAINS[busyMinutes] ?? 1),
    e2b: awake.brain * E2B_HOUR,
    do: SESSIONS * busyMinutes * DO_MINUTE,
    mac: 0,
  }
  const hand: Record<string, number> = { ec2: EC2_MONTH, e2b: awake.hand * E2B_HOUR, mac: 0, own: 0 }
  return Math.round(((brain[brainOf(pair)] ?? 0) + (hand[handOf(pair)] ?? 0)) * 100) / 100
}

export function CostChart() {
  const { frame, width, seen } = useFrame()
  const [busy, setBusy] = useState<keyof typeof BUSY_MINUTES>("five")
  const height = 520
  const left = 60
  const right = 12
  const top = 36
  const bottom = 56
  const max = 700
  const gap = 1
  const byCost = (pairs: string[]) =>
    pairs.toSorted((first, second) => monthly(first, BUSY_MINUTES[busy]) - monthly(second, BUSY_MINUTES[busy]))
  const zones = [
    { name: "Always on", color: "var(--chart-limit)", pairs: byCost(COST_PAIRS.filter((pair) => alwaysOn(pair))) },
    { name: "Ephemeral", color: "var(--chart-e2b)", pairs: byCost(COST_PAIRS.filter((pair) => !alwaysOn(pair))) },
  ]
  const slot = (width - left - right) / (COST_PAIRS.length + gap)
  const y = (value: number) => top + (1 - value / max) * (height - top - bottom)
  const money = (value: number) => (value < 10 ? `$${value.toFixed(1)}` : `$${Math.round(value)}`)
  const placed = zones.map((zone, index) => {
    const start = left + slot * (index === 0 ? 0 : (zones.at(0)?.pairs.length ?? 0) + gap)
    return {
      name: zone.name,
      color: zone.color,
      start,
      end: start + slot * zone.pairs.length,
      points: zone.pairs.map((pair, at) => ({
        pair,
        x: start + slot * (at + 0.5),
        value: monthly(pair, BUSY_MINUTES[busy]),
      })),
    }
  })
  return (
    <div className={THEME}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <span className="l-small text-l-muted">Busy time per session</span>
        <Toggle
          legend="Busy time per session"
          options={[
            ["five", "5 min"],
            ["ten", "10 min"],
            ["thirty", "30 min"],
            ["hour", "1 h"],
            ["threeHours", "3 h"],
            ["fiveHours", "5 h"],
            ["tenHours", "10 h"],
            ["day", "24 h"],
          ]}
          value={busy}
          onChange={setBusy}
        />
      </div>
      <div ref={frame} className="relative mt-6">
        <svg
          width={width}
          height={height}
          viewBox={`0 0 ${width} ${height}`}
          aria-hidden="true"
          className="block max-w-full overflow-visible font-l-sans"
        >
          {[0, 1, 2, 3, 4, 5, 6, 7]
            .map((step) => (max / 7) * step)
            .map((tick) => (
              <g key={tick} style={fade({ seen, delay: 0 })}>
                <line
                  x1={left}
                  x2={width - right}
                  y1={y(tick)}
                  y2={y(tick)}
                  className="stroke-l-line"
                  strokeDasharray="3 3"
                />
                <text
                  x={left - 8}
                  y={y(tick)}
                  dy="0.32em"
                  textAnchor="end"
                  className="fill-l-muted text-xs tabular-nums"
                >
                  {`$${tick}`}
                </text>
              </g>
            ))}
          {placed.map((zone, index) => (
            <g key={zone.name}>
              {index === 0 ? null : (
                <line
                  x1={zone.start - (slot * gap) / 2}
                  x2={zone.start - (slot * gap) / 2}
                  y1={top - 24}
                  y2={height - bottom + 40}
                  className="stroke-l-muted"
                  strokeDasharray="2 4"
                />
              )}
              <text
                x={(zone.start + zone.end) / 2}
                y={14}
                textAnchor="middle"
                className="text-xs font-medium"
                fill={zone.color}
              >
                {zone.name}
              </text>
              <path
                key={busy}
                d={zone.points.map((point, at) => `${at === 0 ? "M" : "L"}${point.x},${y(point.value)}`).join(" ")}
                fill="none"
                stroke={zone.color}
                strokeWidth={2}
                strokeDasharray="4 4"
                style={fade({ seen, delay: 150 })}
              />
              {zone.points.map((point) => {
                const hand = handOf(point.pair)
                return (
                  <g key={point.pair}>
                    <g
                      style={{
                        transform: `translateY(${y(point.value)}px)`,
                        transition: `transform 450ms ${EASE}`,
                        opacity: seen ? 1 : 0,
                      }}
                    >
                      <circle cx={point.x} cy={0} r={5} fill={COLOR[brainOf(point.pair)]} />
                      <text x={point.x} y={-12} textAnchor="middle" className="fill-l-fg text-[11px] tabular-nums">
                        {money(point.value)}
                      </text>
                    </g>
                    <text x={point.x} y={height - bottom + 18} textAnchor="middle" className="fill-l-fg text-[11px]">
                      {NAME[brainOf(point.pair)]}
                    </text>
                    <text x={point.x} y={height - bottom + 32} textAnchor="middle" className="fill-l-muted text-[11px]">
                      {hand === "own" ? "same" : NAME[hand]}
                    </text>
                  </g>
                )
              })}
            </g>
          ))}
          <text x={left - 8} y={height - bottom + 18} textAnchor="end" className="fill-l-muted text-[11px]">
            Brain
          </text>
          <text x={left - 8} y={height - bottom + 32} textAnchor="end" className="fill-l-muted text-[11px]">
            Hand
          </text>
        </svg>
      </div>
    </div>
  )
}

type Point = [number, number]
type Point3 = [number, number, number]
type Part = "up" | "dying" | "gone" | "spawn" | "back"
type Tone = "plain" | "fault" | "restore"

const UNIT = 22
const SIN_AZIMUTH = Math.sqrt(3) / 2
const COS_AZIMUTH = 1 / 2
const SIN_ELEVATION = 1 / Math.sqrt(3)
const COS_ELEVATION = Math.sqrt(2 / 3)
const SCALE = UNIT / COS_ELEVATION
const iso = ([x, y, z]: Point3): Point => [
  (x * SIN_AZIMUTH - y * COS_AZIMUTH) * SCALE,
  ((x * COS_AZIMUTH + y * SIN_AZIMUTH) * SIN_ELEVATION - z * COS_ELEVATION) * SCALE,
]
const shift = ([x, y]: Point, [dx, dy]: Point): Point => [x + dx, y + dy]
const fixed = ([x, y]: Point) => `${x.toFixed(1)} ${y.toFixed(1)}`
const line = (from: Point, to: Point) => `M${fixed(from)}L${fixed(to)}`
const FIGURE_CSS = `
[data-bh=fig]{--bh-edge:color-mix(in oklab,var(--l-fg) 72%,transparent);--bh-faint:color-mix(in oklab,var(--l-fg) 24%,transparent);--bh-fault:oklch(0.6 0.2 25);--bh-restore:oklch(0.62 0.13 155)}
[data-bh=fig] svg path,[data-bh=fig] svg rect{vector-effect:non-scaling-stroke}
[data-bh=edge]{fill:none;stroke:var(--bh-edge);stroke-width:1;stroke-linejoin:round;stroke-linecap:round;transition:stroke .4s}
[data-bh=hidden]{fill:none;stroke:var(--bh-faint);stroke-width:1;stroke-dasharray:2 3;transition:stroke .4s}
[data-bh=node]{fill:var(--l-bg);stroke:var(--bh-edge);stroke-width:1;transition:fill .4s,stroke .4s}
[data-bh=cube][data-tone=fault] [data-bh=edge],[data-bh=cube][data-tone=fault] [data-bh=node]{stroke:var(--bh-fault)}
[data-bh=cube][data-tone=fault] [data-bh=node]{fill:var(--bh-fault)}
[data-bh=cube][data-tone=restore] [data-bh=edge],[data-bh=cube][data-tone=restore] [data-bh=node]{stroke:var(--bh-restore)}
[data-bh=cube][data-tone=restore] [data-bh=node]{fill:var(--bh-restore)}
[data-bh=session]{fill:var(--bh-edge);transition:fill .4s}
[data-bh=session][data-tone=fault]{fill:var(--bh-fault)}
[data-bh=wire]{fill:none;stroke:var(--bh-edge);stroke-width:1;stroke-dasharray:4 4;transition:stroke .4s,opacity .4s}
[data-bh=wire][data-flow]{animation:bh-flow .9s linear infinite}
[data-bh=wire][data-flow=back]{animation-direction:reverse}
[data-bh=wire][data-tone=fault]{stroke:var(--bh-fault)}
[data-bh=wire][data-tone=restore]{stroke:var(--bh-restore)}
[data-bh=cut]{fill:none;stroke:var(--bh-fault);stroke-width:1;stroke-linecap:round;transition:opacity .4s}
[data-bh=move]{transform-box:fill-box;transform-origin:center;transition:transform .7s cubic-bezier(.165,.84,.44,1),opacity .5s ease-out}
[data-bh=move][data-part=spawn]{transition:none}
[data-bh=move][data-part=back]{transition:transform 1.2s cubic-bezier(.165,.84,.44,1),opacity .6s ease-out}
[data-bh=shake]{animation:bh-shake .5s ease-in-out}
[data-bh=wire][data-move]{transition:d .7s cubic-bezier(.165,.84,.44,1),stroke .4s,opacity .4s}
[data-bh=name]{fill:var(--l-muted);font:500 4.6px "DM Mono",ui-monospace,monospace;letter-spacing:.08em;text-transform:uppercase}
@keyframes bh-flow{to{stroke-dashoffset:-8}}
@keyframes bh-shake{20%{transform:translateX(-2px)}40%{transform:translateX(2px)}60%{transform:translateX(-1.5px)}80%{transform:translateX(1.5px)}}
@media (prefers-reduced-motion:reduce){[data-bh=fig] *{animation:none!important;transition:none!important}}
`

function Cube(props: { at: Point3; size: Point3; tone?: Tone; nodes?: boolean }) {
  const [x, y, z] = props.at
  const [w, d, h] = props.size
  const v = (i: number, j: number, k: number) => iso([x + i * w, y + j * d, z + k * h])
  const front: [Point, Point][] = [
    [v(1, 0, 0), v(1, 1, 0)],
    [v(0, 1, 0), v(1, 1, 0)],
    [v(1, 0, 0), v(1, 0, 1)],
    [v(1, 1, 0), v(1, 1, 1)],
    [v(0, 1, 0), v(0, 1, 1)],
    [v(0, 0, 1), v(1, 0, 1)],
    [v(1, 0, 1), v(1, 1, 1)],
    [v(1, 1, 1), v(0, 1, 1)],
    [v(0, 1, 1), v(0, 0, 1)],
  ]
  const back: [Point, Point][] = [
    [v(0, 0, 0), v(1, 0, 0)],
    [v(0, 0, 0), v(0, 1, 0)],
    [v(0, 0, 0), v(0, 0, 1)],
  ]
  return (
    <g data-bh="cube" data-tone={props.tone ?? "plain"}>
      <path data-bh="hidden" d={back.map(([from, to]) => line(from, to)).join("")} />
      <path data-bh="edge" d={front.map(([from, to]) => line(from, to)).join("")} />
      {props.nodes
        ? [v(0, 0, 1), v(1, 0, 1), v(1, 1, 1), v(0, 1, 1)].map(([nodeX, nodeY]) => (
            <rect
              key={fixed([nodeX, nodeY])}
              data-bh="node"
              x={nodeX - 1.3}
              y={nodeY - 1.3}
              width={2.6}
              height={2.6}
              transform={`rotate(45 ${fixed([nodeX, nodeY])})`}
            />
          ))
        : null}
    </g>
  )
}

function Plates(props: { at: Point3; size: number }) {
  const [x, y, z] = props.at
  return (
    <g>
      {[0, 0.32, 0.64].map((lift) => (
        <Cube key={lift} at={[x, y, z + lift]} size={[props.size, props.size, 0.1]} />
      ))}
    </g>
  )
}

const moved = ([x, y]: Point): CSSProperties => ({
  transform: `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`,
})

function Wire(props: { d: string; flow?: "" | "back" | undefined; tone?: Tone; style?: CSSProperties }) {
  return (
    <path
      data-bh="wire"
      data-move=""
      data-flow={props.flow}
      data-tone={props.tone ?? "plain"}
      d={props.d}
      style={{ d: `path("${props.d}")`, ...props.style }}
    />
  )
}

function Cut(props: { at: Point; on: boolean }) {
  const [x, y] = props.at
  return (
    <path
      data-bh="cut"
      style={{ opacity: props.on ? 1 : 0 }}
      d={`M${x - 2.5} ${y - 2.5}L${x + 2.5} ${y + 2.5}M${x + 2.5} ${y - 2.5}L${x - 2.5} ${y + 2.5}`}
    />
  )
}

function Name(props: { at: Point; children: string; hidden?: boolean }) {
  const [x, y] = props.at
  return (
    <text
      x={x}
      y={y}
      textAnchor="middle"
      data-bh="name"
      style={{ opacity: props.hidden ? 0 : 1, transition: "opacity .4s" }}
    >
      {props.children}
    </text>
  )
}

interface IsolationFrame {
  ms: number
  step: number
  split: boolean
  leak: boolean
}

const ISOLATION_FRAMES: [IsolationFrame, ...IsolationFrame[]] = [
  { ms: 1400, step: 0, split: false, leak: false },
  { ms: 3000, step: 0, split: false, leak: true },
  { ms: 1600, step: 1, split: true, leak: false },
  { ms: 3000, step: 1, split: true, leak: true },
]
const [ISOLATION_START] = ISOLATION_FRAMES

const APART = 2

function Session(props: { at: Point; name: string; tone?: Tone }) {
  const [x, y] = props.at
  return (
    <g>
      <circle data-bh="session" data-tone={props.tone ?? "plain"} cx={x} cy={y} r={2.6} />
      <Name at={[x, y - 7]}>{props.name}</Name>
    </g>
  )
}

function IsolationScene(props: { frame: IsolationFrame }) {
  const { split, leak } = props.frame
  const shiftA = split ? -APART : 0
  const shiftB = split ? APART : 0
  const branch = (port: number, row: number) =>
    `M${fixed(iso([2.4, port, 1.2]))}L${fixed(iso([4.2, port, 1.2]))}L${fixed(iso([4.2, row, 1.2]))}L${fixed(iso([7.2, row, 1.2]))}`
  const wall = iso([7.2, 0.6 + APART, 1.2])
  return (
    <svg viewBox="-111 -73 420 214" className="block w-full" aria-hidden="true">
      <Cube at={[0, 0, 0]} size={[2.4, 2.4, 2.4]} nodes />
      <Name at={shift(iso([0, 0, 2.4]), [0, -8])}>brain</Name>
      <g style={{ opacity: split ? 0 : 1, transition: "opacity .5s" }}>
        <Cube at={[6, 0, 0]} size={[2.4, 2.4, 2.4]} nodes />
        <Name at={shift(iso([6, 0, 2.4]), [0, -8])}>hand</Name>
      </g>
      <g data-bh="move" style={moved(iso([0, shiftA, 0]))}>
        <g style={{ opacity: split ? 1 : 0, transition: "opacity .5s" }}>
          <Cube at={[6, -0.6, 0]} size={[2.4, 2.4, 2.4]} nodes />
          <Name at={shift(iso([6, -0.6, 2.4]), [0, -8])}>hand A</Name>
        </g>
        <Session at={iso([7.2, 0.6, 1.2])} name="a" tone={leak && !split ? "fault" : "plain"} />
      </g>
      <g data-bh="move" style={moved(iso([0, shiftB, 0]))}>
        <g style={{ opacity: split ? 1 : 0, transition: "opacity .5s" }}>
          <Cube at={[6, 0.6, 0]} size={[2.4, 2.4, 2.4]} nodes />
          <Name at={shift(iso([6, 0.6, 2.4]), [0, -8])}>hand B</Name>
        </g>
        <Session at={iso([7.2, 1.8, 1.2])} name="b" />
      </g>
      <Wire d={branch(0.6, 0.6 + shiftA)} flow="" />
      <Wire d={branch(1.8, 1.8 + shiftB)} flow="" />
      <Wire
        d={line(iso([7.2, 1.8 + shiftB, 1.2]), split ? wall : iso([7.2, 0.6, 1.2]))}
        flow=""
        tone="fault"
        style={{ opacity: leak ? 1 : 0 }}
      />
      <Cut at={wall} on={leak && split} />
    </svg>
  )
}

interface RecoveryFrame {
  ms: number
  step: number
  link: "up" | "down"
  brain: Part
  hand: Part
}

const RECOVERY_FRAMES: [RecoveryFrame, ...RecoveryFrame[]] = [
  { ms: 1600, step: 0, link: "up", brain: "up", hand: "up" },
  { ms: 2600, step: 0, link: "down", brain: "up", hand: "up" },
  { ms: 1200, step: 0, link: "up", brain: "up", hand: "up" },
  { ms: 700, step: 1, link: "down", brain: "up", hand: "dying" },
  { ms: 1000, step: 1, link: "down", brain: "up", hand: "gone" },
  { ms: 60, step: 1, link: "down", brain: "up", hand: "spawn" },
  { ms: 1800, step: 1, link: "down", brain: "up", hand: "back" },
  { ms: 1200, step: 1, link: "up", brain: "up", hand: "up" },
  { ms: 700, step: 2, link: "down", brain: "dying", hand: "up" },
  { ms: 1000, step: 2, link: "down", brain: "gone", hand: "up" },
  { ms: 60, step: 2, link: "down", brain: "spawn", hand: "up" },
  { ms: 1800, step: 2, link: "down", brain: "back", hand: "up" },
  { ms: 1400, step: 2, link: "up", brain: "up", hand: "up" },
]
const [RECOVERY_START] = RECOVERY_FRAMES

const toneOf = (part: Part): Tone => {
  if (part === "dying") return "fault"
  if (part === "back") return "restore"
  return "plain"
}

const partStyle = (part: Part, [storeX, storeY]: Point): CSSProperties => {
  if (part === "gone") return { transform: "translate(0px, 4px) scale(0.85)", opacity: 0 }
  if (part === "spawn")
    return {
      transform: `translate(${storeX.toFixed(1)}px, ${storeY.toFixed(1)}px) scale(0.35)`,
      opacity: 0,
    }
  return { transform: "translate(0px, 0px) scale(1)", opacity: 1 }
}

const SIDE = 2.4
const STORE_GAP = 4
const RAIL = 0.74

function Machine(props: { at: number; side: -1 | 1; part: Part; storeName: string; name: string }) {
  const x = props.at
  const storeX = x + props.side * STORE_GAP
  const face = props.side < 0 ? x : x + SIDE
  const restoring = props.part === "spawn" || props.part === "back"
  return (
    <g>
      <Plates at={[storeX, 0, 0]} size={SIDE} />
      <Name at={shift(iso([storeX + SIDE, SIDE, 0]), [0, 10])}>{props.storeName}</Name>
      <Wire
        d={line(iso([face, SIDE / 2, RAIL]), iso([storeX + SIDE / 2, SIDE / 2, RAIL]))}
        flow={restoring ? "back" : ""}
        tone={restoring ? "restore" : "plain"}
        style={{ opacity: props.part === "gone" ? 0 : 1 }}
      />
      <g data-bh="move" data-part={props.part} style={partStyle(props.part, iso([props.side * STORE_GAP, 0, 0]))}>
        <g data-bh={props.part === "dying" ? "shake" : undefined}>
          <Cube at={[x, 0, 0]} size={[SIDE, SIDE, SIDE]} tone={toneOf(props.part)} nodes />
          <Name at={shift(iso([x, 0, SIDE]), [0, -8])}>{props.name}</Name>
        </g>
      </g>
    </g>
  )
}

function RecoveryScene(props: { frame: RecoveryFrame }) {
  const { link, brain, hand } = props.frame
  return (
    <svg viewBox="-133 -71 420 214" className="block w-full" aria-hidden="true">
      <Machine at={0} side={-1} part={brain} storeName="session log" name="brain" />
      <Machine at={5.6} side={1} part={hand} storeName="workspace snapshot" name="hand" />
      <Wire
        d={line(iso([SIDE, SIDE / 2, RAIL]), iso([5.6, SIDE / 2, RAIL]))}
        flow={link === "up" ? "" : undefined}
        tone={link === "up" ? "plain" : "fault"}
      />
      <Cut at={iso([4, SIDE / 2, RAIL])} on={link === "down"} />
    </svg>
  )
}

const DESIGN = {
  isolation: {
    frames: ISOLATION_FRAMES,
    steps: [
      {
        start: 0,
        still: 1,
        title: "One hand, two sessions",
        text: "Both sessions share one file system and one process list. B reads A’s files and sees A’s processes.",
      },
      {
        start: 2,
        still: 3,
        title: "One hand per session",
        text: "Each session gets its own machine. Nothing of A exists on B’s hand.",
      },
    ],
  },
  recovery: {
    frames: RECOVERY_FRAMES,
    steps: [
      {
        start: 0,
        still: 1,
        title: "Link drops",
        text: "The hand keeps the call running. The brain re-attaches by call ID, so nothing runs twice.",
      },
      {
        start: 3,
        still: 6,
        title: "Hand dies",
        text: "Its files and processes go with it. A new hand restores the workspace snapshot.",
      },
      {
        start: 8,
        still: 11,
        title: "Brain dies",
        text: "Its loop stops. A new brain replays the session log and picks up the same hand.",
      },
    ],
  },
}

export function DesignChart() {
  const [mode, setMode] = useState<keyof typeof DESIGN>("isolation")
  const [calm, setCalm] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const [visible, setVisible] = useState(false)
  const [at, setAt] = useState(0)
  const design = DESIGN[mode]
  useEffect(() => {
    const query = matchMedia("(prefers-reduced-motion: reduce)")
    const update = () => setCalm(query.matches)
    update()
    query.addEventListener("change", update)
    return () => query.removeEventListener("change", update)
  }, [])
  useEffect(() => {
    const element = box.current
    if (!element) return
    const view = new IntersectionObserver((entries) => setVisible(entries.some((entry) => entry.isIntersecting)), {
      threshold: 0.2,
    })
    view.observe(element)
    return () => view.disconnect()
  }, [])
  useEffect(() => {
    if (!visible || calm) return
    const timer = setTimeout(() => setAt((index) => (index + 1) % design.frames.length), design.frames[at]?.ms ?? 1000)
    return () => clearTimeout(timer)
  }, [at, visible, calm, design])
  const pick = (next: keyof typeof DESIGN) => {
    setMode(next)
    setAt(calm ? (DESIGN[next].steps.at(0)?.still ?? 0) : 0)
  }
  const step = mode === "isolation" ? ISOLATION_FRAMES[at]?.step : RECOVERY_FRAMES[at]?.step
  return (
    <div ref={box} className={THEME} data-bh="fig">
      <style>{FIGURE_CSS}</style>
      <Toggle
        legend="Design"
        options={[
          ["isolation", "Isolation"],
          ["recovery", "Recovery"],
        ]}
        value={mode}
        onChange={pick}
      />
      <div className="mt-6">
        {mode === "isolation" ? (
          <IsolationScene frame={ISOLATION_FRAMES.at(at) ?? ISOLATION_START} />
        ) : (
          <RecoveryScene frame={RECOVERY_FRAMES.at(at) ?? RECOVERY_START} />
        )}
      </div>
      <div className={`mt-6 grid gap-6 ${design.steps.length === 2 ? "sm:grid-cols-2" : "sm:grid-cols-3"}`}>
        {design.steps.map((item, index) => (
          <button
            key={item.title}
            type="button"
            aria-pressed={step === index}
            onClick={() => setAt(calm ? item.still : item.start)}
            className="grid content-start gap-1.5 text-left opacity-50 transition-opacity hover:opacity-100 aria-pressed:opacity-100"
          >
            <span className="font-mono text-xs text-l-muted">{String(index + 1).padStart(2, "0")}</span>
            <span className="l-small font-medium text-l-fg">{item.title}</span>
            <span className="l-small text-l-muted">{item.text}</span>
          </button>
        ))}
      </div>
    </div>
  )
}

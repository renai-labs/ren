import { useEffect, useRef, useState } from "react"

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
  handOf(pair) === "own" ? `${NAME[brainOf(pair)]} · colocated` : `${NAME[brainOf(pair)]} → ${NAME[handOf(pair)]}`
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

const grow = (seen: boolean, delay: number) => ({
  transform: seen ? "scaleX(1)" : "scaleX(0)",
  transformBox: "fill-box" as const,
  transformOrigin: "left center",
  transition: `transform 450ms ${EASE} ${delay}ms`,
})
const fade = (seen: boolean, delay: number) => ({
  opacity: seen ? 1 : 0,
  transition: `opacity 240ms ease-out ${delay}ms`,
})

interface Row {
  pair: string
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
  const left = wide ? 240 : 120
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
          <g key={tick} style={fade(seen, 0)}>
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
                <text x={0} y={item.y + 19} className="fill-l-muted text-xs" style={fade(seen, 0)}>
                  {names[groupOf(item.row.pair)]}
                </text>
              ) : null}
              <text
                x={left - 12}
                y={item.y + 19}
                textAnchor="end"
                className="fill-l-fg text-[13px]"
                style={fade(seen, delay)}
              >
                {label(item.row.pair)}
              </text>
              <rect
                x={left}
                y={item.y + 5}
                width={Math.max(3, x(item.row.total) - left)}
                height={20}
                fill={color}
                opacity={item.row.part === undefined ? 1 : 0.4}
                style={grow(seen, delay)}
              />
              {item.row.part === undefined ? null : (
                <rect
                  x={left}
                  y={item.y + 5}
                  width={Math.max(2, x(item.row.part) - left)}
                  height={20}
                  fill={color}
                  style={grow(seen, delay)}
                />
              )}
              <text
                x={x(item.row.total) + 8}
                y={item.y + 19}
                className="fill-l-fg text-[13px] tabular-nums"
                style={fade(seen, delay + 300)}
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
    { pair: "ec2+mac", total: 790, part: 280, note: "estimate" },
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
    { pair: "ec2+mac", total: 2567, part: 1995 },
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
    <fieldset className="inline-flex rounded-lg bg-l-soft p-0.5">
      <legend className="sr-only">{props.legend}</legend>
      {props.options.map((option) => (
        <button
          key={option[0]}
          type="button"
          aria-pressed={props.value === option[0]}
          onClick={() => props.onChange(option[0])}
          className="rounded-md px-3 py-1 l-small text-l-muted transition-colors-quick hover:text-l-fg aria-pressed:bg-l-bg aria-pressed:text-l-fg aria-pressed:shadow-[0_1px_2px_rgb(0_0_0/0.08)]"
        >
          {option[1]}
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
    points: props.points.filter((point) => tierOf(point[0]) === tier).toSorted((a, b) => a[1] - b[1]),
  }))
  const slot = (width - left - right) / (props.points.length + (zones.length - 1) * gap)
  const y = (value: number) => top + (1 - value / max) * (height - top - bottom)
  const placed = zones.map((zone, index) => {
    const start = left + slot * (zones.slice(0, index).reduce((sum, each) => sum + each.points.length, 0) + index * gap)
    return {
      name: zone.name,
      start,
      end: start + slot * zone.points.length,
      points: zone.points.map((point, at) => ({ pair: point[0], value: point[1], x: start + slot * (at + 0.5) })),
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
              <g key={tick} style={fade(seen, 0)}>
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
            <g key={zone.name} style={fade(seen, 0)}>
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
                <g key={point.pair} style={fade(seen, 200 + 120 * index + 40 * at)}>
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
                    {hand === "own" ? "" : `→ ${NAME[hand]}`}
                  </text>
                </g>
              )
            }),
          )}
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
          <g key={tick} style={fade(seen, 0)}>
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
        {props.threshold === undefined ? null : (
          <g style={fade(seen, 0)}>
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
            style={fade(seen, 0)}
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
                    style={fade(seen, 420 + 12 * (at * series.values.length + index))}
                  />
                ))}
          </g>
        ))}
        {ends.map((end) => (
          <g key={end.series.name} style={fade(seen, 620)}>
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
            ["count", "Sessions within 2 s"],
            ["curve", "Slowdown by sessions"],
          ]}
          value={view}
          onChange={setView}
        />
        {view === "curve" ? (
          <div aria-hidden="true" className="flex gap-4 l-small text-l-muted">
            <span className="flex items-center gap-2">
              <svg width="18" height="4">
                <line x1="0" x2="18" y1="2" y2="2" className="stroke-l-fg" strokeWidth="2" />
              </svg>
              colocated
            </span>
            <span className="flex items-center gap-2">
              <svg width="18" height="4">
                <line x1="0" x2="18" y1="2" y2="2" className="stroke-l-fg" strokeWidth="2" strokeDasharray="5 4" />
              </svg>
              remote hand
            </span>
          </div>
        ) : null}
      </div>
      <div className="mt-6">
        {view === "count" ? (
          <Bars
            rows={[
              { pair: "e2b+own", total: 20 },
              { pair: "ec2+own", total: 20 },
              { pair: "mac+own", total: 50, text: "50+" },
              { pair: "e2b+e2b", total: 5 },
              { pair: "ec2+e2b", total: 1 },
              { pair: "e2b+ec2", total: 1 },
              { pair: "do+e2b", total: 1, note: "one session per object" },
              { pair: "do+ec2", total: 1, note: "one session per object" },
              { pair: "mac+ec2", total: 5 },
              { pair: "ec2+mac", total: 5 },
              { pair: "e2b+mac", total: 1 },
              { pair: "mac+e2b", total: 1 },
              { pair: "do+mac", total: 1, note: "one session per object" },
            ]}
            max={50}
            step={10}
            unit={(value) => `${value}`}
          />
        ) : (
          <Lines
            xs={["1", "5", "10", "20", "50"]}
            xTitle="Sessions at once"
            yTitle="p95 first token (log scale)"
            yMin={200}
            yMax={60000}
            yTicks={[250, 500, 1000, 2000, 5000, 10000, 50000]}
            unit={ms}
            threshold={2000}
            series={[
              { name: "EC2 → E2B 55 s", pair: "ec2+e2b", values: [646, 2003, 3372, 5487, 55086], line: "dashed" },
              { name: "E2B → E2B 45 s", pair: "e2b+e2b", values: [813, 1919, 2981, 7055, 44816], line: "dashed" },
              { name: "EC2 · colocated 2.3 s", pair: "ec2+own", values: [308, 759, 1041, 1304, 2296] },
              { name: "E2B · colocated 2.0 s", pair: "e2b+own", values: [485, 805, 875, 1069, 2028] },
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
    { label: "Mac, already running", value: 0.009, color: COLOR.mac, text: "9 ms tool call" },
    { label: "EC2 hand, already running", value: 0.1, color: COLOR.ec2, text: "11–160 ms tool call" },
    { label: "Durable Object, warm turn", value: 0.5, color: COLOR.do, text: "≈ 0.5 s full turn" },
    { label: "Paused E2B sandbox", value: 0.9, color: COLOR.e2b, text: "0.9 s to ready (p95 1.3 s)" },
    { label: "New E2B sandbox", value: 7.9, color: COLOR.e2b, text: "7.9 s to ready (p95 23.9 s)" },
  ]
  const left = width >= 560 ? 200 : 160
  const right = 190
  const height = rows.length * 34 + 30
  const x = (value: number) => left + (value / 10) * (width - left - right)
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
          {[0, 2, 4, 6, 8, 10].map((tick) => (
            <g key={tick} style={fade(seen, 0)}>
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
                style={fade(seen, 40 + 30 * index)}
              >
                {row.label}
              </text>
              <rect
                x={left}
                y={index * 34 + 5}
                width={Math.max(3, x(row.value) - left)}
                height={20}
                fill={row.color}
                style={grow(seen, 40 + 30 * index)}
              />
              <text
                x={x(row.value) + 8}
                y={index * 34 + 19}
                className="fill-l-fg text-[13px] tabular-nums"
                style={fade(seen, 340 + 30 * index)}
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
const E2B_MONTH = MONTH_HOURS * 0.0828
const DO_MONTH = ((MONTH_HOURS * 3600 * 128) / 1024) * 0.0000125
const BUSY = { always: 1, quarter: 0.25, twentieth: 0.05 }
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

function monthly(pair: string, busy: number) {
  const perBrain = handOf(pair) === "own" ? 20 : 5
  const brain: Record<string, number> = {
    ec2: EC2_MONTH / perBrain,
    e2b: E2B_MONTH * busy,
    do: DO_MONTH * busy,
    mac: 0,
  }
  const hand: Record<string, number> = { ec2: EC2_MONTH, e2b: E2B_MONTH * busy, mac: 0, own: 0 }
  return (brain[brainOf(pair)] ?? 0) + (hand[handOf(pair)] ?? 0)
}

export function CostChart() {
  const { frame, width, seen } = useFrame()
  const [busy, setBusy] = useState<keyof typeof BUSY>("twentieth")
  const height = 380
  const left = 60
  const right = 12
  const top = 36
  const bottom = 56
  const max = 120_000
  const gap = 1
  const zones = [
    { name: "Always on", color: "var(--chart-limit)", pairs: COST_PAIRS.filter((pair) => alwaysOn(pair)) },
    { name: "Ephemeral", color: "var(--chart-e2b)", pairs: COST_PAIRS.filter((pair) => !alwaysOn(pair)) },
  ]
  const slot = (width - left - right) / (COST_PAIRS.length + gap)
  const y = (value: number) => top + (1 - value / max) * (height - top - bottom)
  const money = (value: number) => (value >= 1000 ? `$${(value / 1000).toFixed(1)}k` : `$${Math.round(value)}`)
  const placed = zones.map((zone, index) => {
    const start = left + slot * (index === 0 ? 0 : (zones[0]?.pairs.length ?? 0) + gap)
    return {
      name: zone.name,
      color: zone.color,
      start,
      end: start + slot * zone.pairs.length,
      points: zone.pairs.map((pair, at) => ({
        pair,
        x: start + slot * (at + 0.5),
        value: monthly(pair, BUSY[busy]) * 1000,
      })),
    }
  })
  return (
    <div className={THEME}>
      <Toggle
        legend="Busy"
        options={[
          ["twentieth", "Busy 5%"],
          ["quarter", "Busy 25%"],
          ["always", "Always busy"],
        ]}
        value={busy}
        onChange={setBusy}
      />
      <div ref={frame} className="relative mt-6">
        <svg
          width={width}
          height={height}
          viewBox={`0 0 ${width} ${height}`}
          aria-hidden="true"
          className="block max-w-full overflow-visible font-l-sans"
        >
          {[0, 30_000, 60_000, 90_000, 120_000].map((tick) => (
            <g key={tick} style={fade(seen, 0)}>
              <line
                x1={left}
                x2={width - right}
                y1={y(tick)}
                y2={y(tick)}
                className="stroke-l-line"
                strokeDasharray="3 3"
              />
              <text x={left - 8} y={y(tick)} dy="0.32em" textAnchor="end" className="fill-l-muted text-xs tabular-nums">
                {tick === 0 ? "$0" : `$${tick / 1000}k`}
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
                style={fade(seen, 150)}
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
                      {hand === "own" ? "" : `→ ${NAME[hand]}`}
                    </text>
                  </g>
                )
              })}
            </g>
          ))}
        </svg>
      </div>
    </div>
  )
}

const OUTCOMES = [
  { label: "Continues by itself", className: "fill-l-success" },
  { label: "After a new message", className: "fill-l-success opacity-40" },
  { label: "Work lost or repeated", className: "fill-[var(--chart-do)]" },
  { label: "Session lost", className: "fill-[oklch(0.6_0.2_20)]" },
]

export function FaultsChart() {
  const { frame, width, seen } = useFrame()
  const rows = [
    { name: "Hand killed · native", counts: [0, 0, 12, 10] },
    { name: "Hand killed · fix", counts: [10, 9, 3, 0] },
    { name: "Link cut 60 s · native", counts: [0, 20, 0, 0] },
    { name: "Link cut 60 s · fix", counts: [17, 1, 2, 0] },
  ]
  const left = width >= 560 ? 170 : 130
  const height = rows.length * 34
  return (
    <div className={THEME}>
      <div aria-hidden="true" className="flex flex-wrap gap-x-4 gap-y-2 l-small text-l-muted">
        {OUTCOMES.map((outcome) => (
          <span key={outcome.label} className="flex items-center gap-2">
            <svg width="10" height="10">
              <rect width="10" height="10" rx="2" className={outcome.className} />
            </svg>
            {outcome.label}
          </span>
        ))}
      </div>
      <div ref={frame} className="relative mt-4">
        <svg
          width={width}
          height={height}
          viewBox={`0 0 ${width} ${height}`}
          aria-hidden="true"
          className="block max-w-full font-l-sans"
        >
          {rows.map((row, index) => {
            const total = row.counts.reduce((sum, count) => sum + count, 0)
            const scale = (width - left) / total
            const starts = row.counts.map((_, at) => row.counts.slice(0, at).reduce((sum, count) => sum + count, 0))
            return (
              <g key={row.name}>
                <text x={left - 10} y={index * 34 + 18} textAnchor="end" className="fill-l-fg text-[13px]">
                  {row.name}
                </text>
                {row.counts.map((count, at) =>
                  count === 0 ? null : (
                    <g key={OUTCOMES[at]?.label}>
                      <rect
                        x={left + (starts[at] ?? 0) * scale}
                        y={index * 34 + 4}
                        width={count * scale}
                        height={20}
                        className={OUTCOMES[at]?.className}
                        style={grow(seen, 40 + 60 * index)}
                      />
                      {count * scale > 22 ? (
                        <text
                          x={left + ((starts[at] ?? 0) + count / 2) * scale}
                          y={index * 34 + 18}
                          textAnchor="middle"
                          className="fill-l-bg text-[11px] font-medium tabular-nums"
                          style={fade(seen, 400 + 60 * index)}
                        >
                          {count}
                        </text>
                      ) : null}
                    </g>
                  ),
                )}
              </g>
            )
          })}
        </svg>
      </div>
    </div>
  )
}

const ISOLATION: { layout: string; files: boolean; processes: boolean }[] = [
  { layout: "Separate hand per session", files: true, processes: true },
  { layout: "One shared hand", files: false, processes: false },
  { layout: "Colocated", files: false, processes: false },
  { layout: "Laptop hand", files: false, processes: false },
]

function Cell(props: { isolated: boolean }) {
  return (
    <td className="p-1">
      <span
        className={
          props.isolated
            ? "flex h-10 items-center justify-center rounded-md bg-l-success/15 l-small font-medium text-l-success"
            : "flex h-10 items-center justify-center rounded-md bg-[oklch(0.6_0.2_25)]/15 l-small font-medium text-[oklch(0.55_0.2_25)]"
        }
      >
        {props.isolated ? "Isolated" : "Reachable"}
      </span>
    </td>
  )
}

export function IsolationMatrix() {
  return (
    <table className="w-full table-fixed border-separate border-spacing-0">
      <thead>
        <tr>
          <th className="w-2/5 pb-2 text-left l-small font-normal text-l-muted">Hand layout</th>
          <th className="pb-2 text-center l-small font-normal text-l-muted">Other session’s files</th>
          <th className="pb-2 text-center l-small font-normal text-l-muted">Other session’s processes</th>
        </tr>
      </thead>
      <tbody>
        {ISOLATION.map((row) => (
          <tr key={row.layout}>
            <td className="py-1 pr-3 l-small text-l-fg">{row.layout}</td>
            <Cell isolated={row.files} />
            <Cell isolated={row.processes} />
          </tr>
        ))}
      </tbody>
    </table>
  )
}

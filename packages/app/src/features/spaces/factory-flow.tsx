import { useId, useRef, useState, type KeyboardEvent } from "react"
import type { Infra } from "@ren/schema/infra"
import { Button, IconButton } from "@ren/ui/button"
import {
  Dropdown,
  DropdownChoices,
  DropdownMenuCheckboxItem,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from "@ren/ui/dropdown-menu"
import { usePointerDrag } from "@ren/ui/resize-handle"
import { Size } from "@ren/ui/size"
import { Tooltip, TooltipContent, TooltipTrigger } from "@ren/ui/tooltip"
import {
  IconAdjustmentsHorizontal,
  IconArrowBackUp,
  IconArrowRight,
  IconChevronLeft,
  IconChevronRight,
  IconMaximize,
  IconMinus,
  IconPlayerPlay,
  IconPlayerStopFilled,
  IconPlus,
} from "@tabler/icons-react"
import { PageTools } from "../../components/page.js"

type Entry = Infra.FactoryDeclaration["agents"][number]
type Route = { name: string; from: number; to: number; edge: Infra.FactoryEdgeDeclaration }
type Props = { factory: Infra.FactoryDeclaration; descriptions: ReadonlyMap<string, string | null> }

function layout(agents: readonly Entry[], routes: Route[], { portrait }: { portrait: boolean }) {
  const pitch = portrait ? 143 : 248
  const at = (i: number) => (portrait ? 51 : 100) + i * pitch
  const pos = (along: number, across: number) => (portrait ? { x: across, y: along } : { x: along, y: across })
  const lane = portrait ? 39 : 49
  const forward = Math.max(2, ...routes.map((r) => r.to - r.from))
  const back = Math.max(1, ...routes.map((r) => r.from - r.to))
  const center = (portrait ? 151 : 140) + (forward - 2) * lane
  const extent = center + (portrait ? 107 : 84) + back * lane
  const last = at(agents.length - 1) + at(0)
  const points = agents.map((entry, i) => ({ entry, ...pos(at(i), center) }))
  const spacing = portrait ? Math.min(14, 40 / back) : Math.min(30, 120 / back)
  const below = center + (portrait ? 84 : 46)
  const above = portrait ? 20 : 32
  const radius = portrait ? 16 : 24
  const inset = portrait ? 20 : 90
  const paths = routes.map((route) => {
    const gap = route.to - route.from
    const reverse = gap < 0
    const shift = (reverse ? -gap - (back + 1) / 2 : 1) * spacing
    const a = at(route.from) + shift
    const b = at(route.to) - shift
    const level = reverse ? below - gap * lane : above + (forward - gap) * lane
    const dx = reverse ? -radius : radius
    const dy = reverse ? radius : -radius
    const point = (along: number, across: number) => {
      const p = pos(along, across)
      return `${p.x} ${p.y}`
    }
    const d =
      gap === 1
        ? `M${point(at(route.from) + inset, center)} L${point(at(route.to) - inset, center)}`
        : `M${point(a, center)} L${point(a, level - dy)} Q${point(a, level)} ${point(a + dx, level)} L${point(b - dx, level)} Q${point(b, level)} ${point(b, level - dy)} L${point(b, center)}`
    const middle = (a + b) / 2
    const crossing =
      reverse &&
      gap % 2 === 0 &&
      routes.some((other) => other.from === (route.from + route.to) / 2 && other.to < route.to)
    const badge = pos(middle + (crossing ? pitch * 0.28 : 0), gap === 1 ? center : level)
    const length = gap === 1 ? pitch - 2 * inset : Math.abs(a - b) + 2 * Math.abs(center - level)
    return { ...route, d, badge, reverse, length }
  })
  return { width: portrait ? extent : last, height: portrait ? last : extent, points, paths }
}

function limit(entry: Entry) {
  return [
    entry.maxRuns && `${entry.maxRuns} ${entry.maxRuns === 1 ? "run" : "runs"} max`,
    entry.finish && "Can finish",
    !entry.to && "Anyone",
  ]
    .filter(Boolean)
    .join(" · ")
}

function rule(edge: Infra.FactoryEdgeDeclaration) {
  return [
    edge.max ? `${edge.max}× max${edge.else ? `, then ${edge.else}` : ""}` : "No limit",
    edge.start && (edge.start === "continue" ? "Continue session" : "New session"),
  ]
    .filter(Boolean)
    .join(" · ")
}

function Handoffs(props: { entry: Entry; description: string | null | undefined; routes: Route[] }) {
  const entry = props.entry
  return (
    <div className="flex w-full flex-col gap-2 text-xs font-normal text-foreground">
      <div className="flex items-center justify-between gap-2">
        <strong className="text-sm font-medium">{entry.agent}</strong>
        <span className="shrink-0 text-muted-foreground">{limit(entry)}</span>
      </div>
      {props.description ? <p className="leading-relaxed text-muted-foreground">{props.description}</p> : null}
      <div className="flex flex-col gap-1.5 border-t pt-2">
        {!entry.to && "Hands off to anyone"}
        {entry.to?.length === 0 && "No handoffs"}
        {props.routes.map((route) => (
          <div key={route.to} className="flex items-start gap-2">
            {route.to < route.from ? (
              <IconArrowBackUp className="size-4 shrink-0 text-chart-4" />
            ) : (
              <IconArrowRight className="size-4 shrink-0 text-chart-6" />
            )}
            <span>{route.edge.agent}</span>
            <span className="ms-auto text-end text-muted-foreground">{rule(route.edge)}</span>
          </div>
        ))}
      </div>
    </div>
  )
}

type Graph = ReturnType<typeof layout>
type Path = Graph["paths"][number]

function nodeSize(scale: number) {
  if (scale < 0.64) return "small"
  if (scale < 0.82) return "medium"
  return "large"
}

function Marker({ route, limits }: { route: Path; limits: boolean }) {
  const max = route.edge.max
  if (limits && max)
    return (
      <>
        <rect x="-16" y="-11" width="32" height="22" rx="6" fill="var(--ui-card)" stroke="currentColor" />
        <text textAnchor="middle" y="4" fill="var(--ui-text-2)" fontSize="12">
          {max}×
        </text>
      </>
    )
  if (!route.reverse) return null
  return (
    <>
      <circle r="8" fill="currentColor" />
      <IconArrowBackUp x="-6" y="-6" size={12} color="var(--ui-panel)" />
    </>
  )
}

function Connections(props: {
  graph: Graph
  id: string
  limits: boolean
  animate: boolean
  active: (route: Route) => boolean
  visible: (route: Route) => boolean
}) {
  const graph = props.graph
  return (
    <svg width={graph.width} height={graph.height} className="absolute inset-0 overflow-visible">
      <defs>
        <radialGradient id={props.id}>
          <stop stopColor="white" />
          <stop offset=".32" stopColor="white" stopOpacity=".8" />
          <stop offset=".72" stopColor="white" stopOpacity=".16" />
          <stop offset="1" stopColor="white" stopOpacity="0" />
        </radialGradient>
      </defs>
      {graph.paths.filter(props.visible).map((route) => {
        const mask = `${props.id}-${route.from}-${route.to}`
        const show = props.active(route)
        return (
          <g key={mask} data-factory="route" data-return={route.reverse} data-active={show}>
            <title>
              {route.name} → {route.edge.agent} · {rule(route.edge)}
            </title>
            <path d={route.d} stroke="transparent" strokeWidth="20" fill="none" />
            <path d={route.d} data-factory="line" />
            {props.animate && show ? <Pulse id={props.id} mask={mask} graph={graph} route={route} /> : null}
            <g transform={`translate(${route.badge.x} ${route.badge.y})`}>
              <Marker route={route} limits={props.limits} />
            </g>
          </g>
        )
      })}
    </svg>
  )
}

function Pulse({ id, mask, graph, route }: { id: string; mask: string; graph: Graph; route: Path }) {
  const duration = 2.5 + route.length / 120
  return (
    <>
      <mask id={mask} maskUnits="userSpaceOnUse" width={graph.width} height={graph.height} x="0" y="0">
        <circle
          r={route.to - route.from === 1 ? 26 : 62}
          fill={`url(#${id})`}
          data-factory="glint"
          ref={(node) => {
            if (!node) return
            node.style.offsetPath = `path('${route.d}')`
            node.style.animationDuration = `${duration}s`
            node.style.animationDelay = `${-(0.22 + ((route.from * 0.38 + route.to * 0.17) % 0.74)) * duration}s`
          }}
        />
      </mask>
      <path d={route.d} data-factory="shine" mask={`url(#${mask})`} />
    </>
  )
}

function RouteFilter({
  agents,
  source,
  change,
}: {
  agents: readonly Entry[]
  source: string
  change: (source: string) => void
}) {
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger>{source ? `From ${source}` : "All agents"}</DropdownMenuSubTrigger>
      <DropdownMenuSubContent className="max-h-80 w-52">
        <DropdownChoices
          value={source}
          onChange={change}
          choices={[
            { value: "", label: "All agents" },
            ...agents.map((a) => ({ value: a.agent, label: `From ${a.agent}` })),
          ]}
        />
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  )
}

function RouteSummary({
  step,
  path,
  simulate,
  count,
  total,
  maxHandoffs,
}: {
  step: number | undefined
  path: readonly number[]
  simulate: () => void
  count: number
  total: number
  maxHandoffs: number
}) {
  return (
    <>
      {step === undefined && path.length > 1 ? (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            <DropdownMenuItem onClick={simulate}>
              <IconPlayerPlay />
              Simulate
            </DropdownMenuItem>
          </DropdownMenuGroup>
        </>
      ) : null}
      <DropdownMenuSeparator />
      <div className="px-2 py-1 text-xs text-muted-foreground">
        {count === total ? count : `${count} of ${total}`} {total === 1 ? "route" : "routes"} · {maxHandoffs} handoffs
        max
      </div>
    </>
  )
}

function samplePath(routes: Route[], maxHandoffs: number) {
  const walk = [0]
  while (walk.length <= maxHandoffs) {
    const next = routes.find((route) => route.from === walk.at(-1) && !walk.includes(route.to))
    if (!next) break
    walk.push(next.to)
  }
  return walk
}

function drawing(agents: readonly Entry[], routes: Route[], size: { width: number; height: number }) {
  const portrait = size.width < 990 && size.height > size.width * 0.9
  const graph = layout(agents, routes, { portrait })
  const base =
    0.75 *
    Math.min(
      portrait ? 1.15 : 1.28,
      (size.width * (portrait ? 0.97 : 0.91)) / graph.width,
      (size.height * 0.96) / graph.height,
    )
  return { graph, base }
}

const initial = { x: 0, y: 0, zoom: 100 }
export function FactoryFlow(props: Props) {
  const { agents, maxHandoffs } = props.factory
  const id = useId()
  const viewport = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ width: 0, height: 0 })
  const [view, setView] = useState(initial)
  const [returns, setReturns] = useState(true)
  const [animate, setAnimate] = useState(true)
  const [details, setDetails] = useState(true)
  const [limits, setLimits] = useState(false)
  const [source, setSource] = useState("")
  const [hover, setHover] = useState<number>()
  const [step, setStep] = useState<number>()
  const pan = (x: number, y: number) => setView((prev) => ({ ...prev, x: prev.x + x, y: prev.y + y }))
  const zoom = (delta: number, x = 0, y = 0) =>
    setView((prev) => {
      const next = Math.min(400, Math.max(25, prev.zoom + delta))
      return { zoom: next, x: x + ((prev.x - x) * next) / prev.zoom, y: y + ((prev.y - y) * next) / prev.zoom }
    })
  const drag = usePointerDrag(() => {
    let lastX = 0
    let lastY = 0
    return {
      move: (x, y) => {
        pan(x - lastX, y - lastY)
        lastX = x
        lastY = y
      },
    }
  })
  Size.useMeasure(viewport, (node) => setSize({ width: node.clientWidth, height: node.clientHeight }))
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "ArrowLeft") pan(48, 0)
    else if (event.key === "ArrowRight") pan(-48, 0)
    else if (event.key === "ArrowUp") pan(0, 48)
    else if (event.key === "ArrowDown") pan(0, -48)
    else if (event.key === "+" || event.key === "=") zoom(25)
    else if (event.key === "-") zoom(-25)
    else if (event.key === "0") setView(initial)
    else return
    event.preventDefault()
  }
  if (!agents.length)
    return <p className="m-auto text-sm text-muted-foreground">Add an agent to spec.yaml to see how tasks move.</p>
  const index = new Map(agents.map((agent, i) => [agent.agent, i]))
  const routes = agents
    .flatMap((agent, from) =>
      (agent.to ?? []).flatMap((edge) => {
        const to = index.get(edge.agent)
        return to === undefined ? [] : [{ name: agent.agent, from, to, edge }]
      }),
    )
    .toSorted((a, b) => a.to - b.to)
  const { graph, base } = drawing(agents, routes, size)
  const scale = (base * view.zoom) / 100
  const walk = samplePath(routes, maxHandoffs)
  const simulating = step !== undefined
  const from = simulating ? walk[Math.max(0, step - 1)] : (hover ?? index.get(source))
  const active = (route: Route) =>
    (simulating || returns || route.to > route.from) &&
    (from === undefined || route.from === from) &&
    (!step || route.to === walk[step])
  const visible = (route: Route) =>
    simulating || ((returns || route.to > route.from) && (!source || hover !== undefined || active(route)))
  const count = routes.filter(active).length
  return (
    <>
      <PageTools>
        <Dropdown
          trigger={<Button size="sm" variant="outline" />}
          label={
            <>
              <IconAdjustmentsHorizontal data-icon="inline-start" />
              {source && !simulating ? `From ${source}` : "Display"}
            </>
          }
          align="end"
          className="w-56"
        >
          {!simulating ? <RouteFilter agents={agents} source={source} change={setSource} /> : null}
          <DropdownMenuGroup>
            {!simulating ? (
              <DropdownMenuCheckboxItem checked={returns} onCheckedChange={setReturns} closeOnClick={false}>
                Return paths
              </DropdownMenuCheckboxItem>
            ) : null}
            <DropdownMenuCheckboxItem checked={animate} onCheckedChange={setAnimate} closeOnClick={false}>
              Animate lines
            </DropdownMenuCheckboxItem>
            <DropdownMenuCheckboxItem checked={limits} onCheckedChange={setLimits} closeOnClick={false}>
              Route limits
            </DropdownMenuCheckboxItem>
            <DropdownMenuCheckboxItem checked={details} onCheckedChange={setDetails} closeOnClick={false}>
              Agent limits
            </DropdownMenuCheckboxItem>
          </DropdownMenuGroup>
          <RouteSummary
            step={step}
            path={walk}
            simulate={() => setStep(0)}
            count={count}
            total={routes.length}
            maxHandoffs={maxHandoffs}
          />
        </Dropdown>
      </PageTools>
      <div data-factory="flow" className="relative flex min-h-0 flex-1 flex-col">
        {simulating ? (
          <div className="absolute top-3 left-1/2 z-10 flex -translate-x-1/2 items-center gap-2 rounded-lg border bg-background px-1 text-xs whitespace-nowrap text-muted-foreground">
            <IconButton
              icon={IconChevronLeft}
              aria-label="Previous step"
              disabled={!step}
              onClick={() => setStep(step - 1)}
            />
            <output>
              {agents.find((_, i) => i === walk[step])?.agent} · {step + 1} of {walk.length}
            </output>
            <IconButton
              icon={IconChevronRight}
              aria-label="Next step"
              disabled={step === walk.length - 1}
              onClick={() => setStep(step + 1)}
            />
            <IconButton icon={IconPlayerStopFilled} aria-label="End simulation" onClick={() => setStep(undefined)} />
          </div>
        ) : null}
        {/* oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- keyboard navigation and drag belong to the diagram */}
        <div
          role="application"
          aria-label="How tasks move between the agents. Drag or use arrow keys to move, plus and minus to zoom."
          // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- the diagram accepts arrow keys
          tabIndex={0}
          ref={(node) => {
            viewport.current = node
            if (!node) return
            const wheel = (event: WheelEvent) => {
              event.preventDefault()
              if (!event.ctrlKey && !event.metaKey) return pan(-event.deltaX, -event.deltaY)
              const box = node.getBoundingClientRect()
              zoom(
                -event.deltaY * 0.25,
                event.clientX - box.left - box.width / 2,
                event.clientY - box.top - box.height / 2,
              )
            }
            node.addEventListener("wheel", wheel, { passive: false })
            return () => node.removeEventListener("wheel", wheel)
          }}
          className="relative min-h-0 flex-1 cursor-grab touch-none overflow-hidden outline-none focus-visible:ring-2 focus-visible:ring-ring data-dragging:cursor-grabbing"
          {...drag}
          onPointerDown={(e) => {
            if (!(e.target instanceof Element && e.target.closest("button"))) drag.onPointerDown(e)
          }}
          onKeyDown={onKeyDown}
        >
          <div
            className="absolute top-1/2 left-1/2"
            data-size={nodeSize(base)}
            ref={(node) => {
              if (!node) return
              node.style.width = `${graph.width}px`
              node.style.height = `${graph.height}px`
              node.style.transform = `translate(${view.x}px,${view.y}px) translate(-50%,-50%) scale(${scale})`
            }}
          >
            <Connections graph={graph} id={id} limits={limits} animate={animate} active={active} visible={visible} />
            {graph.points.map((point, i) => {
              const entry = point.entry
              const outgoing = routes.filter((route) => route.from === i)
              return (
                <Tooltip
                  key={entry.agent}
                  open={hover === i}
                  onOpenChange={(open) => {
                    if (open) setHover(i)
                    else setHover((prev) => (prev === i ? undefined : prev))
                  }}
                >
                  <TooltipTrigger
                    delay={100}
                    closeDelay={80}
                    closeOnClick={false}
                    onPointerUp={(event) => {
                      if (event.pointerType === "touch") setHover((prev) => (prev === i ? undefined : i))
                    }}
                    render={
                      <Button
                        variant="ghost"
                        aria-label={entry.agent}
                        data-factory="agent"
                        data-current={simulating ? walk[step] === i : from === i}
                        aria-describedby={hover === i ? `${id}-agent-${i}` : undefined}
                        ref={(node) => {
                          if (!node) return
                          node.style.left = `${point.x}px`
                          node.style.top = `${point.y}px`
                        }}
                      />
                    }
                  >
                    <span className="truncate">{entry.agent}</span>
                    {details ? <small>{limit(entry)}</small> : null}
                  </TooltipTrigger>
                  <TooltipContent role="tooltip" id={`${id}-agent-${i}`} sideOffset={10} data-factory="handoffs">
                    <Handoffs entry={entry} description={props.descriptions.get(entry.agent)} routes={outgoing} />
                  </TooltipContent>
                </Tooltip>
              )
            })}
          </div>
        </div>
        <div className="flex h-14 shrink-0 items-center justify-end gap-4 px-3">
          <div className="me-auto flex items-center gap-4 text-xs text-muted-foreground max-sm:hidden">
            <span data-factory="key">Handoff</span>
            {returns || simulating ? (
              <span data-factory="key" data-return>
                Return
              </span>
            ) : null}
          </div>
          <div className="flex items-center gap-0.5 rounded-lg border bg-background p-0.5">
            <IconButton icon={IconMinus} aria-label="Zoom out" onClick={() => zoom(-25)} disabled={view.zoom <= 25} />
            <Button
              variant="ghost"
              size="sm"
              aria-label="Reset zoom"
              className="tabular-nums"
              onClick={() => setView(initial)}
            >
              {Math.round(view.zoom)}%
            </Button>
            <IconButton icon={IconPlus} aria-label="Zoom in" onClick={() => zoom(25)} disabled={view.zoom >= 400} />
            <IconButton icon={IconMaximize} aria-label="Fit to view" onClick={() => setView(initial)} />
          </div>
        </div>
      </div>
    </>
  )
}

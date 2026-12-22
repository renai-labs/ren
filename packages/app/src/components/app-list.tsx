import { Search } from "@ren/schema/search"
import type { Skill } from "@ren/schema/skill"
import { Link } from "@ren/ui/link"
import { lazy, Suspense, useState, type ComponentProps, type ReactNode } from "react"
import { useNavigate } from "@tanstack/react-router"
import { IconBook, IconChevronRight, IconCoin, IconPlus, IconRosetteDiscountCheckFilled } from "@tabler/icons-react"
import { Badge } from "@ren/ui/badge"
import { Button, IconButton, buttonVariants } from "@ren/ui/button"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@ren/ui/collapsible"
import { DialogContent, DialogDescription, DialogHeader, DialogTitle, OpenDialog } from "@ren/ui/dialog"
import { Input } from "@ren/ui/input"
import { Loading } from "@ren/ui/loading"
import { formatUsdRate } from "@ren/ui/format"
import { Item, ItemActions, ItemMedia, ItemSummary } from "@ren/ui/item"
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@ren/ui/sheet"
import { ActionButton, actionButton } from "./action-form.js"
import { Tip } from "@ren/ui/tooltip"
import { AppIcon, appTile } from "./app-icon.js"
import { AccountRowMenu } from "./account-menu.js"
import { useAppProfiles } from "../lib/use-app-profiles.js"
import { DefaultIcon } from "./default-icon.js"
import { GitHubMark } from "../icons/brands.js"
import { StatusDot } from "./status-dot.js"
import { ReadMore } from "./read-more.js"
import { useToolbarSearch } from "./toolbar-search.js"
import { WorkspacePending } from "./workspace-pending.js"
import { reachedSpaces } from "../lib/apps.js"
import { plural } from "../lib/format.js"
import { McpInspect } from "../lib/mcp-inspect.js"
import { QueryResult } from "../lib/query-result.js"
import { cn } from "cn"
import { Apps, type AppListingTool } from "@ren/client"
import { RouterContext } from "../lib/router-context.js"
import { useAppFacts, useApps } from "../lib/use-app.js"

// oxlint-disable-next-line ren/no-comments -- Markdown brings Streamdown and its plugins; the app shell's loading skeleton imports this file, so it loads only when a skill or tool opens.
const loadMarkdown = () => import("./markdown.js")
const Markdown = lazy(() => loadMarkdown().then((module) => ({ default: module.Markdown })))
const preloadMarkdown = () => void loadMarkdown()
export const resourceLayout = {
  layout: "wide",
  flush: true,
  className: "flex max-h-[85dvh] flex-col gap-0 overflow-hidden",
} as const
export const toolBody = "flex flex-1 flex-col overflow-y-auto overscroll-contain px-4 pb-3"
const upstreamLayout = { layout: "confirm", className: "justify-items-center gap-4 p-6" } as const

type App = Apps.CatalogApp
type Section = { title: string; children?: ReactNode; count?: number | undefined }

export function AppSection(props: Section & { heading?: ReactNode }) {
  return (
    <section className="flex flex-col gap-2 in-data-[screen=apps]:gap-(--ui-space-xl)">
      <h2 className="ui-label ui-leading-normal ui-ink-secondary in-data-[screen=apps]:ui-text-regular in-data-[screen=apps]:ui-ink-primary">
        {props.heading ?? props.title}
        {props.count === undefined ? null : <span className="ml-1.5 ui-ink-muted">{props.count}</span>}
      </h2>
      <AppGrid label={props.title}>{props.children}</AppGrid>
    </section>
  )
}

const grid =
  "-mx-2 grid grid-cols-[repeat(auto-fill,minmax(min(100%,var(--container-xs)),1fr))] gap-x-5 gap-y-1 in-data-[screen=apps]:-mx-(--ui-space-2xl)"

export function AppGrid({ label, className = grid, ...props }: ComponentProps<"div"> & { label: string }) {
  // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- a grid of Item rows; Item renders a div
  return <div role="list" aria-label={label} className={className} {...props} />
}

const sample = { name: "Team app", caption: "Tools for your team’s work" }

export function AppRowSample(props: { count?: number }) {
  const className = "size-10 [&_svg:not([class*='size-'])]:size-6"
  const add = <IconButton icon={IconPlus} size="icon" className={className} aria-label="Add app to a space" />
  return <SampleRows count={props.count ?? 1} action={add} />
}

export const catalogRow = (app: App, open: (app: App) => void) => ({
  name: app.name,
  icon: app.icon,
  caption: app.description,
  onOpen: () => open(app),
})

export function useOpenApp() {
  const navigate = useNavigate()
  return (app: App) => void navigate({ to: "/apps/$appId", params: { appId: app.id } })
}

export function SampleRows({ count, ...props }: { count: number; compact?: boolean; action?: ReactNode }) {
  return Array.from({ length: count }, (_, index) => <AppRow key={index} {...sample} {...props} />)
}

export function useAddButton<T extends { id: string }>(add: (item: T) => Promise<unknown>) {
  const [pending, setPending] = useState<readonly string[]>([])
  return (item: T, options: { label?: string; disabled?: boolean; exclusive?: boolean }) => {
    const onClick = () => {
      setPending((ids) => [...ids, item.id])
      void add(item).finally(() => setPending((ids) => ids.filter((id) => id !== item.id)))
    }
    const action = { "aria-label": options.label, pending: pending.includes(item.id), onClick }
    const disabled = options.disabled || (options.exclusive && pending.length > 0)
    return (
      <ActionButton variant="outline" size="sm" {...action} disabled={disabled}>
        Add
      </ActionButton>
    )
  }
}

export function AddInput({ onAdd, ...input }: ComponentProps<typeof Input> & { onAdd: () => void }) {
  const submit = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== "Enter" || event.nativeEvent.isComposing) return
    event.preventDefault()
    onAdd()
  }
  return <Input {...input} onKeyDown={submit} />
}

export function AppListingSample(props: { title?: string | undefined; count?: number | undefined }) {
  return (
    <AppSection title={props.title ?? "All apps"}>
      <AppRowSample count={props.count ?? 6} />
    </AppSection>
  )
}

function OpenRow(props: { name: string; onOpen?: () => void; slot: "app-open" | "account-open" }) {
  if (!props.onOpen) return <span className="truncate">{props.name}</span>
  return (
    <Button
      variant="ghost"
      data-slot={props.slot}
      title={props.name}
      onClick={props.onOpen}
      className="block h-auto min-w-0 justify-start truncate rounded-none border-0 p-0 text-left after:absolute after:inset-0 after:rounded-lg active:not-aria-[haspopup]:scale-none"
    >
      {props.name}
    </Button>
  )
}

export function AppRow(props: {
  name: string
  icon?: string | null
  caption: string
  attention?: boolean | undefined
  attentionLabel?: string | undefined
  compact?: boolean | undefined
  onOpen?: () => void
  action?: ReactNode
}) {
  const label = props.attentionLabel
  return (
    <Item
      // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- Item renders a div inside the list grid
      role="listitem"
      data-app-row=""
      className={cn(
        "relative flex-nowrap gap-3 rounded-(--ui-r-card) focus-within:border-(--ui-edge-faint) focus-within:bg-(--ui-card) focus-within:ui-contact-shadow hover:border-(--ui-edge-faint) hover:bg-(--ui-card) hover:ui-contact-shadow",
        "in-data-[screen=apps]:min-h-(--settings-row) in-data-[screen=apps]:px-(--settings-pad) in-data-[screen=apps]:py-(--ui-space-sm)",
        props.compact ? "px-2 py-2.5" : "p-2",
      )}
    >
      <ItemMedia className="self-center group-has-[[data-slot=item-description]]/item:self-center">
        <AppIcon name={props.name} description={props.caption} icon={props.icon} className="size-(--ui-toolbar)" />
      </ItemMedia>
      <ItemSummary
        className="max-w-full"
        description={props.caption}
        descriptionClassName={props.compact ? "line-clamp-1" : undefined}
      >
        <OpenRow {...props} slot="app-open" />
        {props.attention ? (
          <span
            // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- a colored dot drawn with CSS, announced as an image
            role="img"
            aria-label={label ?? "Needs attention"}
            title={label}
            className={cn("size-1.5 shrink-0 rounded-full bg-chart-3", label && "relative z-10")}
          />
        ) : null}
      </ItemSummary>
      {props.action ? (
        <ItemActions className="pointer-events-none relative [&_a]:pointer-events-auto [&_button]:pointer-events-auto">
          {props.action}
        </ItemActions>
      ) : null}
    </Item>
  )
}

export function AppSheet(props: { app: App | undefined; onClose: () => void; children?: ReactNode }) {
  const app = props.app
  const details = app ? (
    <div
      data-screen="app"
      data-app-surface="sheet"
      className="flex flex-1 flex-col gap-9 overflow-y-auto overscroll-contain px-7 pt-7 pb-10"
    >
      <SheetHeader className="gap-4 p-0">
        <AppIcon {...app} size="xl" />
        <div className="flex items-center justify-between gap-8">
          <div className="flex min-w-0 flex-col gap-1.5">
            <SheetTitle className="flex items-center gap-1.5 text-lg/7">
              {app.name}
              {app.source === "registry" ? (
                <IconRosetteDiscountCheckFilled aria-label="From Ren’s registry" className="size-4 text-link" />
              ) : null}
            </SheetTitle>
            <ReadMore>
              <SheetDescription className="leading-5">{app.listing?.body ?? app.description}</SheetDescription>
            </ReadMore>
          </div>
        </div>
      </SheetHeader>
      {props.children}
      <AppSections app={app} />
    </div>
  ) : null
  return (
    <Sheet open={app !== undefined} onOpenChange={(open) => !open && props.onClose()}>
      <SheetContent className="gap-0 data-[side=right]:sm:max-w-xl">
        {details ?? <SheetTitle className="sr-only">App</SheetTitle>}
      </SheetContent>
    </Sheet>
  )
}

export function ResourceLabel(props: { name: string | React.ReactElement; className?: string; children: ReactNode }) {
  const line = (value: ReactNode, className: string) =>
    typeof value === "string" ? <span className={className}>{value}</span> : value
  return (
    <span data-slot="resource-label" className={cn("flex min-w-0 flex-1 flex-col", props.className)}>
      {line(props.name, "truncate text-sm")}
      {line(props.children, "truncate text-xs text-muted-foreground")}
    </span>
  )
}

const detailList =
  "in-data-[screen=app]:-mx-(--ui-gutter) in-data-[screen=app]:gap-x-(--ui-space-2xl) in-data-[screen=app]:gap-y-(--ui-space-2xs)"
const detailRow = "in-data-[screen=app]:gap-(--ui-space-lg) in-data-[screen=app]:px-(--ui-gutter)"
const cardClass = cn(
  "h-auto min-w-0 justify-start gap-3 rounded-lg p-2 text-left active:not-aria-[haspopup]:scale-none",
  "in-data-[screen=app]:min-h-(--ui-header) in-data-[screen=app]:py-(--ui-space-sm)",
  detailRow,
)
const cardLabel =
  "in-data-[screen=app]:[&>span:first-child]:ui-leading-compact in-data-[screen=app]:[&>span:first-child]:ui-ink-secondary"
const preview = { "aria-haspopup": "dialog", onPointerEnter: preloadMarkdown, onFocus: preloadMarkdown } as const

type ResourceProps = { name: string; icon: ReactNode; caption: ReactNode; tooltip?: string | undefined }

function Resource(props: ResourceProps & ({ onOpen: (() => void) | undefined } | { children: ReactNode })) {
  const [open, setOpen] = useState(false)
  const action =
    "onOpen" in props
      ? { onClick: props.onOpen, disabled: !props.onOpen }
      : { ...preview, onClick: () => setOpen(true) }
  const button = (
    <Button variant="ghost" {...action} className={cardClass}>
      {props.icon}
      <ResourceLabel name={props.name} className={cardLabel}>
        {props.caption}
      </ResourceLabel>
    </Button>
  )
  return (
    <>
      {"tooltip" in props ? <Tip label={props.tooltip}>{button}</Tip> : button}
      {open && "children" in props ? <OpenDialog onClose={() => setOpen(false)}>{props.children}</OpenDialog> : null}
    </>
  )
}

type Mcp = NonNullable<App["mcps"]>[string]
type Tools = { tools: ReadonlyArray<AppListingTool> }
type ToolSource = { appId: string; slug: string; source: number | (Tools & { pending: boolean; empty: string }) }

function McpCards(props: { app: App; entries: [string, Mcp][] }) {
  const app = props.app
  const tile = appTile(app)
  const custom = app.source === "custom"
  const urls = props.entries.flatMap(([, { transport }]) =>
    custom && transport.type === "remote" && URL.parse(transport.url)?.protocol === "https:" ? [transport.url] : [],
  )
  const queries = McpInspect.useResults(urls)
  const credits = Apps.hasManaged(app)
  const sourceOf = (slug: string, transport: Mcp["transport"]): ToolSource["source"] => {
    if (!custom) return app.listing?.toolCounts[slug] ?? 0
    const query = transport.type === "remote" ? queries.get(transport.url) : undefined
    const fallback = transport.type === "local" ? "Tools show after the first chat" : "No tools listed."
    const empty = query ? McpInspect.noTools(query.result) : fallback
    return { pending: query?.status === "checking", tools: query?.result?.tools ?? [], empty }
  }
  const cards = props.entries.map(([slug, mcp]) => {
    const source = sourceOf(slug, mcp.transport)
    const inspected = typeof source !== "number"
    const count = inspected ? source.tools.length : source
    const summary = count ? plural(count, "tool") : inspected && source.empty.replace(/\.$/u, "")
    const label = inspected && source.pending ? "Checking tools…" : summary
    const icon = tile ? <DefaultIcon kind="mcp" name={slug} tile={tile} /> : <AppIcon {...app} size="lg" />
    const tooltip = mcp.transport.type === "managed" ? "Uses Ren credits" : undefined
    const caption = (
      <span className="flex flex-wrap items-center gap-x-1 text-xs text-muted-foreground">
        {label && `${label} · `}
        {usageLabel(mcp, { credits })}
      </span>
    )
    return (
      <Resource key={slug} name={slug} icon={icon} caption={caption} tooltip={tooltip}>
        <McpDialog slug={slug} icon={icon} mcp={mcp} appId={app.id} source={source} />
      </Resource>
    )
  })
  return <SheetSection title="MCPs" cards={cards} />
}

const managedLabel = (
  <>
    Ren managed
    <IconCoin aria-hidden data-icon="inline-end" className="size-3" />
  </>
)

export function useAppDependencies(slugs: readonly string[]) {
  const direct = useApps(slugs)
  const children = (slug: string) => direct.of(slug)?.dependsOn ?? []
  const nested = useApps(slugs.flatMap(children))
  return { direct: direct.of, nested: nested.of, children }
}

function DependencyCards(props: { app: App }) {
  const open = useOpenApp()
  const apps = useAppDependencies(props.app.dependsOn)
  const cards = props.app.dependsOn.map((slug) => {
    const app = apps.direct(slug)
    const includes = apps.children(slug).map((each) => apps.nested(each)?.name ?? each)
    const name = app?.name ?? slug
    const caption = includes.length ? `Includes ${includes.join(", ")}` : (app?.description ?? "")
    const icon = <AppIcon {...app} name={name} size="lg" />
    return <Resource key={slug} name={name} icon={icon} caption={caption} onOpen={app && (() => open(app))} />
  })
  return (
    <SheetSection title="Apps" cards={cards}>
      <p className="-mt-3 text-sm text-muted-foreground in-data-[screen=app]:mt-0">
        Adding {props.app.name} to a space adds these apps too. Each one connects on its own.
      </p>
    </SheetSection>
  )
}

function Information(props: { app: App }) {
  const app = props.app
  const { source, categories, tools, skills } = useAppFacts(app)
  const mcps = Object.values(app.mcps ?? {}).filter((mcp) => mcp.transport.type !== "managed")
  const access = [
    Apps.hasManaged(app) && "Managed by Ren",
    Apps.signsInFirst(app) && "OAuth sign-in",
    mcps.some((mcp) => mcp.auth.type !== "none" && mcp.auth.type !== "oauth") && "API key",
  ]
    .filter(Boolean)
    .join(", ")
  const includes = [tools ?? (mcps.length ? plural(mcps.length, "MCP") : ""), skills].filter(Boolean).join(", ")
  const facts = {
    Source: source,
    ...(categories.length && { Category: categories.join(", ") }),
    ...(access && { Access: access }),
    ...(includes && { Includes: includes }),
  }
  return (
    <SheetSection title="Information">
      <dl className="divide-y divide-(--ui-divider) ui-surface-card bg-card text-sm">
        {Object.entries(facts).map(([term, value]) => (
          <div key={term} className="grid grid-cols-[--spacing(40)_1fr] gap-4 px-4 py-3">
            <dt className="text-muted-foreground">{term}</dt>
            <dd className="min-w-0 wrap-anywhere">{value}</dd>
          </div>
        ))}
      </dl>
    </SheetSection>
  )
}

export function AppSections(props: { app: App }) {
  const app = props.app
  const mcps = Object.entries(app.mcps ?? {})
  const skills = Object.entries(app.skills ?? {})
  return (
    <>
      {app.dependsOn.length > 0 ? <DependencyCards app={app} /> : null}
      {mcps.length ? <McpCards app={app} entries={mcps} /> : null}
      {skills.length ? <SkillCards app={app} entries={skills} /> : null}
      <Information app={app} />
    </>
  )
}

const usageLabel = ({ transport, auth }: Mcp, { credits }: { credits: boolean }) => {
  if (transport.type === "managed") return managedLabel
  if (credits && (auth.type !== "none" || transport.type === "provider")) return "Uses your account"
  if (transport.type === "remote") return "streamable-http"
  if (transport.type === "local") return "stdio"
  return transport.provider
}

type Summary = typeof Skill.Summary.Encoded

export const skillCaption = (skill: Summary) => (skill.type === "content" ? skill.description : skill.upstream.url)

export function useAppSkills(idOrSlug: string, options: { refetchOnWindowFocus?: boolean } = {}) {
  return RouterContext.useRead((api) => api["app-skills"].get, { idOrSlug }, { gcTime: 0, ...options })
}

const markdown = (text: string, className: string) => (
  <Suspense fallback={null}>
    <Markdown className={className}>{text}</Markdown>
  </Suspense>
)

function SkillInstructions(props: { appId: string; slug: string }) {
  const skills = useAppSkills(props.appId)
  if (skills.data === undefined)
    return (
      <WorkspacePending
        result={QueryResult.of(skills)}
        icon={<IconBook />}
        title="Couldn’t load the skill’s instructions"
        onRetry={() => void skills.refetch()}
      />
    )
  const skill = skills.data[props.slug]
  if (skill?.type !== "content" || !skill.instructions.trim()) return null
  return (
    <div className="mx-6 mb-6 min-h-0 overflow-y-auto overscroll-contain rounded-xl border bg-card px-5 py-4">
      {markdown(skill.instructions, "text-sm/6 [&>div>:first-child>:first-child]:mt-0")}
    </div>
  )
}

function UpstreamLink({ upstream }: Extract<Summary, { type: "upstream" }>) {
  const host = URL.parse(upstream.url)?.hostname
  const github = host === "github.com"
  const folder = upstream.path === "." ? "" : `/tree/${upstream.ref ?? "HEAD"}/${upstream.path}`
  const href = github ? `${upstream.url.replace(/\/$/u, "")}${folder}` : upstream.url
  const className = buttonVariants({ variant: "secondary", size: "sm", className: "w-fit" })
  return (
    <Link href={href} external appearance="plain" className={className}>
      {github ? <GitHubMark data-icon="inline-start" /> : null}
      {github ? "View on GitHub" : (host ?? upstream.url)}
    </Link>
  )
}

function SkillCards(props: { app: App; entries: [string, Summary][] }) {
  const tile = appTile(props.app)
  const cards = props.entries.map(([slug, skill]) => {
    const content = skill.type === "content"
    const caption = skillCaption(skill)
    const icon = <DefaultIcon kind="skill" name={slug} description={content ? caption : undefined} tile={tile} />
    return (
      <Resource key={slug} name={slug} icon={icon} caption={caption}>
        <DialogContent {...(content ? resourceLayout : upstreamLayout)}>
          <DialogHeader className={content ? "gap-3 px-6 pt-6 pr-14 pb-5" : "items-center gap-3 px-8 text-center"}>
            {icon}
            <DialogTitle className="text-lg [overflow-wrap:anywhere]">
              {slug} <span className="font-normal text-muted-foreground">Skill</span>
            </DialogTitle>
            {content ? <DialogDescription className="text-pretty">{caption}</DialogDescription> : null}
          </DialogHeader>
          {content ? <SkillInstructions appId={props.app.id} slug={slug} /> : <UpstreamLink {...skill} />}
        </DialogContent>
      </Resource>
    )
  })
  return <SheetSection title="Skills" cards={cards} />
}

function SheetSection(props: Section & { actions?: ReactNode; cards?: ReactNode[] }) {
  const gap = props.count === undefined ? "gap-5" : "gap-3"
  return (
    <section
      data-slot="app-detail-section"
      className={cn("flex flex-col in-data-[screen=app]:relative in-data-[screen=app]:gap-(--ui-gutter)", gap)}
    >
      <div className="flex min-h-6.5 items-center justify-between gap-2 in-data-[screen=app]:min-h-(--ui-ctl) in-data-[screen=app]:gap-(--ui-space-xl)">
        <h3
          data-resources={props.cards?.length}
          className="relative text-base font-medium in-data-[screen=app]:ui-leading-compact in-data-[screen=app]:ui-ink-primary"
        >
          {props.title}
          {props.count ? (
            <span className="ml-1.5 text-muted-foreground tabular-nums in-data-[screen=app]:ms-(--ui-space-sm) in-data-[screen=app]:ui-caption in-data-[screen=app]:ui-weight-normal">
              {props.count}
            </span>
          ) : null}
        </h3>
        {props.actions}
      </div>
      {props.children}
      {props.cards ? (
        <div className={cn("-mx-2 grid grid-cols-2 gap-x-4 gap-y-1", detailList)}>{props.cards}</div>
      ) : null}
    </section>
  )
}

export function ToolGroups(props: Tools) {
  const groups = McpInspect.groups(props.tools)
  return (["Read", "Write"] as const).map((title) => {
    const tools = groups[title]
    return tools ? <ToolGroup key={title} title={title} tools={tools} /> : null
  })
}

function ToolGroup(props: Tools & { title: string }) {
  return (
    <Collapsible defaultOpen render={<section aria-label={`${props.title} tools`} />}>
      <div className="sticky top-0 z-10 bg-background pt-3">
        <CollapsibleTrigger
          render={<Button variant="ghost" className="group/group w-full justify-between px-2 font-medium" />}
        >
          <span className="flex items-baseline gap-1.5">
            {props.title}
            <span className="font-normal text-muted-foreground tabular-nums">{props.tools.length}</span>
          </span>
          <IconChevronRight
            data-icon="inline-end"
            className="text-muted-foreground transition-transform duration-150 ease-out group-aria-expanded/group:rotate-90"
          />
        </CollapsibleTrigger>
      </div>
      <CollapsibleContent>
        <ul className="divide-y px-2 pb-2">
          {props.tools.map(({ name, price, description }) => (
            <li key={name} className="flex flex-col gap-1 py-3">
              <div className="flex flex-col gap-1 sm:flex-row sm:items-baseline sm:justify-between sm:gap-4">
                <span className="min-w-0 font-mono text-sm break-all">{name}</span>
                {price ? (
                  <span className="shrink-0 text-sm text-muted-foreground tabular-nums">
                    {price.usd === 0 ? "Free" : `${formatUsdRate(price.usd)} / ${price.unit}`}
                  </span>
                ) : null}
              </div>
              {description ? <ReadMore>{markdown(description, "text-sm/6 text-muted-foreground")}</ReadMore> : null}
              {price?.note ? <p className="text-xs/5 text-muted-foreground">{price.note}</p> : null}
            </li>
          ))}
        </ul>
      </CollapsibleContent>
    </Collapsible>
  )
}

const toolSample = Array.from({ length: 6 }, (_, index) => ({
  name: `tool_${index}`,
  description: "What this tool does",
  readOnly: true,
}))

function useTools({ appId, source, slug }: ToolSource) {
  const enabled = typeof source === "number" && source > 0
  const listed = RouterContext.useRead((api) => api["app-tools"].get, { idOrSlug: appId }, { enabled })
  if (typeof source !== "number") return { ...source, sample: toolSample.length }
  const empty = listed.isError
    ? "Couldn’t load this MCP’s tools. Close and open it to try again."
    : "The registry doesn’t list this MCP’s tools yet."
  return { sample: source, tools: listed.data?.[slug] ?? [], pending: enabled && listed.isPending, empty }
}

function McpDialog(props: ToolSource & { mcp: Mcp; icon: ReactNode }) {
  const { tools, pending, sample, empty } = useTools(props)
  const count = pending ? sample : tools.length
  const { query, toolbar } = useToolbarSearch(`Search ${plural(count, "tool")}`)
  const shown = pending
    ? toolSample.slice(0, count)
    : tools.filter((tool) => Search.matches(query, tool.name, tool.description))
  return (
    <DialogContent {...resourceLayout}>
      <DialogHeader className="flex-row items-center justify-between gap-4 border-b py-4 pr-14 pl-6">
        <div className="flex min-w-0 items-center gap-3">
          {props.icon}
          <div className="flex min-w-0 flex-col gap-1">
            <DialogTitle className="flex min-w-0 items-baseline gap-2">
              <span className="truncate">{props.mcp.name}</span>
              <span className="text-sm font-normal text-muted-foreground">MCP</span>
            </DialogTitle>
            {props.mcp.transport.type === "managed" ? (
              <DialogDescription className="flex flex-wrap items-center gap-x-1 text-xs">
                {managedLabel}· Uses Ren credits
              </DialogDescription>
            ) : null}
          </div>
        </div>
        {count > 0 ? toolbar : null}
      </DialogHeader>
      <div className={toolBody}>
        <Loading loading={pending} label="Loading tools">
          {shown.length ? (
            <ToolGroups key={pending ? "sample" : "tools"} tools={shown} />
          ) : (
            <p className="py-10 text-center text-sm text-muted-foreground">
              {tools.length ? `No tools match “${query.trim()}”` : empty}
            </p>
          )}
        </Loading>
      </div>
    </DialogContent>
  )
}

export function SpacePills(props: { profile: Apps.Profile; adding?: string }) {
  const names = props.adding !== undefined && props.profile.kind === "private" ? [] : reachedSpaces(props.profile)
  const pill = "rounded-full px-2 font-normal"
  if (names.length === 0 && props.adding === undefined)
    return <span className="text-xs text-muted-foreground">Not in any space</span>
  return (
    <>
      {names.map((name) => (
        <Badge key={name} variant="secondary" className={pill}>
          {name}
        </Badge>
      ))}
      {props.adding !== undefined ? <Badge className={pill}>+ {props.adding}</Badge> : null}
    </>
  )
}

export const newAccount = (onClick: () => void, variant: "default" | "outline" = "default") =>
  actionButton("New account", onClick, { icon: IconPlus, size: "sm", variant })

export function AccountList(props: {
  title: string
  app: Pick<App, "mcps">
  actions?: ReactNode
  profiles: ReadonlyArray<Apps.Profile>
  empty?: string | undefined
  note?: ((profile: Apps.Profile) => string | null) | undefined
  from?: Apps.From | undefined
  onOpen: (profile: Apps.Profile) => void
}) {
  const ids = props.profiles.map((profile) => profile.appId)
  const accounts = useAppProfiles(ids, { enabled: ids.length > 0 })
  const rows = props.profiles.map((profile) => {
    const status = Apps.statusOf(props.app, [profile])
    const caption = [status === "connected" ? undefined : Apps.statusLabel[status], props.note?.(profile)]
      .filter(Boolean)
      .join(" · ")
    const name = <OpenRow name={profile.name} slot="account-open" onOpen={() => props.onOpen(profile)} />
    return (
      <div
        key={profile.id}
        data-slot="account-row"
        className={cn(
          "group/row relative flex min-h-(--ui-header) items-center gap-3 rounded-(--ui-r) px-3 py-(--ui-space-sm) transition-colors duration-150 ease-out has-[[data-slot=account-open]:hover]:bg-(--ui-hover) in-data-[screen=app]:[&>:first-child]:mx-(--ui-space-sm)",
          detailRow,
        )}
      >
        <StatusDot status={status} />
        <ResourceLabel name={name}>{caption || null}</ResourceLabel>
        <div className="flex max-w-1/2 flex-wrap justify-end gap-1">
          <SpacePills profile={profile} />
        </div>
        <AccountRowMenu profile={profile} app={props.app} from={props.from} accounts={accounts.of(profile.appId)} />
      </div>
    )
  })
  return (
    <SheetSection title={props.title} count={rows.length} actions={props.actions}>
      {rows.length ? (
        <div className={cn("-mx-3 flex flex-col gap-1", detailList)}>{rows}</div>
      ) : (
        <p className="text-sm text-muted-foreground">{props.empty ?? "No accounts yet"}</p>
      )}
    </SheetSection>
  )
}

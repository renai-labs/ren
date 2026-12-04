import type {
  TemplateDetail as ApiTemplateDetail,
  TemplateListing,
  TemplateSummary as ApiTemplateSummary,
  TemplateUsedApp,
} from "@ren/client"
import { IconSearch } from "@tabler/icons-react"
import { useEffect, useId, useMemo, useState, type ReactNode } from "react"
import { ChevronRightIcon } from "../ui/icons.js"
import { TemplateDetailContent } from "./template-detail.js"
import type { Addition, Listing, TemplateDetail, TemplateSummary } from "./template-types.js"

type LoadState<T> =
  | { status: "loading" }
  | { status: "ready"; value: T }
  | { status: "not-found" }
  | { status: "error" }

type Route = { kind: "list" } | { kind: "detail"; slug: string }

const API_URL = (import.meta.env.PUBLIC_REN_API_URL || "https://api.useren.ai").replace(/\/+$/u, "")
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u

class HttpError extends Error {
  constructor(readonly status: number) {
    super(`Request failed with ${status}`)
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

const asString = (value: unknown) => (typeof value === "string" ? value : undefined)

const asText = (value: unknown) => asString(value) ?? ""

const asTexts = (value: unknown) =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : []

const asKeys = (value: unknown) => (isRecord(value) ? Object.keys(value) : [])

// An API object that the site has not validated: each field of `T` can be missing or have any value.
// The parsers read responses through it, so a field that the API renames or removes is a type error.
type Unchecked<T> = { readonly [K in keyof T]?: unknown }

function unchecked<T>(value: unknown): Unchecked<T> | undefined {
  return isRecord(value) ? value : undefined
}

const parseListing = (value: unknown): Listing => {
  const listing = unchecked<TemplateListing>(value)
  if (!listing) return { categories: [], examplePrompts: [], body: "" }
  const image = asText(listing.image)
  return {
    categories: [
      ...new Set(
        (isRecord(listing.categories)
          ? Object.values(listing.categories).flatMap(asTexts)
          : asTexts(listing.categories)
        ).filter(Boolean),
      ),
    ],
    examplePrompts: asTexts(listing.examplePrompts),
    body: asText(listing.body),
    ...(image.startsWith("https://") && { image }),
  }
}

const parseSummary = (value: unknown): TemplateSummary | undefined => {
  const summary = unchecked<ApiTemplateSummary>(value)
  if (!summary) return
  const slug = asString(summary.slug)
  const name = asString(summary.name)
  const description = asString(summary.description)
  if (!slug || !name || !description || !asString(summary.publisher)) return
  return { slug, name, description, listing: parseListing(summary.listing) }
}

const providers: Record<string, string> = { github: "GitHub", slack: "Slack" }

const accessNotes: Record<string, string> = {
  credits: "Runs on Ren credits. No account needed.",
  none: "No account needed.",
  "sign-in": "Connect your account in the first chat.",
} satisfies Record<TemplateUsedApp["access"], string>

const entriesOf = (value: unknown) =>
  isRecord(value) ? Object.entries(value).flatMap(([key, item]) => (isRecord(item) ? [[key, item] as const] : [])) : []

const parseDetail = (value: unknown): TemplateDetail | undefined => {
  const summary = parseSummary(value)
  const detail = unchecked<ApiTemplateDetail>(value)
  if (!summary || !detail) return
  const fragment: Record<string, unknown> = isRecord(detail.fragment) ? detail.fragment : {}
  const factory: Record<string, unknown> = isRecord(fragment.factory) ? fragment.factory : {}
  const agents = entriesOf(fragment.agents)
  const usesApps = isRecord(fragment.uses) ? asTexts(fragment.uses.apps) : []
  const channels = entriesOf(fragment.channels)
  const routes = (Array.isArray(factory.agents) ? factory.agents : []).flatMap((node) => {
    if (!isRecord(node) || !Array.isArray(node.to)) return []
    return node.to.flatMap((edge) => (isRecord(edge) ? [`${asText(node.agent)} → ${asText(edge.agent)}`] : []))
  })
  const memory = asKeys(fragment.memory)
  const registry = new Map(
    (Array.isArray(detail.apps) ? detail.apps : []).flatMap((item) => {
      const app = unchecked<TemplateUsedApp>(item)
      return app ? [[asText(app.slug), app] as const] : []
    }),
  )
  const additions: Addition[] = [
    ...agents.map(([name, agent]) => ({
      kind: agent.isSubagent === true ? "Subagent" : "Agent",
      name,
      detail: asText(agent.description),
    })),
    ...(routes.length ? [{ kind: "Factory", name: routes.join(", "), detail: "Hands work between the agents." }] : []),
    ...entriesOf(fragment.apps).map(([slug, app]) => ({
      kind: "App",
      name: asString(app.name) ?? slug,
      detail: `Part of this template. Skills: ${asKeys(app.skills).join(", ")}.`,
    })),
    ...usesApps.map((slug) => {
      const app = registry.get(slug)
      const icon = asText(app?.icon)
      const used = {
        kind: "Uses",
        name: asString(app?.name) ?? slug,
        detail: accessNotes[asText(app?.access)] ?? accessNotes["sign-in"] ?? "",
      }
      return icon.startsWith("https://") ? Object.assign(used, { icon }) : used
    }),
    ...channels.map(([slug, channel]) => ({
      kind: providers[asText(channel.kind)] ?? asText(channel.kind),
      name: slug,
      detail: asText(channel.purpose),
    })),
    ...entriesOf(fragment.schedules).map(([slug, schedule]) => ({
      kind: "Schedule",
      name: asString(schedule.name) ?? slug,
      detail: `${asText(schedule.cron)} · ${asText(schedule.timeZone)}. Off until you turn it on.`,
    })),
    ...entriesOf(fragment.webhooks).map(([slug, hook]) => ({
      kind: "Webhook",
      name: slug,
      detail: asString(hook.app)
        ? `From the ${asText(hook.app)} app`
        : "A custom webhook. You get its URL after the install.",
    })),
    ...(memory.length ? [{ kind: "Memory", name: memory.join(", "), detail: "Memory for a new space" }] : []),
  ]
  return { ...summary, additions }
}

const fetchJson = async (path: string, signal: AbortSignal): Promise<unknown> => {
  const response = await fetch(`${API_URL}${path}`, {
    signal,
    headers: { accept: "application/json" },
  })
  if (!response.ok) throw new HttpError(response.status)
  return response.json()
}

function LoadingCards() {
  return (
    <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3" aria-busy="true">
      <p className="sr-only">Loading templates</p>
      {Array.from({ length: 6 }, (_, index) => (
        <div key={index} className="flex flex-col gap-4 rounded-2xl bg-l-surface p-3">
          <div className="aspect-[4/3] animate-pulse rounded-xl bg-l-soft" />
          <div className="flex flex-col gap-2 px-2 pb-2">
            <div className="h-5 w-32 animate-pulse rounded-sm bg-l-soft" />
            <div className="h-4 w-48 animate-pulse rounded-sm bg-l-soft" />
          </div>
        </div>
      ))}
    </div>
  )
}

function Notice(props: { title: string; text: string; action?: ReactNode }) {
  return (
    <div className="mt-8 flex flex-col items-center rounded-2xl bg-l-surface px-6 py-12 text-center">
      <p className="l-title-sm text-l-fg">{props.title}</p>
      <p className="mt-2 l-body text-l-muted">{props.text}</p>
      {props.action}
    </div>
  )
}

function ErrorState(props: { title?: string; onRetry: () => void }) {
  return (
    <Notice
      title={props.title ?? "Templates did not load"}
      text="Check your connection and try again."
      action={
        <button type="button" onClick={props.onRetry} className="mt-5 l-btn-soft l-btn">
          Try again
        </button>
      }
    />
  )
}

function Cover(props: { template: TemplateSummary }) {
  return props.template.listing.image ? (
    <img
      src={props.template.listing.image}
      alt=""
      loading="lazy"
      className="aspect-[4/3] w-full rounded-xl object-cover"
    />
  ) : (
    <div aria-hidden className="grid aspect-[4/3] place-items-center rounded-xl bg-l-soft">
      <span className="l-display text-l-muted">{props.template.name.at(0)}</span>
    </div>
  )
}

function TemplateCard(props: { template: TemplateSummary }) {
  const template = props.template
  return (
    <li className="group relative flex flex-col gap-4 rounded-2xl bg-l-surface p-3 transition-colors-quick hover:bg-l-soft">
      <Cover template={template} />
      <div className="px-1 pb-2">
        <h2 className="truncate text-lg/7 font-medium tracking-[-0.015em] text-l-fg">
          <a
            href={`/templates/${encodeURIComponent(template.slug)}/`}
            className="after:absolute after:inset-0 after:rounded-2xl focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-l-muted"
          >
            {template.name}
          </a>
        </h2>
        <p className="mt-1 line-clamp-2 l-small text-pretty text-l-muted">{template.description}</p>
      </div>
    </li>
  )
}

function CatalogList() {
  const [state, setState] = useState<LoadState<TemplateSummary[]>>({ status: "loading" })
  const [attempt, setAttempt] = useState(0)
  const [query, setQuery] = useState("")
  const [category, setCategory] = useState("")
  const searchId = useId()

  useEffect(() => {
    const controller = new AbortController()
    fetchJson("/template-catalog", controller.signal)
      .then((data) => {
        if (controller.signal.aborted) return
        const templates = Array.isArray(data)
          ? data.flatMap((item) => {
              const parsed = parseSummary(item)
              return parsed ? [parsed] : []
            })
          : []
        setState({ status: "ready", value: templates })
      })
      .catch(() => {
        if (!controller.signal.aborted) setState({ status: "error" })
      })
    return () => controller.abort()
  }, [attempt])

  const templates = useMemo(() => (state.status === "ready" ? state.value : []), [state])
  const categories = useMemo(
    () =>
      [...new Set(templates.flatMap((template) => template.listing.categories))].toSorted((a, b) => a.localeCompare(b)),
    [templates],
  )
  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase()
    return templates.filter((template) => {
      if (category && !template.listing.categories.includes(category)) return false
      if (!needle) return true
      return [
        template.name,
        template.description,
        template.listing.body,
        ...template.listing.categories,
        ...template.listing.examplePrompts,
      ].some((value) => value.toLowerCase().includes(needle))
    })
  }, [templates, query, category])

  return (
    <section className="l-wrap pt-16 pb-20 lg:pt-24 lg:pb-28">
      <div className="max-w-[720px] l-rise">
        <h1 className="l-display-sm text-l-fg lg:l-display-lg">Templates</h1>
      </div>

      <div className="mt-10 flex flex-col gap-4 lg:mt-14 lg:flex-row lg:items-center lg:justify-between">
        <fieldset className="flex flex-wrap gap-1.5">
          <legend className="sr-only">Category</legend>
          {["", ...categories].map((each) => (
            <button
              key={each || "all"}
              type="button"
              aria-pressed={category === each}
              onClick={() => setCategory(each)}
              className={`rounded-full px-3.5 py-1.5 l-small capitalize transition-colors-quick focus-visible:outline-2 focus-visible:outline-l-muted ${
                category === each ? "bg-l-soft text-l-fg" : "text-l-muted hover:text-l-fg"
              }`}
            >
              {each || "All"}
            </button>
          ))}
        </fieldset>
        <label htmlFor={searchId} className="relative lg:w-[320px]">
          <span className="sr-only">Search templates</span>
          <IconSearch
            className="pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2 text-l-muted"
            aria-hidden
          />
          <input
            id={searchId}
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search templates"
            className="h-10 w-full rounded-full bg-l-surface pr-4 pl-10 l-small text-l-fg placeholder:text-l-muted focus-visible:outline-2 focus-visible:outline-l-muted"
          />
        </label>
      </div>

      {state.status === "loading" ? <LoadingCards /> : null}
      {state.status === "error" ? (
        <ErrorState
          onRetry={() => {
            setState({ status: "loading" })
            setAttempt((value) => value + 1)
          }}
        />
      ) : null}
      {state.status === "ready" && templates.length === 0 ? (
        <Notice title="No templates yet" text="Check back soon for new templates." />
      ) : null}
      {state.status === "ready" && templates.length > 0 && filtered.length === 0 ? (
        <Notice
          title="No templates match"
          text="Try another search or category."
          action={
            <button
              type="button"
              onClick={() => {
                setQuery("")
                setCategory("")
              }}
              className="mt-5 l-btn-soft l-btn"
            >
              Clear filters
            </button>
          }
        />
      ) : null}
      {state.status === "ready" && filtered.length > 0 ? (
        <ul className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {filtered.map((template) => (
            <TemplateCard key={template.slug} template={template} />
          ))}
        </ul>
      ) : null}
    </section>
  )
}

function DetailLoading() {
  return (
    <section className="l-wrap pt-10 pb-20 lg:pt-14 lg:pb-28" aria-busy="true">
      <p className="sr-only">Loading template</p>
      <div className="mx-auto grid max-w-[960px] gap-10 lg:grid-cols-[minmax(0,1fr)_380px] lg:items-center lg:gap-14">
        <div className="flex flex-col gap-5">
          <div className="h-4 w-20 animate-pulse rounded-sm bg-l-surface" />
          <div className="h-12 w-72 animate-pulse rounded-sm bg-l-surface" />
          <div className="h-24 w-full max-w-[560px] animate-pulse rounded-sm bg-l-surface" />
          <div className="mt-3 h-10 w-56 animate-pulse rounded-full bg-l-surface" />
        </div>
        <div className="aspect-[4/3] w-full animate-pulse rounded-3xl bg-l-surface" />
      </div>
    </section>
  )
}

function NotFound() {
  return (
    <section className="l-wrap pt-16 pb-20 lg:pt-28 lg:pb-28">
      <p className="l-small text-l-muted">Template catalog</p>
      <h1 className="mt-3 l-display-sm text-l-fg lg:l-display">Template not found</h1>
      <p className="mt-5 max-w-[520px] l-lead text-l-muted">
        This template may have been removed or the link is wrong.
      </p>
      <a href="/templates/" className="mt-8 l-btn l-btn-solid">
        Browse templates
        <ChevronRightIcon />
      </a>
    </section>
  )
}

function TemplateDetailView(props: { slug: string }) {
  const [state, setState] = useState<LoadState<TemplateDetail>>({ status: "loading" })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    fetchJson(`/template-catalog/${encodeURIComponent(props.slug)}`, controller.signal)
      .then((data) => {
        if (controller.signal.aborted) return
        const detail = parseDetail(data)
        setState(detail ? { status: "ready", value: detail } : { status: "not-found" })
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return
        setState(error instanceof HttpError && error.status === 404 ? { status: "not-found" } : { status: "error" })
      })
    return () => controller.abort()
  }, [props.slug, attempt])

  if (state.status === "loading") return <DetailLoading />
  if (state.status === "not-found") return <NotFound />
  if (state.status === "error")
    return (
      <section className="l-wrap pt-10 pb-20 lg:pt-16 lg:pb-28">
        <ErrorState
          title="Template did not load"
          onRetry={() => {
            setState({ status: "loading" })
            setAttempt((value) => value + 1)
          }}
        />
      </section>
    )

  return (
    <section className="l-wrap pt-10 pb-20 lg:pt-14 lg:pb-28">
      <TemplateDetailContent template={state.value} />
    </section>
  )
}

export function TemplateCatalog() {
  const [route, setRoute] = useState<Route | null>(null)

  useEffect(() => {
    const match = /^\/templates(?:\/([^/]+))?\/?$/u.exec(window.location.pathname)
    const slug = match?.at(1)
    // oxlint-disable-next-line react/set-state-in-effect -- the route comes from window.location, which the server render cannot read
    setRoute(slug && SLUG.test(slug) ? { kind: "detail", slug } : { kind: "list" })
  }, [])

  if (route === null) {
    return (
      <section className="l-wrap pt-16 pb-20 lg:pt-28 lg:pb-28" aria-busy="true">
        <p className="sr-only">Loading templates</p>
        <div className="h-10 w-48 animate-pulse rounded-sm bg-l-surface" />
        <div className="mt-5 h-6 w-full max-w-[520px] animate-pulse rounded-sm bg-l-surface" />
      </section>
    )
  }

  return route.kind === "detail" ? <TemplateDetailView slug={route.slug} /> : <CatalogList />
}

import { useEffect, useId, useMemo, useState } from "react"
import { ArrowRightIcon, ChevronRightIcon } from "../ui/icons.js"

interface Listing {
  categories: string[]
  examplePrompts: string[]
  body: string
}

interface TemplateSummary {
  slug: string
  name: string
  description: string
  publisher: string
  listing: Listing
}

interface FactoryAgent {
  agent: string
  to: string[]
}

interface TemplateDetail extends TemplateSummary {
  fragment: {
    agents: string[]
    apps: string[]
    usesApps: string[]
    schedules: string[]
    channels: string[]
    webhooks: string[]
    factoryAgents: FactoryAgent[]
  }
}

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

const parseListing = (value: unknown): Listing => {
  if (!isRecord(value)) return { categories: [], examplePrompts: [], body: "" }
  return {
    categories: [
      ...new Set(
        (isRecord(value.categories)
          ? Object.values(value.categories).flatMap(asTexts)
          : asTexts(value.categories)
        ).filter(Boolean),
      ),
    ],
    examplePrompts: asTexts(value.examplePrompts),
    body: asText(value.body),
  }
}

const parseSummary = (value: unknown): TemplateSummary | undefined => {
  if (!isRecord(value)) return
  const slug = asString(value.slug)
  const name = asString(value.name)
  const description = asString(value.description)
  const publisher = asString(value.publisher)
  if (!slug || !name || !description || !publisher) return
  return { slug, name, description, publisher, listing: parseListing(value.listing) }
}

const parseDetail = (value: unknown): TemplateDetail | undefined => {
  const summary = parseSummary(value)
  if (!summary || !isRecord(value)) return
  const fragment: Record<string, unknown> = isRecord(value.fragment) ? value.fragment : {}
  const factory: Record<string, unknown> = isRecord(fragment.factory) ? fragment.factory : {}
  const factoryAgents = Array.isArray(factory.agents)
    ? factory.agents.flatMap((entry) => {
        if (!isRecord(entry)) return []
        const agent = asString(entry.agent)
        if (!agent) return []
        const to = Array.isArray(entry.to)
          ? entry.to.flatMap((edge) => {
              if (!isRecord(edge)) return []
              const target = asString(edge.agent)
              return target ? [target] : []
            })
          : []
        return [{ agent, to }]
      })
    : []
  return {
    ...summary,
    fragment: {
      agents: asKeys(fragment.agents),
      apps: asKeys(fragment.apps),
      usesApps: isRecord(fragment.uses) ? asTexts(fragment.uses.apps) : [],
      schedules: asKeys(fragment.schedules),
      channels: asKeys(fragment.channels),
      webhooks: asKeys(fragment.webhooks),
      factoryAgents,
    },
  }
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
    <div className="mt-8 grid gap-4 md:grid-cols-2 lg:grid-cols-3" aria-busy="true">
      <p className="sr-only">Loading templates</p>
      {Array.from({ length: 6 }, (_, index) => (
        <div key={index} className="h-[260px] animate-pulse rounded-xl border border-l-line bg-l-surface" />
      ))}
    </div>
  )
}

function ErrorState(props: { title?: string; onRetry: () => void }) {
  return (
    <div className="mt-8 rounded-xl border border-l-line bg-l-surface p-8 text-center">
      <p className="l-title-sm text-l-fg">{props.title ?? "Templates did not load"}</p>
      <p className="mt-2 l-body text-l-muted">Check your connection and try again.</p>
      <button type="button" onClick={props.onRetry} className="mt-5 l-btn l-btn-soft">
        Try again
      </button>
    </div>
  )
}

function EmptyState(props: { onClear: () => void }) {
  return (
    <div className="mt-8 rounded-xl border border-l-line bg-l-surface p-8 text-center">
      <p className="l-title-sm text-l-fg">No templates match</p>
      <p className="mt-2 l-body text-l-muted">Try another search or category.</p>
      <button type="button" onClick={props.onClear} className="mt-5 l-btn l-btn-soft">
        Clear filters
      </button>
    </div>
  )
}

function EmptyCatalog() {
  return (
    <div className="mt-8 rounded-xl border border-l-line bg-l-surface p-8 text-center">
      <p className="l-title-sm text-l-fg">No templates yet</p>
      <p className="mt-2 l-body text-l-muted">Check back soon for new templates.</p>
    </div>
  )
}

function TemplateCard(props: { template: TemplateSummary }) {
  const href = `/templates/${encodeURIComponent(props.template.slug)}/`
  return (
    <li className="flex flex-col rounded-xl border border-l-line bg-l-surface p-5 transition-colors-quick hover:border-l-muted/40">
      {props.template.listing.categories.length > 0 ? (
        <div className="flex flex-wrap gap-2">
          {props.template.listing.categories.map((category) => (
            <span key={category} className="rounded-full bg-l-soft px-2.5 py-1 l-small text-l-muted">
              {category}
            </span>
          ))}
        </div>
      ) : null}
      <h2 className="mt-4 l-title-sm text-l-fg">
        <a href={href} className="transition-colors-quick hover:text-l-muted">
          {props.template.name}
        </a>
      </h2>
      <p className="mt-2 flex-1 l-body text-l-muted">{props.template.description}</p>
      <p className="mt-4 l-small text-l-dim">By {props.template.publisher}</p>
      <div className="mt-5 flex flex-wrap items-center gap-3">
        <a href={href} className="l-link">
          View template
          <ArrowRightIcon />
        </a>
        <a href={`/add-template/${encodeURIComponent(props.template.slug)}`} className="l-btn l-btn-solid">
          Add to Ren
          <ChevronRightIcon />
        </a>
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
  const categoryId = useId()

  useEffect(() => {
    const controller = new AbortController()
    setState({ status: "loading" })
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

  const templates = state.status === "ready" ? state.value : []
  const categories = useMemo(
    () => [...new Set(templates.flatMap((template) => template.listing.categories))].sort((a, b) => a.localeCompare(b)),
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
        template.publisher,
        template.listing.body,
        ...template.listing.categories,
        ...template.listing.examplePrompts,
      ].some((value) => value.toLowerCase().includes(needle))
    })
  }, [templates, query, category])

  return (
    <section className="l-wrap pt-16 pb-20 lg:pt-28 lg:pb-28">
      <div className="max-w-[720px] l-rise">
        <p className="l-small text-l-muted">Template catalog</p>
        <h1 className="mt-3 l-display-sm text-l-fg lg:l-display">Templates</h1>
        <p className="mt-5 l-lead text-l-muted">
          Start from a working setup. Browse agent factories, schedules, channels and apps, then add one to your space.
        </p>
      </div>

      <div className="mt-10 flex flex-col gap-3 border-y border-l-line py-4 lg:mt-14 lg:flex-row lg:items-center lg:justify-between">
        <label htmlFor={searchId} className="flex-1 lg:max-w-[420px]">
          <span className="sr-only">Search templates</span>
          <input
            id={searchId}
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search templates"
            className="h-10 w-full rounded-full border border-l-line bg-l-surface px-4 l-small text-l-fg placeholder:text-l-muted focus:border-l-muted focus:outline-none"
          />
        </label>
        <div className="flex flex-wrap items-center gap-3">
          <label htmlFor={categoryId}>
            <span className="sr-only">Category</span>
            <select
              id={categoryId}
              value={category}
              onChange={(event) => setCategory(event.target.value)}
              className="h-10 rounded-full border border-l-line bg-l-surface px-4 l-small text-l-fg focus:border-l-muted focus:outline-none"
            >
              <option value="">All categories</option>
              {categories.map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </select>
          </label>
          {state.status === "ready" ? (
            <p className="l-small text-l-muted" aria-live="polite">
              {filtered.length} {filtered.length === 1 ? "template" : "templates"}
            </p>
          ) : null}
        </div>
      </div>

      {state.status === "loading" ? <LoadingCards /> : null}
      {state.status === "error" ? <ErrorState onRetry={() => setAttempt((value) => value + 1)} /> : null}
      {state.status === "ready" && templates.length === 0 ? <EmptyCatalog /> : null}
      {state.status === "ready" && templates.length > 0 && filtered.length === 0 ? (
        <EmptyState
          onClear={() => {
            setQuery("")
            setCategory("")
          }}
        />
      ) : null}
      {state.status === "ready" && filtered.length > 0 ? (
        <ul className="mt-8 grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {filtered.map((template) => (
            <TemplateCard key={template.slug} template={template} />
          ))}
        </ul>
      ) : null}
    </section>
  )
}

function Included(props: { title: string; items: string[] }) {
  if (props.items.length === 0) return null
  return (
    <section className="rounded-xl border border-l-line bg-l-surface p-5">
      <h2 className="l-label text-l-fg">{props.title}</h2>
      <ul className="mt-3 flex flex-wrap gap-2">
        {props.items.map((item) => (
          <li key={item} className="rounded-full bg-l-soft px-2.5 py-1 l-small text-l-muted">
            {item}
          </li>
        ))}
      </ul>
    </section>
  )
}

function DetailLoading() {
  return (
    <section className="l-wrap pt-10 pb-20 lg:pt-16 lg:pb-28" aria-busy="true">
      <p className="sr-only">Loading template</p>
      <div className="h-5 w-32 animate-pulse rounded bg-l-surface" />
      <div className="mt-8 h-12 w-2/3 animate-pulse rounded bg-l-surface" />
      <div className="mt-5 h-6 w-full max-w-[520px] animate-pulse rounded bg-l-surface" />
      <div className="mt-10 h-64 w-full animate-pulse rounded-xl bg-l-surface" />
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
    setState({ status: "loading" })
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
        <ErrorState title="Template did not load" onRetry={() => setAttempt((value) => value + 1)} />
      </section>
    )

  const template = state.value
  const apps = [...new Set([...template.fragment.apps, ...template.fragment.usesApps])]

  return (
    <section className="l-wrap pt-10 pb-20 lg:pt-16 lg:pb-28">
      <a
        href="/templates/"
        className="inline-flex items-center gap-1 l-small text-l-muted transition-colors-quick hover:text-l-fg"
      >
        All templates
      </a>

      <div className="mt-8 grid gap-10 lg:grid-cols-[minmax(0,1fr)_320px] lg:gap-16">
        <div>
          {template.listing.categories.length > 0 ? (
            <div className="flex flex-wrap gap-2">
              {template.listing.categories.map((category) => (
                <span key={category} className="rounded-full bg-l-soft px-2.5 py-1 l-small text-l-muted">
                  {category}
                </span>
              ))}
            </div>
          ) : null}
          <h1 className="mt-5 l-display-sm text-l-fg lg:l-display">{template.name}</h1>
          <p className="mt-5 max-w-[720px] l-lead text-l-muted">{template.description}</p>
          <p className="mt-4 l-small text-l-dim">By {template.publisher}</p>

          <div className="mt-8 flex flex-wrap gap-3">
            <a href={`/add-template/${encodeURIComponent(template.slug)}`} className="l-btn l-btn-solid">
              Add to Ren
              <ChevronRightIcon />
            </a>
            <a href="/templates/" className="l-btn l-btn-soft">
              Browse templates
            </a>
          </div>

          {template.listing.body ? (
            <section className="mt-12 border-t border-l-line pt-8">
              <h2 className="l-title-sm text-l-fg">About this template</h2>
              <p className="mt-4 whitespace-pre-wrap l-body text-l-muted">{template.listing.body}</p>
            </section>
          ) : null}

          {template.listing.examplePrompts.length > 0 ? (
            <section className="mt-12 border-t border-l-line pt-8">
              <h2 className="l-title-sm text-l-fg">Example prompts</h2>
              <ul className="mt-4 flex flex-col gap-3">
                {template.listing.examplePrompts.map((prompt, index) => (
                  <li
                    key={`${index}-${prompt}`}
                    className="whitespace-pre-wrap rounded-lg border border-l-line bg-l-surface p-4 l-body text-l-muted"
                  >
                    {prompt}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </div>

        <aside className="flex flex-col gap-4">
          <Included title="Agents" items={template.fragment.agents} />
          <Included title="Apps" items={apps} />
          <Included title="Schedules" items={template.fragment.schedules} />
          <Included title="Channels" items={template.fragment.channels} />
          <Included title="Webhooks" items={template.fragment.webhooks} />
          {template.fragment.factoryAgents.length > 0 ? (
            <section className="rounded-xl border border-l-line bg-l-surface p-5">
              <h2 className="l-label text-l-fg">Factory</h2>
              <ul className="mt-3 flex flex-col gap-2">
                {template.fragment.factoryAgents.map((agent) => (
                  <li key={agent.agent} className="l-small text-l-muted">
                    <span className="text-l-fg">{agent.agent}</span>
                    {agent.to.length > 0 ? ` to ${agent.to.join(", ")}` : null}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </aside>
      </div>
    </section>
  )
}

export function TemplateCatalog() {
  const [route, setRoute] = useState<Route | null>(null)

  useEffect(() => {
    const match = /^\/templates(?:\/([^/]+))?\/?$/u.exec(window.location.pathname)
    const slug = match?.[1]
    setRoute(slug && SLUG.test(slug) ? { kind: "detail", slug } : { kind: "list" })
  }, [])

  if (route === null) {
    return (
      <section className="l-wrap pt-16 pb-20 lg:pt-28 lg:pb-28" aria-busy="true">
        <p className="sr-only">Loading templates</p>
        <div className="h-10 w-48 animate-pulse rounded bg-l-surface" />
        <div className="mt-5 h-6 w-full max-w-[520px] animate-pulse rounded bg-l-surface" />
      </section>
    )
  }

  return route.kind === "detail" ? <TemplateDetailView slug={route.slug} /> : <CatalogList />
}

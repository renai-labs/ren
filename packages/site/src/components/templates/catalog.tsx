import { ApiError, Ren, type TemplateSummary } from "@ren/client"
import { IconSearch } from "@tabler/icons-react"
import { useEffect, useEffectEvent, useId, useMemo, useState, type ReactNode } from "react"
import { ChevronRightIcon } from "../ui/icons.js"
import { TemplateDetailContent } from "./template-detail.js"

type LoadState<T> =
  | { status: "loading" }
  | { status: "ready"; value: T }
  | { status: "not-found" }
  | { status: "error" }

const ren = Ren.make({ baseUrl: import.meta.env.PUBLIC_REN_API_URL || "https://api.useren.ai" })

const categoriesOf = (template: TemplateSummary) => Object.values(template.listing.categories ?? {}).flat()

function useLoad<T>(load: (signal: AbortSignal) => Promise<T>, key: string) {
  const [state, setState] = useState<LoadState<T>>({ status: "loading" })
  const [attempt, setAttempt] = useState(0)
  const start = useEffectEvent(load)

  useEffect(() => {
    const controller = new AbortController()
    start(controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) setState({ status: "ready", value })
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return
        setState([400, 404].includes(ApiError.status(error)) ? { status: "not-found" } : { status: "error" })
      })
    return () => controller.abort()
  }, [key, attempt])

  return {
    state,
    retry: () => {
      setState({ status: "loading" })
      setAttempt((value) => value + 1)
    },
  }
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
  const load = useLoad((signal) => ren["template-catalog"].list({ signal }), "list")
  const state = load.state
  const [query, setQuery] = useState("")
  const [category, setCategory] = useState("")
  const searchId = useId()

  const templates = useMemo(() => (state.status === "ready" ? state.value : []), [state])
  const categories = useMemo(
    () => [...new Set(templates.flatMap(categoriesOf))].toSorted((a, b) => a.localeCompare(b)),
    [templates],
  )
  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase()
    return templates.filter((template) => {
      if (category && !categoriesOf(template).includes(category)) return false
      if (!needle) return true
      return [
        template.name,
        template.description,
        template.listing.body ?? "",
        ...Object.keys(template.listing.worksWith ?? {}),
        ...Object.values(template.listing.worksWith ?? {}),
        ...categoriesOf(template),
        ...(template.listing.examplePrompts ?? []),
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
      {state.status === "error" ? <ErrorState onRetry={load.retry} /> : null}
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
  const load = useLoad((signal) => ren["template-catalog"].get({ slug: props.slug }, { signal }), props.slug)
  const state = load.state

  if (state.status === "loading") return <DetailLoading />
  if (state.status === "not-found") return <NotFound />
  if (state.status === "error")
    return (
      <section className="l-wrap pt-10 pb-20 lg:pt-16 lg:pb-28">
        <ErrorState title="Template did not load" onRetry={load.retry} />
      </section>
    )

  return (
    <section className="l-wrap pt-10 pb-20 lg:pt-14 lg:pb-28">
      <TemplateDetailContent template={state.value} />
    </section>
  )
}

export function TemplateCatalog() {
  const slug = /^\/templates\/(.+?)\/?$/u.exec(window.location.pathname)?.at(1)
  return slug ? <TemplateDetailView slug={slug} /> : <CatalogList />
}

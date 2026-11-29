import { useEffect, useMemo, useRef, useState } from "react"
import { sections } from "../kit/sections.js"
import type { StoryMeta } from "../protocol.js"
import { Arrow } from "./icons.js"
import { openStory, setView, stateCount, useReviews, useView, type Manifest } from "./store.js"

export function orderedSections(stories: ReadonlyArray<StoryMeta>) {
  const known: ReadonlyArray<string> = sections
  const extra = [...new Set(stories.map((story) => story.section))].filter((name) => !known.includes(name)).toSorted()
  return [...known, ...extra]
    .map((name) => ({
      name,
      stories: stories
        .filter((story) => story.section === name)
        .toSorted((left, right) => left.title.localeCompare(right.title)),
    }))
    .filter((section) => section.stories.length > 0)
}

export function Sidebar(props: { manifest: Manifest }) {
  const view = useView()
  const reviews = useReviews()
  const [query, setQuery] = useState("")
  const list = useRef<HTMLElement>(null)
  const stories = props.manifest.stories
  const groups = useMemo(() => {
    const wanted = query.trim().toLowerCase()
    const shown = wanted
      ? stories.filter((story) =>
          [story.title, story.section, story.id, ...story.source].some((value) => value.toLowerCase().includes(wanted)),
        )
      : stories
    return orderedSections(shown)
  }, [stories, query])
  useEffect(() => {
    list.current?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: "nearest" })
  }, [view.story])
  const states = stories.reduce((sum, story) => sum + stateCount(story), 0)
  return (
    <aside className="wb-sidebar">
      <header className="wb-sidebar-head">
        <strong>Ren workbench</strong>
        <span>
          {stories.length} components · {states} states
          {props.manifest.scanning ? " · scanning…" : ""}
        </span>
      </header>
      <input
        className="wb-search"
        type="search"
        placeholder="Filter components"
        aria-label="Filter components"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      <nav ref={list} className="wb-list" aria-label="Components">
        {groups.map((group) => (
          <div key={group.name} className="wb-list-group" role="group" aria-labelledby={`wb-section-${group.name}`}>
            <span className="wb-heading" id={`wb-section-${group.name}`}>
              <Arrow />
              {group.name}
              <em>{group.stories.length}</em>
            </span>
            {group.stories.map((story) => {
              const verdict = reviews[story.id]?.verdict
              return (
                <button
                  key={story.id}
                  type="button"
                  className="wb-item"
                  aria-current={view.page === "" && story.id === view.story}
                  onClick={() => openStory(story.id)}
                >
                  <span>{story.title}</span>
                  {verdict ? (
                    <i
                      className="wb-dot"
                      data-tone={verdict === "ok" ? "good" : "bad"}
                      title={verdict === "ok" ? "Looks good" : "Needs work"}
                    />
                  ) : null}
                </button>
              )
            })}
          </div>
        ))}
        {groups.length === 0 ? (
          <p className="wb-empty">{props.manifest.scanning ? "Scanning stories…" : "No component matches."}</p>
        ) : null}
      </nav>
      <footer className="wb-sidebar-foot">
        <button
          type="button"
          aria-current={view.page === "coverage"}
          onClick={() => setView({ page: "coverage" }, { push: true })}
        >
          Coverage
        </button>
        <button
          type="button"
          aria-current={view.page === "review"}
          onClick={() => setView({ page: "review" }, { push: true })}
        >
          Review
        </button>
        <button
          type="button"
          aria-current={view.page === "sweep"}
          title="Load every state once and list crashes, console errors and missing fixtures"
          onClick={() => setView({ page: "sweep", story: "" }, { push: true })}
        >
          Sweep
        </button>
      </footer>
      {props.manifest.failed.length > 0 ? (
        <div className="wb-failed">
          <strong>{props.manifest.failed.length} story files failed to load</strong>
          {props.manifest.failed.map((failure) => (
            <p key={failure.file}>
              <code>{failure.file}</code>: {failure.message}
            </p>
          ))}
        </div>
      ) : null}
    </aside>
  )
}

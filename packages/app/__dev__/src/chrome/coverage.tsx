import { useEffect, useMemo, useState } from "react"
import { coverageIgnore } from "../kit/coverage-ignore.js"
import type { StoryMeta } from "../protocol.js"
import { openStory, stateCount, useEdits } from "./store.js"

interface Report {
  readonly sources: ReadonlyArray<{ readonly path: string; readonly exports: ReadonlyArray<string> }>
  readonly stories: ReadonlyArray<{ readonly file: string; readonly text: string }>
}

const groupOf = (path: string) => {
  const parts = path.split("/")
  if (path.startsWith("packages/app/src/features/")) return parts.slice(0, 5).join("/")
  if (path.startsWith("packages/app/src/routes/")) return "packages/app/src/routes"
  return parts.slice(0, 4).join("/")
}

export function Coverage(props: { stories: ReadonlyArray<StoryMeta> }) {
  const [report, setReport] = useState<Report>()
  const [only, setOnly] = useState(false)
  const edits = useEdits()
  useEffect(() => {
    let cancelled = false
    void fetch("/__dev__/coverage.json")
      .then((response) => response.json() as Promise<Report>)
      .then((next) => {
        if (!cancelled) setReport(next)
      })
    return () => {
      cancelled = true
    }
  }, [edits])
  const files = report?.sources ?? []
  const stories = Object.fromEntries((report?.stories ?? []).map((story) => [story.file, story.text] as const))
  const bySource = useMemo(() => {
    const map = new Map<string, StoryMeta[]>()
    for (const story of props.stories) for (const file of story.source) map.set(file, [...(map.get(file) ?? []), story])
    return map
  }, [props.stories])
  const rows = files.map((file) => {
    const covering = bySource.get(file.path) ?? []
    const ignored = coverageIgnore[file.path]
    const names = file.exports
    const viaPage = covering.some((story) => story.kind === "page")
    const loose = names.filter(
      (name) =>
        !covering.some((story) => {
          const source = stories[story.file] ?? ""
          return new RegExp(`<${name}(?=[\\s./>])`, "u").test(source)
        }),
    )
    return {
      ...file,
      covering,
      ignored,
      names,
      loose,
      viaPage,
      status: ignored ? "ignored" : covering.length === 0 ? "missing" : loose.length > 0 ? "partial" : "covered",
    }
  })
  const unknown = report ? [...bySource.keys()].filter((path) => !files.some((file) => file.path === path)) : []
  const counted = rows.filter((row) => row.status !== "ignored")
  const covered = counted.filter((row) => row.status === "covered" || row.status === "partial").length
  const missing = counted.filter((row) => row.status === "missing")
  const partial = counted.filter((row) => row.status === "partial")
  const groups = [...new Set(rows.map((row) => groupOf(row.path)))]
  const thin = props.stories.filter((story) => stateCount(story) < 3)
  return (
    <main className="wb-page">
      <pre id="wb-coverage" data-done={report ? "" : undefined} hidden>
        {JSON.stringify(
          rows.map((row) => ({
            path: row.path,
            status: row.status,
            stories: row.covering.map((story) => story.id),
            loose: row.loose,
            viaPage: row.viaPage,
          })),
        )}
      </pre>
      <header>
        <h1>Coverage</h1>
        <p>
          Every <code>.tsx</code> file in <code>packages/ui/src</code> and <code>packages/app/src</code> needs a story
          that lists it under <code>source</code>, or an entry in <code>kit/coverage-ignore.ts</code> with the reason. A
          file is <b>partly covered</b> if it has exports that no associated story renders directly. A route preview
          alone does not verify those components or their selectable states. These counts track files, not proof of
          state parity.
        </p>
        <div className="wb-stats">
          <div data-tone={missing.length === 0 ? "good" : "bad"}>
            <strong>
              {covered} / {counted.length}
            </strong>
            <span>files with a story</span>
          </div>
          <div data-tone={missing.length === 0 ? "good" : "bad"}>
            <strong>{missing.length}</strong>
            <span>files with none</span>
          </div>
          <div data-tone={partial.length === 0 ? "good" : "warn"}>
            <strong>{partial.length}</strong>
            <span>partly covered</span>
          </div>
          <div>
            <strong>{props.stories.length}</strong>
            <span>stories</span>
          </div>
          <div>
            <strong>{props.stories.reduce((sum, story) => sum + stateCount(story), 0)}</strong>
            <span>control options</span>
          </div>
          <div data-tone={thin.length === 0 ? "good" : "warn"}>
            <strong>{thin.length}</strong>
            <span>stories with under 3 states</span>
          </div>
        </div>
        <label className="wb-check">
          <input type="checkbox" checked={only} onChange={(event) => setOnly(event.target.checked)} /> Show only files
          that need work
        </label>
        {unknown.length > 0 ? (
          <p data-tone="bad">
            Stories name files that do not exist:{" "}
            {unknown.map((path) => (
              <code key={path}>{path} </code>
            ))}
          </p>
        ) : null}
      </header>
      {groups.map((group) => {
        const inGroup = rows.filter(
          (row) => groupOf(row.path) === group && (!only || row.status === "missing" || row.status === "partial"),
        )
        if (inGroup.length === 0) return null
        const all = rows.filter((row) => groupOf(row.path) === group && row.status !== "ignored")
        const done = all.filter((row) => row.status !== "missing").length
        return (
          <section key={group}>
            <h2>
              {group.replace("packages/", "")}
              <span>
                {done}/{all.length}
              </span>
            </h2>
            <table>
              <tbody>
                {inGroup.map((row) => (
                  <tr key={row.path} data-status={row.status}>
                    <td>
                      <i
                        className="wb-dot"
                        data-tone={
                          row.status === "covered"
                            ? "good"
                            : row.status === "partial"
                              ? "warn"
                              : row.status === "ignored"
                                ? "none"
                                : "bad"
                        }
                      />
                      <code>{row.path.slice(group.length + 1)}</code>
                    </td>
                    <td>
                      {row.ignored ? <span className="wb-muted">Ignored: {row.ignored}</span> : null}
                      {row.covering.map((story) => (
                        <button key={story.id} type="button" className="wb-link" onClick={() => openStory(story.id)}>
                          {story.section} › {story.title} ({stateCount(story)})
                        </button>
                      ))}
                      {row.status === "missing" ? <span data-tone="bad">No story</span> : null}
                    </td>
                    <td>
                      {row.loose.length > 0 ? (
                        <span data-tone="warn">Direct preview not detected: {row.loose.join(", ")}</span>
                      ) : null}
                      {row.viaPage && row.names.length > 0 ? (
                        <span className="wb-muted">route preview available</span>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        )
      })}
    </main>
  )
}

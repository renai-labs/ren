import type { StoryMeta } from "../protocol.js"
import { orderedSections } from "./sidebar.js"
import { openStory, replaceReviews, reviewMarkdown, useReviews, type Review } from "./store.js"

export function ReviewPage(props: { stories: ReadonlyArray<StoryMeta> }) {
  const reviews = useReviews()
  const total = props.stories.length
  const entries = props.stories.map((story) => reviews[story.id])
  const good = entries.filter((entry) => entry?.verdict === "ok").length
  const bad = entries.filter((entry) => entry?.verdict === "issue").length
  return (
    <main className="wb-page">
      <header>
        <h1>Review</h1>
        <p>
          Mark each component <b>Looks good</b> or <b>Needs work</b> in the control panel, with a note. A note keeps a
          link to the exact state you were looking at. Marks stay in this browser: export them to share, or import a
          teammate's file.
        </p>
        <div className="wb-stats">
          <div data-tone={good === total && total > 0 ? "good" : undefined}>
            <strong>
              {good + bad} / {total}
            </strong>
            <span>components reviewed</span>
          </div>
          <div data-tone="good">
            <strong>{good}</strong>
            <span>look good</span>
          </div>
          <div data-tone={bad > 0 ? "bad" : "good"}>
            <strong>{bad}</strong>
            <span>need work</span>
          </div>
        </div>
        <div className="wb-actions">
          <button
            type="button"
            onClick={() => void navigator.clipboard.writeText(reviewMarkdown(props.stories, reviews))}
          >
            Copy report as Markdown
          </button>
          <button
            type="button"
            onClick={() => {
              const link = document.createElement("a")
              link.href = URL.createObjectURL(
                new Blob([JSON.stringify(reviews, null, 2)], { type: "application/json" }),
              )
              link.download = "ren-workbench-review.json"
              link.click()
            }}
          >
            Download marks
          </button>
          <label className="wb-file">
            Import marks
            <input
              type="file"
              accept="application/json"
              onChange={(event) => {
                const file = event.target.files?.[0]
                if (!file) return
                void file
                  .text()
                  .then((text) => replaceReviews({ ...reviews, ...(JSON.parse(text) as Record<string, Review>) }))
              }}
            />
          </label>
          <button
            type="button"
            onClick={() => {
              if (window.confirm("Clear every review mark in this browser?")) replaceReviews({})
            }}
          >
            Clear all
          </button>
        </div>
      </header>
      {orderedSections(props.stories).map((section) => (
        <section key={section.name}>
          <h2>{section.name}</h2>
          <table>
            <tbody>
              {section.stories.map((story) => {
                const review = reviews[story.id]
                return (
                  <tr key={story.id}>
                    <td>
                      <i className="wb-dot" data-tone={review ? (review.verdict === "ok" ? "good" : "bad") : "none"} />
                      <button type="button" className="wb-link" onClick={() => openStory(story.id)}>
                        {story.title}
                      </button>
                    </td>
                    <td>{review ? (review.verdict === "ok" ? "Looks good" : "Needs work") : "Not reviewed"}</td>
                    <td>
                      {review?.note ? (
                        <p data-tone={review.verdict === "issue" ? "bad" : undefined}>{review.note}</p>
                      ) : null}
                      {review?.link ? (
                        <a className="wb-link" href={review.link}>
                          Open the state it was marked in
                        </a>
                      ) : null}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </section>
      ))}
    </main>
  )
}

import { useState } from "react"
import { Button } from "@ren/ui/button"
import { FindBar } from "@ren/ui/find-bar"
import { shape, text } from "../../kit/samples.js"
import { control, story, type Ctx } from "../../kit/story.js"

const transcript = [
  "Retry webhook deliveries that fail with a 5xx, three times with backoff.",
  "Done. Deliveries that fail with a 5xx now retry three times, 2s, 8s and 30s apart. After the third failure the delivery is marked failed.",
  "Can you keep the last response body so an admin can see why the receiver rejected it?",
  "Yes: the last response body is stored on the delivery and shown in the channel settings, next to each retry.",
  "Does the retry apply to Slack too?",
  "It applies to every webhook channel: Slack, GitHub and custom receivers share the same delivery queue.",
]

const occurrences = (body: string, query: string) => {
  const needle = query.trim().toLowerCase()
  if (!needle) return 0
  return body.toLowerCase().split(needle).length - 1
}

function Harness(props: { ctx: Ctx }) {
  const ctx = props.ctx
  const rows = Array.from({ length: Math.max(1, ctx.number("count")) }, (_unused, index) => ({
    key: `msg_${index + 1}`,
    body: index === 0 && ctx.text("message") ? ctx.text("message") : transcript[index % transcript.length]!,
  }))
  const [open, setOpen] = useState(true)
  const [value, setValue] = useState(ctx.text("query"))
  const [active, setActive] = useState(ctx.is("state", "second") ? 1 : 0)
  const [focus, setFocus] = useState(0)
  const matches = rows.flatMap((row) =>
    Array.from({ length: occurrences(row.body, value) }, (_unused, occurrence) => ({ row: row.key, occurrence })),
  )
  const current = matches.length === 0 ? 0 : ((active % matches.length) + matches.length) % matches.length
  return (
    <div data-slot="message-scroller" className="relative flex flex-col overflow-hidden rounded-xl border" style={{ height: 420 }}>
      <div data-slot="message-scroller-viewport" className="flex-1 overflow-y-auto p-6 pt-16">
        <div className="flex flex-col gap-4">
          {rows.map((row) => (
            <div key={row.key} data-row-key={row.key}>
              <p data-searchable="" className="text-base leading-[1.7]">
                {row.body}
              </p>
            </div>
          ))}
        </div>
      </div>
      <div className="absolute top-2 right-4 z-10">
        {open ? (
          <FindBar
            value={value}
            onValueChange={(next) => {
              setValue(next)
              setActive(0)
            }}
            count={matches.length}
            active={current}
            match={matches[current]}
            focus={focus}
            more={ctx.is("history", "more", "loading")}
            loadingHistory={ctx.is("history", "loading")}
            {...(ctx.is("label", "file") ? { label: "Find in file" } : {})}
            onStep={(delta) => setActive(current + delta)}
            onSearchEarlier={() => undefined}
            onClose={() => setOpen(false)}
          />
        ) : (
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setOpen(true)
              setFocus(focus + 1)
            }}
          >
            Find (Ctrl+F)
          </Button>
        )}
      </div>
    </div>
  )
}

export default story({
  title: "Find bar",
  section: "Chat kit",
  description:
    "The search box that Ctrl+F opens over a chat (and over a file in the file viewer): it highlights every match in the visible messages, counts them, steps between them with Enter and the arrows, and offers to search earlier messages when the chat has more history. The matches come from the chat's loaded messages (use-find).",
  source: ["packages/ui/src/components/find-bar.tsx"],
  dropped:
    "Data and Account: the bar takes its counts from the caller. Loading earlier messages is the History option (the bar has no spinner of its own). The file viewer's use is in the File view story.",
  width: 720,
  controls: {
    state: control.state(
      [
        { value: "first", label: "Matches, first active" },
        { value: "second", label: "Matches, second active" },
      ],
      "first",
      { help: "The Search text drives the rest: empty, a word that matches, a word that does not." },
    ),
    history: control.select(
      "Earlier messages",
      [
        { value: "none", label: "All loaded" },
        { value: "more", label: "More history (Search earlier messages)" },
        { value: "loading", label: "Loading earlier messages (button disabled)" },
      ],
      "none",
    ),
    label: control.select(
      "Where",
      [
        { value: "chat", label: "A chat (Find in chat)" },
        { value: "file", label: "A file (Find in file)" },
      ],
      "chat",
    ),
    count: control.quantity("Messages", 6, [1, 6, 60]),
    query: control.text("Search", "retry"),
    message: control.text("First message", "", { multiline: true, help: "Empty: the sample chat." }),
  },
  presets: [
    { label: "Just opened (empty)", values: { query: "" } },
    { label: "No results", values: { query: "kubernetes" } },
    { label: "More history", values: { query: "kubernetes", history: "more" } },
    { label: "Many matches", values: { query: "e", count: 60 } },
    {
      label: "Long query",
      values: { query: text.sentences },
      note: "The field is 320px wide: a long query scrolls inside it; the count and buttons stay.",
    },
    { label: "Matches in a long line", values: { query: "verband", message: `${text.unbreakable} ${text.unbreakable}` } },
    { label: "Right-to-left", values: { query: "الويب", message: shape.rtl } },
  ],
  render: (ctx) => <Harness key={JSON.stringify(ctx.values)} ctx={ctx} />,
})

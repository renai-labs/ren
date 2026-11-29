import { useState } from "react"
import { SessionSheet, SessionSheetBody } from "../../../../src/components/session-sheet.js"
import { LazySessionThread } from "../../../../src/features/session/lazy-session-thread.js"
import { pending, recorded, type MockRequest } from "../../kit/mock/fetch.js"
import { shape, text } from "../../kit/samples.js"
import { control, story } from "../../kit/story.js"

const chats = {
  slugify: "ses_01M8BEHYK7K898QET03YXT23GB",
  export: "ses_01M8BE2E8RK21XNW926FSM8YJK",
  status: "ses_01M8BE0DYF0GAY4E3H8XTMYTVX",
} as const

const openers = {
  task: { title: "Task session", description: "Chat with the agent working on this task." },
  run: { title: "Automation run", description: "The chat this run started. Reply to continue it." },
} as const

function Sheet(props: { title: string; description: string; chat: string; body: boolean }) {
  const [open, setOpen] = useState(true)
  return (
    <SessionSheet open={open} onClose={() => setOpen(false)} title={props.title} description={props.description}>
      {props.body ? <LazySessionThread key={props.chat} sessionId={props.chat} /> : null}
    </SessionSheet>
  )
}

export default story({
  title: "Session sheet",
  section: "Dialogs and sheets",
  description:
    "The right-hand sheet that shows a chat beside the page it was opened from: the task page's Task session and an automation's run. The thread inside is the chat page's own (LazySessionThread), loaded from GET /sessions/:id/messages; SessionSheetBody is the frame the inbox reuses for its chat pane.",
  source: ["packages/app/src/components/session-sheet.tsx"],
  dropped:
    "Data and Account belong to the thread inside (its own stories: Task chat thread, Chat transcript). A live brain is not available here, so the chat is always the saved history of a stopped chat. The task page's review dock is in the Task page story.",
  overlay: true,
  width: 1280,
  height: 800,
  controls: {
    opener: control.select(
      "Opened from",
      [
        { value: "task", label: "A task page (Task session)" },
        { value: "run", label: "An automation run" },
      ],
      "task",
    ),
    chat: control.select(
      "Chat",
      [
        { value: "slugify", label: "Slugify with tests" },
        { value: "export", label: "Customer reply" },
        { value: "status", label: "401 vs 403" },
      ],
      "slugify",
      { group: "Content" },
    ),
    data: control.data([
      { value: "loaded", label: "Saved history (brain stopped)" },
      { value: "opening", label: "Opening the chat" },
      { value: "none", label: "No chat inside (empty body)" },
    ]),
    title: control.text("Title", "", { help: "Empty: the opener's title." }),
    description: control.text("Description", "", { help: "Empty: the opener's description." }),
    part: control.select(
      "Part",
      [
        { value: "sheet", label: "SessionSheet (header and body)" },
        { value: "body", label: "SessionSheetBody alone (the inbox's chat pane)" },
      ],
      "sheet",
    ),
  },
  presets: [
    { label: "Long title and description", values: { title: text.sentences, description: text.paragraph } },
    { label: "Unbreakable title", values: { title: text.unbreakable, description: text.url } },
    { label: "Right-to-left", values: { title: shape.rtl, description: shape.mixed } },
    { label: "Phone width", values: {}, width: 390 },
  ],
  api: (ctx) => ({
    "POST /sessions/:id/chat": ctx.is("data", "opening") ? pending : { status: "stopped" },
    "GET /sessions/:id/messages": ctx.is("data", "opening")
      ? pending
      : (request: MockRequest) => recorded(`GET /sessions/${request.params.id}/messages?limit=200`),
  }),
  render: (ctx) => {
    const opener = openers[ctx.get<keyof typeof openers>("opener")]
    const chat = chats[ctx.get<keyof typeof chats>("chat")]
    return ctx.is("part", "sheet") ? (
      <Sheet
        title={ctx.text("title") || opener.title}
        description={ctx.text("description") || opener.description}
        chat={chat}
        body={!ctx.is("data", "none")}
      />
    ) : (
      <div className="flex h-full flex-col bg-background">
        <SessionSheetBody>
          {ctx.is("data", "none") ? null : <LazySessionThread key={chat} sessionId={chat} />}
        </SessionSheetBody>
      </div>
    )
  },
})

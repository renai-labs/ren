import { LazySessionThread } from "../../../../src/features/session/lazy-session-thread.js"
import { pending, recorded, type MockRequest } from "../../kit/mock/fetch.js"
import { control, story } from "../../kit/story.js"
import { chats, type ChatName } from "./chat.js"

export default story({
  title: "Task chat thread",
  section: "Chat",
  description:
    "The chat a task page opens beside the task (and the inbox opens in its pane): the whole chat thread, transcript and composer, loaded only when a chat is open so the task page does not carry the chat's code. It reads the chat through the same live state as the chat page; here the brain is stopped, so the thread shows the history Ren saved (GET /sessions/:id/messages).",
  source: ["packages/app/src/features/session/lazy-session-thread.tsx"],
  dropped:
    "The thread itself (composer, requests, queue) is the chat page's; its states are in the Chat transcript and composer stories. A live brain is not available in the workbench, so the thread is always the saved history of a stopped chat. The task page's dock (passed through to the composer) belongs to the task page story.",
  width: 720,
  height: 780,
  controls: {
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
    data: control.data(
      [
        { value: "loaded", label: "Saved history (brain stopped)" },
        { value: "opening", label: "Opening" },
      ],
      "loaded",
    ),
  },
  api: (ctx) => ({
    "POST /sessions/:id/chat": ctx.is("data", "opening") ? pending : { status: "stopped" },
    "GET /sessions/:id/messages": ctx.is("data", "opening")
      ? pending
      : (request: MockRequest) => recorded(`GET /sessions/${request.params.id}/messages?limit=200`),
  }),
  render: (ctx) => (
    <div className="flex min-h-0 flex-1 flex-col bg-background">
      <LazySessionThread sessionId={chats[ctx.get<ChatName>("chat")].id} />
    </div>
  ),
})

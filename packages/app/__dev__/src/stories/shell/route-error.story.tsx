import { ClientError } from "@ren/client"
import { RouteError, RouteNotFound } from "../../../../src/components/route-error.js"
import { control, story, type Ctx } from "../../kit/story.js"
import { ids } from "./mock.js"

const places = {
  task: "/tasks/tsk_01M8BCE9P8B2MGYB8YW39R1WY6",
  chat: `/sessions/${ids.chat}`,
  space: `/spaces/${ids.engineering}`,
  automation: "/automations",
  settings: "/settings/general",
  other: "/drive",
} as const

const named = (name: string, message: string) => Object.assign(new Error(message), { name })

const errorOf = (ctx: Ctx) => {
  const kind = ctx.get("error")
  if (kind === "offline") return new ClientError("Transport", { detail: "Failed to fetch" })
  if (kind === "404") return named("NotFoundError", "Not found")
  if (kind === "403") return named("ForbiddenError", "You can’t open this")
  if (kind === "429") return new Error("UnexpectedStatus: 429")
  if (kind === "503") return named("UnavailableError", "The server is restarting")
  return new Error("Cannot read properties of undefined (reading 'items')")
}

export default story({
  title: "Route error",
  section: "System pages",
  description:
    "The screen a page shows when its loader or render throws (RouteError, the root route's errorComponent) and for an unknown path (RouteNotFound): offline, not found, no access, too many requests and the generic failure with Copy error details. The wording follows where you are (a task, a chat, a space, an automation, settings).",
  source: ["packages/app/src/components/route-error.tsx"],
  dropped:
    "Account and Quantity: the screen depends only on the error and the path. 'Error details copied' needs the clipboard, which does not answer inside the workbench.",
  overlay: true,
  width: 1100,
  height: 720,
  at: (ctx) => places[ctx.get<keyof typeof places>("where")],
  controls: {
    error: control.select(
      "Error",
      [
        { value: "500", label: "A crash (500): Copy error details" },
        { value: "503", label: "Server unavailable (503)" },
        { value: "offline", label: "Offline" },
        { value: "404", label: "Not found (404)" },
        { value: "403", label: "No access (403)" },
        { value: "429", label: "Too many requests (429)" },
        { value: "unknown-path", label: "Unknown path (RouteNotFound)" },
      ],
      "500",
    ),
    where: control.select(
      "Where",
      [
        { value: "task", label: "A task" },
        { value: "chat", label: "A chat" },
        { value: "space", label: "A space" },
        { value: "automation", label: "Automations" },
        { value: "settings", label: "Settings" },
        { value: "other", label: "Anywhere else (Drive)" },
      ],
      "task",
    ),
  },
  presets: [
    { label: "Chat not found", values: { error: "404", where: "chat" } },
    { label: "No access to a space", values: { error: "403", where: "space" } },
    { label: "Phone, crash", values: { error: "500" }, width: 390 },
  ],
  render: (ctx) =>
    ctx.is("error", "unknown-path") ? (
      <div className="flex h-full flex-col">
        <RouteNotFound />
      </div>
    ) : (
      <div className="flex h-full flex-col">
        <RouteError error={errorOf(ctx)} reset={() => undefined} />
      </div>
    ),
})

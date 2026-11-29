import { Projection, TimelineDetail, TranscriptBlocks } from "@ren/chat"
import { Session } from "@ren/schema/session"
import { SessionMessage } from "@ren/schema/session/message"
import { DateTime, Schema } from "effect"
import { useRecorded } from "../../kit/data.js"

export const me = { id: "usr_01M8A7MYNSJVW4BMJ39W6H0WHC", name: "QA main-1126", image: undefined }

export const teammates = [
  { id: "usr_01M8BC64GW3R9WMDT9BRAX7X2Z", name: "Priya Raman", image: undefined },
  { id: "usr_01M8BC6D9B9ADDCGV5BT4SNFPN", name: "Marcus Chen", image: undefined },
] as const

export const people: ReadonlyMap<string, { readonly name: string; readonly image: string | undefined }> = new Map(
  teammates.map((person) => [person.id, { name: person.name, image: person.image }]),
)

export const spaces = {
  factory: "spc_01M8BC4VV9MZM69ZWNH3W3VKWC",
  support: "spc_01M8BC4VT9R2JRNHE02XKFH9MM",
  growth: "spc_01M8BC4VS2E1BTKTDVAC5EYN72",
  general: "spc_01M8A7MYPNFBJFSVFP6BQCXJH8",
  engineering: "spc_01M8BC4QA84ZWS2AFJ95WW89GK",
} as const

export const chats = {
  slugify: { id: "ses_01M8BEHYK7K898QET03YXT23GB", space: spaces.factory },
  export: { id: "ses_01M8BE2E8RK21XNW926FSM8YJK", space: spaces.support },
  machine: { id: "ses_01M8BE9PJBKYX50CKSAWEM0194", space: spaces.factory },
  growth: { id: "ses_01M8BDT0EXWVJTY5GPP4M04XSM", space: spaces.growth },
  launch: { id: "ses_01M8BDWEJVTDC0STV16T5H78D7", space: spaces.growth },
  status: { id: "ses_01M8BE0DYF0GAY4E3H8XTMYTVX", space: spaces.support },
  hmac: { id: "ses_01M8BEGHFMXPNV9WVR2ATM0WBQ", space: spaces.factory },
  terminal: { id: "ses_01M8ABC6VYCBRPAQBEFG9ZZ0D7", space: spaces.general },
} as const

export type ChatName = keyof typeof chats

export const viewOf = (id: string) => ({ root: Session.ID.make(id), sessionID: Session.ID.make(id) })

const decodePage = Schema.decodeUnknownSync(SessionMessage.Page)
const decoded = new WeakMap<object, ReadonlyArray<SessionMessage.Info>>()

export function useChatMessages(name: ChatName): ReadonlyArray<SessionMessage.Info> {
  const body = useRecorded<object>(`GET /sessions/${chats[name].id}/messages?limit=200`)
  const known = decoded.get(body)
  if (known) return known
  const messages = decodePage(body).items.toReversed()
  decoded.set(body, messages)
  return messages
}

export const at = (millis: number) => DateTime.makeUnsafe(millis)

export const recordedAt = Date.parse("2026-11-28T09:30:00.000Z")

export const model = { id: "anthropic/claude-sonnet-5-5", providerID: "ren", variant: "default" }

export const modelNames: ReadonlyMap<string, string> = new Map([
  ["anthropic/claude-sonnet-5-5", "Claude Sonnet 5.5"],
  ["openai/gpt-6", "GPT-6"],
])

export function user(
  id: string,
  text: string,
  time: number,
  extra: Partial<Omit<SessionMessage.User, "id" | "type" | "time" | "text">> = {},
): SessionMessage.User {
  return {
    id: SessionMessage.ID.make(id),
    type: "user",
    text,
    time: { created: at(time) },
    sender: { userId: me.id },
    ...extra,
  }
}

export function assistant(
  id: string,
  content: ReadonlyArray<SessionMessage.Content>,
  time: number,
  extra: Partial<Omit<SessionMessage.Assistant, "id" | "type" | "content">> & { readonly streaming?: boolean } = {},
): SessionMessage.Assistant {
  const streaming = extra.streaming === true
  const rest = { ...extra }
  delete rest.streaming
  return {
    id: SessionMessage.ID.make(id),
    type: "assistant",
    agent: "ren",
    model,
    content,
    time: streaming ? { created: at(time) } : { created: at(time), completed: at(time + 9000) },
    ...(streaming ? {} : { finish: "stop" as const }),
    ...rest,
  }
}

export const text = (value: string): SessionMessage.Text => ({ type: "text", text: value })

export const reasoning = (value: string, done = true): SessionMessage.Reasoning => ({
  type: "reasoning",
  text: value,
  time: done ? { created: at(recordedAt - 60000), completed: at(recordedAt - 58000) } : { created: at(recordedAt) },
})

type Json = SessionMessage.ToolRunning["input"]

export function tool(
  id: string,
  name: string,
  state:
    | { readonly status: "running"; readonly input: Json; readonly metadata?: Json }
    | { readonly status: "completed"; readonly input: Json; readonly output: string; readonly metadata?: Json }
    | { readonly status: "error"; readonly input: Json; readonly error: string; readonly metadata?: Json },
  time = recordedAt - 30000,
): SessionMessage.Tool {
  const times = { created: at(time), ran: at(time + 200) }
  if (state.status === "running")
    return {
      type: "tool",
      id,
      name,
      state: { status: "running", input: state.input, metadata: state.metadata ?? {} },
      time: times,
    }
  if (state.status === "error")
    return {
      type: "tool",
      id,
      name,
      state: {
        status: "error",
        input: state.input,
        error: { type: "tool.failed", message: state.error },
        ...(state.metadata ? { metadata: state.metadata } : {}),
      },
      time: { ...times, completed: at(time + 1200) },
    }
  return {
    type: "tool",
    id,
    name,
    state: {
      status: "completed",
      input: state.input,
      content: [{ type: "text", text: state.output }],
      ...(state.metadata ? { metadata: state.metadata } : {}),
    },
    time: { ...times, completed: at(time + 1200) },
  }
}

export const idle = (id: string, time: number, outcome: SessionMessage.Outcome = "succeeded"): SessionMessage.Idle => ({
  id: SessionMessage.ID.make(id),
  type: "idle",
  time: { created: at(time) },
  outcome,
})

export const detailOf = (preset: string): TimelineDetail.Detail =>
  TimelineDetail.presets.find((candidate) => candidate.id === preset)?.value ?? TimelineDetail.compact

export const project = (
  messages: ReadonlyArray<SessionMessage.Info>,
  options: { readonly busy: boolean; readonly detail: TimelineDetail.Detail },
) => Projection.project({ messages, busy: options.busy, detail: options.detail })

export function repeatTurns(messages: ReadonlyArray<SessionMessage.Info>, turns: number) {
  if (turns <= 1) return messages
  return Array.from({ length: turns }, (_unused, index) =>
    messages.map((message) =>
      index === turns - 1 ? message : { ...message, id: SessionMessage.ID.make(`${message.id}${index}`) },
    ),
  ).flat()
}

export const screenshot =
  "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"

export const screenshotUrl = `data:image/jpeg;base64,${screenshot}`

export interface DriveContent {
  readonly mime: string
  readonly body: string
}

const dataUrl = (content: DriveContent) =>
  content.body.startsWith("data:")
    ? content.body
    : `data:${content.mime};base64,${btoa(String.fromCharCode(...new TextEncoder().encode(content.body)))}`

export const driveLink =
  (contents: Readonly<Record<string, DriveContent>>) => (request: { readonly query: URLSearchParams }) => {
    const found = contents[request.query.get("path") ?? ""]
    if (!found)
      return new Response(JSON.stringify({ _tag: "NotFoundError", message: "The file is not in the drive." }), {
        status: 404,
        headers: { "content-type": "application/json" },
      })
    return { url: dataUrl(found), expiresAt: "2027-01-01T00:00:00.000Z" }
  }

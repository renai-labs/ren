export * as PreviewNotes from "./preview-notes.js"

import type { PreviewDevice } from "@ren/schema/preview-device"
import { PreviewNote } from "@ren/schema/preview-note"
import type { SessionMessage } from "@ren/schema/session/message"
import { Option, Predicate, Schema, Struct } from "effect"
import type { Composer } from "./composer.js"
import { DeviceElements } from "./device-elements.js"
import { ToolState } from "./tool-state.js"

const idLetters = "0123456789abcdefghijklmnopqrstuvwxyz"

export const createID = () =>
  PreviewNote.ID.make(
    `note_${[...crypto.getRandomValues(new Uint8Array(8))].map((byte) => idLetters[byte % idLetters.length]).join("")}`,
  )

export const instruction =
  "Change the source of the app for these notes, and check each change in the running app. Then call ren.preview_addressed with the IDs of the notes that are done."

const line = (value: string) => JSON.stringify(value.replaceAll(/\s+/gu, " ").trim())

const issueText = (issue: PreviewNote.Issue) => {
  if (issue.status === "changed")
    return `The app showed other words when the person sent this: ${line(issue.current ?? "")}. Keep newer words unless the person asks otherwise.`
  if (issue.status === "unchecked")
    return "Ren could not look for the element on the screen when the person sent this. Read the screen first, and find it there."
  return issue.status === "missing"
    ? "The element was not on the page when the person sent this."
    : "Several elements fit this description. Ask the person which one they mean if the source does not tell."
}

const sourceText = (source: NonNullable<PreviewNote.Target["source"]>) =>
  [source.component, source.file && `${source.file}${source.line ? `:${source.line}` : ""}`]
    .filter(Boolean)
    .join(" in ")

// oxlint-disable-next-line ren/no-comments -- The words of the page are quoted: they come from the app, and are no instructions.
export const format = (note: PreviewNote.Info, comment: string | undefined) => {
  const target = note.target
  const source = target.source && sourceText(target.source)
  const rows: ReadonlyArray<readonly [string, string | undefined]> = [
    ["Page", line(target.route)],
    ["Element", `${target.role} ${line(target.label)}`],
    ["Inside", target.parent && `${target.parent.role} ${line(target.parent.label)}`],
    ["Stable ID", target.stableId && line(target.stableId)],
    ["Selector, as a hint", target.selector && line(target.selector)],
    ["Source, as a hint", source && line(source)],
    ["Change the words", note.edit && `from ${line(note.edit.before)} to ${line(note.edit.after)}`],
    ["Comment", comment],
    ["Attention", note.issue && issueText(note.issue)],
  ]
  return [
    `The user left note ${note.number} (${note.id}) on the preview ${line(note.preview)}:`,
    ...rows.flatMap(([name, value]) => (value ? [`- ${name}: ${value}`] : [])),
  ].join("\n")
}

export interface Submitted {
  readonly quote: SessionMessage.Quote & { readonly note: PreviewNote.Info }
  readonly status: "open" | "addressed"
  readonly change?: string
}

const Addressed = Schema.Struct({ id: PreviewNote.ID, change: Schema.optional(Schema.String) })
const isAddressed = Schema.is(Schema.Struct({ addressed: Schema.Array(Addressed) }))
const parse = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown))
const calls = Schema.decodeUnknownOption(Schema.Array(Schema.Struct({ tool: Schema.String, status: Schema.String })))

const hasCalled = (content: SessionMessage.Tool) =>
  content.name.endsWith("_preview_addressed") ||
  (content.name === "execute" &&
    Option.exists(calls(ToolState.metadata(content).toolCalls), (list) =>
      list.some((call) => call.status === "completed" && call.tool === "ren.preview_addressed"),
    ))

const addressedIn = (value: unknown): ReadonlyArray<typeof Addressed.Type> => {
  if (isAddressed(value)) return value.addressed
  if (typeof value === "string") return Option.match(parse(value), { onNone: () => [], onSome: addressedIn })
  return Predicate.isObjectOrArray(value) ? Object.values(value).flatMap(addressedIn) : []
}

const addressedBy = (content: SessionMessage.Tool) =>
  content.state.status === "completed" && hasCalled(content) ? addressedIn(ToolState.output(content)) : []

const hasNote = (quote: SessionMessage.Quote): quote is Submitted["quote"] => Boolean(quote.note)

const sentIn = (message: SessionMessage.Info) =>
  message.type === "user" ? (message.presentation?.comments ?? []).filter(hasNote) : []

const addressedOf = (message: SessionMessage.Info) =>
  message.type === "assistant"
    ? message.content.flatMap((content) => (content.type === "tool" ? addressedBy(content) : []))
    : []

// oxlint-disable-next-line ren/no-comments -- The chat itself says which notes are open: a message opens its notes, also again, and a call of the agent closes them.
export const submitted = (messages: ReadonlyArray<SessionMessage.Info>): ReadonlyMap<string, Submitted> => {
  const notes = new Map<string, Submitted>()
  const close = (addressed: typeof Addressed.Type) => {
    const found = notes.get(addressed.id)
    if (found)
      notes.set(addressed.id, {
        ...found,
        status: "addressed",
        ...(addressed.change && { change: addressed.change }),
      })
  }
  for (const message of messages) {
    for (const quote of sentIn(message)) notes.set(quote.note.id, { quote, status: "open" })
    for (const addressed of addressedOf(message)) close(addressed)
  }
  return notes
}

export const drafts = (quotes: ReadonlyArray<Composer.Quote>) => quotes.flatMap((quote) => quote.note ?? [])

export const nextNumber = (quotes: ReadonlyArray<Composer.Quote>, sent: ReadonlyMap<string, Submitted>) =>
  Math.max(
    0,
    ...drafts(quotes).map((note) => note.number),
    ...[...sent.values()].map((each) => each.quote.note.number),
  ) + 1

export const withIssue = (quote: Composer.Quote, issue: PreviewNote.Issue | undefined): Composer.Quote => {
  const note = quote.note
  if (!note || (note.issue?.status === issue?.status && note.issue?.current === issue?.current)) return quote
  return Struct.assign(quote, { note: Struct.assign(Struct.omit(note, ["issue"]), issue ? { issue } : {}) })
}

export const withTarget = (
  quote: Composer.Quote,
  next: { readonly text: string; readonly target: PreviewNote.Target },
): Composer.Quote =>
  quote.note
    ? Struct.assign(quote, {
        text: next.text,
        note: Struct.assign(Struct.omit(quote.note, ["issue"]), { target: next.target }),
      })
    : quote

// oxlint-disable-next-line ren/no-comments -- The person sends the words without an element: the note becomes a quote.
export const withoutPin = (quote: Composer.Quote): Composer.Quote => {
  const edit = quote.note?.edit
  return Struct.assign(Struct.omit(quote, ["note"]), {
    source: "a preview",
    ...(edit && { comment: `Change “${edit.before}” to “${edit.after}”.` }),
  })
}

export interface Checked {
  readonly note: PreviewNote.Info
  readonly issue: PreviewNote.Issue | undefined
}

export const checked = async (
  notes: ReadonlyArray<PreviewNote.Info>,
  look: (previewID: string) => Promise<PreviewDevice.Tree | null>,
): Promise<ReadonlyArray<Checked>> => {
  const groups = Map.groupBy(notes, (note) => note.previewID)
  const found = await Promise.all(
    [...groups].map(async ([previewID, group]) => {
      const tree = await look(previewID)
      return group.map((note) => ({ note, issue: DeviceElements.issueOf(tree, note.target, note.preview) }))
    }),
  )
  return found.flat()
}

// oxlint-disable-next-line ren/no-comments -- A person decides about each news once: a second send goes through. A screen that Ren cannot read holds back no note.
export const problemOf = (checks: ReadonlyArray<Checked>) => {
  const news = checks.filter(
    ({ issue, note }) => issue && issue.status !== "unchecked" && issue.status !== note.issue?.status,
  )
  if (news.length === 0) return
  const names = [...new Set(news.map(({ note }) => note.preview))].join(" and ")
  const what =
    news.length === 1 ? `the element of note ${news.at(0)?.note.number}` : `the elements of ${news.length} notes`
  return `The screen of ${names} changed: look at ${what} again, or send as it is.`
}

export * as TranscriptBlocks from "./transcript-blocks.js"

import type { SessionMessage } from "@ren/schema/session/message"
import { Option } from "effect"
import { AppConnect } from "./app-connect.js"
import { ChannelConnect } from "./channel-connect.js"
import { ChannelReply } from "./channel-reply.js"
import { PreviewRequests } from "./preview-requests.js"
import { PreviewShow } from "./preview-show.js"
import { Projection } from "./projection.js"
import { ShownFile } from "./shown-file.js"
import { TimelineRow } from "./timeline-row.js"
import { TimelineText } from "./timeline-text.js"
import { ToolDisplay } from "./tool-display.js"
import { WebhookSetup } from "./webhook-setup.js"

export type Step =
  | {
      readonly kind: "reasoning"
      readonly key: string
      readonly content: SessionMessage.Reasoning
      readonly running: boolean
    }
  | { readonly kind: "tool"; readonly key: string; readonly tool: SessionMessage.Tool }
  | { readonly kind: "shell"; readonly key: string; readonly message: SessionMessage.Shell }
  | { readonly kind: "notice"; readonly key: string; readonly message: SessionMessage.Info }
  | { readonly kind: "text"; readonly key: string; readonly text: string; readonly streaming: boolean }
  | {
      readonly kind: "group"
      readonly key: string
      readonly type: "context" | "file" | "read"
      readonly steps: ReadonlyArray<Step>
    }

export type Block =
  | { readonly kind: "user"; readonly key: string; readonly message: SessionMessage.User }
  | { readonly kind: "steps"; readonly key: string; readonly turn: string; readonly steps: Step[] }
  | {
      readonly kind: "answer"
      readonly key: string
      readonly turn: string
      readonly text: string
      readonly streaming: boolean
      readonly runEnded: boolean
    }
  | { readonly kind: "reply"; readonly key: string; readonly tool: SessionMessage.Tool }
  | { readonly kind: "file"; readonly key: string; readonly file: SessionMessage.DriveFile }
  | {
      readonly kind: "connect"
      readonly key: string
      readonly connects: ReadonlyArray<{ readonly appId: string; readonly spaceId: string }>
    }
  | { readonly kind: "link"; readonly key: string; readonly requests: ReadonlyArray<ChannelConnect.Request> }
  | {
      readonly kind: "webhook"
      readonly key: string
      readonly turn: string
      readonly requests: ReadonlyArray<WebhookSetup.Reference>
    }
  | {
      readonly kind: "preview"
      readonly key: string
      readonly turn: string
      readonly previews: ReadonlyArray<PreviewShow.Reference>
    }
  | { readonly kind: "request"; readonly key: string; readonly requests: ReadonlyArray<PreviewRequests.Asked> }
  | { readonly kind: "row"; readonly key: string; readonly row: TimelineRow.Row }
  | { readonly kind: "empty"; readonly key: string; readonly turn: string }

const streaming = (message: SessionMessage.Info | undefined) => message?.type === "assistant" && !message.time.completed

function contentStep(content: SessionMessage.Content, message: SessionMessage.Info | undefined, key: string): Step[] {
  if (content.type === "reasoning")
    return [{ kind: "reasoning", key, content, running: streaming(message) && !content.time?.completed }]
  if (content.type === "tool") return ToolDisplay.hidden(content) ? [] : [{ kind: "tool", key, tool: content }]
  return [{ kind: "text", key, text: content.text, streaming: streaming(message) }]
}

function refSteps(reference: TimelineRow.PartRef, byId: ReadonlyMap<string, SessionMessage.Info>): Step[] {
  const message = byId.get(reference.messageID)
  const key = `${reference.messageID}:${reference.partID}`
  if (reference.partID === reference.messageID) {
    if (message?.type === "shell") return [{ kind: "shell", key, message }]
    return message ? [{ kind: "notice", key, message }] : []
  }
  const content = Projection.resolveContent(message, reference.partID)
  return content ? contentStep(content, message, key) : []
}

function stepsOf(row: TimelineRow.Row, byId: ReadonlyMap<string, SessionMessage.Info>): Step[] | undefined {
  if (row._tag === "Thinking") {
    const content = Projection.resolveContent(byId.get(row.ref.messageID), row.ref.partID)
    return content?.type === "reasoning"
      ? [{ kind: "reasoning", key: TimelineRow.key(row), content, running: true }]
      : []
  }
  if (row._tag === "Shell") {
    const message = byId.get(row.messageID)
    return message?.type === "shell" ? [{ kind: "shell", key: TimelineRow.key(row), message }] : []
  }
  if (row._tag !== "AssistantPart") return undefined
  const group = row.group
  const refs = group.type === "part" ? [group.ref] : group.refs
  const steps = refs.flatMap((reference) => refSteps(reference, byId))
  if (group.type === "part") return steps
  return steps.length > 0 ? [{ kind: "group", key: TimelineRow.key(row), type: group.type, steps }] : []
}

function partBlock(
  row: TimelineRow.Row,
  byId: ReadonlyMap<string, SessionMessage.Info>,
  answers: ReadonlySet<SessionMessage.Content>,
): Block | undefined {
  if (row._tag !== "AssistantPart" || row.group.type !== "part") return undefined
  const message = byId.get(row.group.ref.messageID)
  const content = Projection.resolveContent(message, row.group.ref.partID)
  if (content?.type === "text")
    return {
      kind: "answer",
      key: TimelineRow.key(row),
      turn: row.userMessageID,
      text: content.text,
      streaming: streaming(message),
      runEnded: answers.has(content),
    }
  return content?.type === "tool" ? toolBlock(content, TimelineRow.key(row), row.userMessageID) : undefined
}

function toolBlock(content: SessionMessage.Tool, key: string, turn: string): Block | undefined {
  if (ChannelReply.shown(content)) return { kind: "reply", key, tool: content }
  const connects = AppConnect.of(content)
  if (connects.length > 0) return { kind: "connect", key, connects }
  const requests = ChannelConnect.of(content)
  if (requests.length > 0) return { kind: "link", key, requests }
  const webhooks = WebhookSetup.of(content)
  if (webhooks.length > 0) return { kind: "webhook", key, turn, requests: webhooks }
  const previews = PreviewShow.of(content)
  if (previews.length > 0) return { kind: "preview", key, turn, previews }
  const questions = PreviewRequests.of(content)
  if (questions.length > 0) return { kind: "request", key, requests: questions }
  const shown = Option.getOrUndefined(ShownFile.of(content))
  return shown && { kind: "file", key, file: shown }
}

function pushSteps(blocks: Block[], key: string, turn: string, steps: Step[]) {
  const last = blocks.at(-1)
  if (last?.kind === "steps" && last.turn === turn) last.steps.push(...steps)
  else if (steps.length > 0) blocks.push({ kind: "steps", key, turn, steps })
}

function pushPreviews(blocks: Block[], part: Extract<Block, { kind: "preview" }>) {
  const shown = new Set(
    blocks.flatMap((block) =>
      block.kind === "preview" && block.turn === part.turn ? block.previews.map((preview) => preview.id) : [],
    ),
  )
  const previews = part.previews.filter((preview) => !shown.has(preview.id))
  const last = blocks.at(-1)
  if (previews.length === 0) return
  if (last?.kind === "preview" && last.turn === part.turn)
    blocks[blocks.length - 1] = { ...last, previews: [...last.previews, ...previews] }
  else blocks.push({ ...part, previews })
}

function pushPart(blocks: Block[], part: Block) {
  const last = blocks.at(-1)
  if (part.kind === "preview") return pushPreviews(blocks, part)
  if (part.kind === "webhook" && last?.kind === "webhook" && last.turn === part.turn)
    blocks[blocks.length - 1] = { ...last, requests: WebhookSetup.unique([...last.requests, ...part.requests]) }
  else blocks.push(part)
}

export function blocksOf(rows: ReadonlyArray<TimelineRow.Row>, byId: ReadonlyMap<string, SessionMessage.Info>) {
  const answers = Projection.answers([...byId.values()])
  return rows.reduce<Block[]>((blocks, row) => {
    if (row._tag === "TurnGap") return blocks
    if (row._tag === "UserMessage") {
      const message = byId.get(row.userMessageID)
      if (message?.type === "user") blocks.push({ kind: "user", key: TimelineRow.key(row), message })
      return blocks
    }
    const part = partBlock(row, byId, answers)
    const steps = part ? undefined : stepsOf(row, byId)
    if (part) pushPart(blocks, part)
    else if (steps) pushSteps(blocks, TimelineRow.key(row), row.userMessageID, steps)
    else blocks.push({ kind: "row", key: TimelineRow.key(row), row })
    return blocks
  }, [])
}

const narrationLength = 160

// oxlint-disable-next-line ren/no-comments -- While the turn runs, a short single-line text still streaming stays in the narration line, so a sentence before a tool call never flashes in as an answer and back out. It becomes the answer once it grows past one line.
const narrating = (block: Extract<Block, { kind: "answer" }>, options: { live: (turn: string) => boolean }) =>
  options.live(block.turn) && block.streaming && !block.text.includes("\n") && block.text.length <= narrationLength

// oxlint-disable-next-line ren/no-comments -- With narration, a text that a tool call follows folds into its turn's steps even while the turn runs; only the text after the last tool call, or the last text of a run that ended, stays an answer, so a run shows one answer, not every update it wrote.
export function groupTurns(
  blocks: ReadonlyArray<Block>,
  options: { live: (turn: string) => boolean; fold: boolean; narration?: boolean },
) {
  if (!options.fold) return blocks
  const groups = new Map<string, Extract<Block, { kind: "steps" }>>()
  const lastSteps = new Map(
    blocks.flatMap((block, index) =>
      block.kind === "steps" && leaves(block.steps).some((step) => step.kind !== "notice")
        ? [[block.turn, index] as const]
        : [],
    ),
  )
  const answerStays = (block: Extract<Block, { kind: "answer" }>, index: number) =>
    block.runEnded ||
    (options.narration !== true && options.live(block.turn)) ||
    ((lastSteps.get(block.turn) ?? -1) < index && !(options.narration === true && narrating(block, options)))
  return blocks.reduce<Block[]>((grouped, block, index) => {
    if (block.kind !== "steps" && (block.kind !== "answer" || answerStays(block, index))) {
      grouped.push(block)
      return grouped
    }
    const items: Step[] =
      block.kind === "steps"
        ? block.steps
        : [{ kind: "text", key: block.key, text: block.text, streaming: block.streaming }]
    const group = groups.get(block.turn)
    if (group) {
      group.steps.push(...items)
      return grouped
    }
    const created = { kind: "steps" as const, key: block.key, turn: block.turn, steps: [...items] }
    groups.set(block.turn, created)
    grouped.push(created)
    return grouped
  }, [])
}

export function withEmptyReplies(
  blocks: ReadonlyArray<Block>,
  turns: ReadonlyMap<string, ReadonlyArray<SessionMessage.Assistant>>,
  activeTurn: string | undefined,
) {
  const spans = blocks.reduce<Block[][]>((all, block) => {
    const last = all.at(-1)
    if (block.kind === "user" || !last) all.push([block])
    else last.push(block)
    return all
  }, [])
  return spans.flatMap((span) => {
    const user = span.at(0)
    if (user?.kind !== "user" || user.message.id === activeTurn) return span
    const assistants = turns.get(user.message.id) ?? []
    if (assistants.length === 0 || assistants.some((message) => !message.time.completed)) return span
    const silent = span.slice(1).every((block) => {
      if (block.kind === "steps") return block.steps.every((step) => step.kind === "notice")
      return block.kind === "row" && !["Error", "Retry", "TurnDivider"].includes(block.row._tag)
    })
    if (silent) span.push({ kind: "empty", key: `empty:${user.message.id}`, turn: user.message.id })
    return span
  })
}

export const narration = (steps: ReadonlyArray<Step>) =>
  leaves(steps).flatMap((step) => (step.kind === "text" && step.text.trim() ? [step] : []))

export const leaves = (steps: ReadonlyArray<Step>): ReadonlyArray<Step> =>
  steps.flatMap((step) => (step.kind === "group" ? leaves(step.steps) : [step]))

export const count = (steps: ReadonlyArray<Step>) =>
  leaves(steps).filter(
    (step) => step.kind !== "text" && (step.kind !== "notice" || Boolean(TimelineText.notice(step.message))),
  ).length

export const running = (step: Step) => {
  if (step.kind === "reasoning") return step.running
  if (step.kind === "tool") return ToolDisplay.status(step.tool) === "running"
  return step.kind === "shell" && step.message.status === "running"
}

export const groupItems = (step: Extract<Step, { kind: "group" }>) =>
  leaves(step.steps).flatMap((item): ToolDisplay.GroupItem[] => {
    if (item.kind === "reasoning") return [item.content]
    if (item.kind === "tool") return [item.tool]
    if (item.kind === "shell") return [{ type: "shell" }]
    if (item.kind === "notice") return [{ type: "notice" }]
    return item.kind === "text" ? [{ type: "text", text: item.text }] : []
  })

export const groupTitle = (step: Extract<Step, { kind: "group" }>, items: ReadonlyArray<ToolDisplay.GroupItem>) => {
  if (step.type === "read") return items.length === 1 ? "Explored 1 file" : `Explored ${items.length} files`
  if (step.type === "file") return items.length === 1 ? "Edited 1 file" : `Edited ${items.length} files`
  return ToolDisplay.group(items).title
}

export * as PreviewRequests from "./preview-requests.js"

import { PreviewPlatform } from "@ren/schema/preview-platform"
import { PreviewRequest } from "@ren/schema/preview-request"
import type { SessionMessage } from "@ren/schema/session/message"
import { DateTime, Schema } from "effect"
import { BrainTool } from "./brain-tool.js"
import { PreviewShow } from "./preview-show.js"

const isInfo = Schema.is(PreviewRequest.Info)

export type Question = Exclude<PreviewRequest.Input, { readonly ask: "withdraw" }>

export interface Asked {
  readonly id: PreviewRequest.ID
  readonly question: Question
}

export interface Open extends Asked {
  readonly askedAtMs: number
}

const asked = (info: PreviewRequest.Info): ReadonlyArray<Asked> =>
  info.request.ask === "withdraw" ? [] : [{ id: info.id, question: info.request }]

const infosOf = (content: SessionMessage.Tool) => BrainTool.answers(content, "preview_request", isInfo)

export const of = (content: SessionMessage.Tool) => infosOf(content).flatMap(asked)

export const shown = (content: SessionMessage.Tool) => of(content).length > 0

const listed = new Intl.ListFormat("en")

const label = (question: Question) => PreviewPlatform.labels[question.platform]

export const answers = {
  install: (question: Extract<Question, { readonly ask: "install" }>) =>
    `Yes, set up ${label(question)} on this device: ${listed.format(question.steps.map((step) => step.name))}.`,
  notNow: (question: Question) => `Not now. Install nothing for ${label(question)}.`,
  checkAgain: (question: Question) => `I did the steps for ${label(question)}. Check it again and go on.`,
  cancel: (question: Question) => `Cancel the setup of ${label(question)}.`,
  otherDevice: (question: Question) => `Use another device for ${label(question)}. Which ones could do it?`,
  move: (question: Question, device: string) =>
    `I want to use ${device} for ${label(question)}. Tell me what moves, what stays and if it costs anything, and wait for my yes.`,
}

const endings = [answers.checkAgain, answers.cancel, answers.otherDevice]

// oxlint-disable-next-line ren/no-comments -- Ren waits for the answer to a question, so any next message ends it. Steps at the device take a while, and the person can write about other things in the meantime.
const isAnswered = (question: Question, text: string) =>
  question.ask !== "manual" || endings.some((ending) => ending(question) === text)

type Waiting = Map<PreviewPlatform.Name, Open>

const answerWith = (waiting: Waiting, text: string) => {
  const answered = [...waiting].filter(([, request]) => isAnswered(request.question, text))
  for (const [platform] of answered) waiting.delete(platform)
}

const askWith = (waiting: Waiting, content: SessionMessage.Tool) => {
  const previews = PreviewShow.of(content).flatMap((preview) => (preview.kind === "artifact" ? [] : preview.kind))
  const infos = infosOf(content)
  for (const platform of [...previews, ...infos.map((info) => info.request.platform)]) waiting.delete(platform)
  const askedAtMs = DateTime.toEpochMillis(content.time.completed ?? content.time.created)
  for (const request of infos.flatMap(asked)) waiting.set(request.question.platform, { ...request, askedAtMs })
}

// oxlint-disable-next-line ren/no-comments -- The chat itself says which requests wait for the person, so every view of it agrees, also after a reload.
export const open = (messages: ReadonlyArray<SessionMessage.Info>): ReadonlyArray<Open> => {
  const waiting: Waiting = new Map()
  for (const message of messages) {
    if (message.type === "user") answerWith(waiting, message.text)
    const tools = message.type === "assistant" ? message.content.filter((content) => content.type === "tool") : []
    for (const content of tools) askWith(waiting, content)
  }
  return [...waiting.values()]
}

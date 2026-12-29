export * as SessionDriver from "./session.js"

import type { OpenCodeClient, OpenCodeEvent, SessionMessageInfo } from "@opencode/client"
import { TestBrain } from "@ren/brain/testing"
import type { Models } from "@ren/schema/models"
import { Session } from "@ren/schema/session"
import type { ModelProvider } from "../provider/model.js"
import { Wait } from "../wait.js"

export interface StartOptions {
  readonly directory?: string
  readonly interactive?: boolean
  readonly model?: Session.Model
  readonly initialMessage?: { readonly messageId: Session.MessageID; readonly text: string }
}

export interface SendOptions {
  readonly messageId?: Session.MessageID
  readonly delivery?: Session.Delivery
}

export const messages = async (opencode: OpenCodeClient, sessionID: string) =>
  (await opencode.message.list({ sessionID, order: "asc", limit: 200 })).data

const userIds = (read: ReadonlyArray<SessionMessageInfo>) =>
  read.flatMap((message) => (message.type === "user" ? [message.id] : []))

export const occurrences = (read: ReadonlyArray<SessionMessageInfo>, id: string) =>
  userIds(read).filter((candidate) => candidate === id).length

export const assistantTexts = (read: ReadonlyArray<SessionMessageInfo>) =>
  read.flatMap((message) =>
    message.type === "assistant" ? message.content.flatMap((part) => (part.type === "text" ? [part.text] : [])) : [],
  )

export const toolNames = (read: ReadonlyArray<SessionMessageInfo>) =>
  read.flatMap((message) =>
    message.type === "assistant" ? message.content.flatMap((part) => (part.type === "tool" ? [part.name] : [])) : [],
  )

export const lastIdle = (read: ReadonlyArray<SessionMessageInfo>) => read.findLast((message) => message.type === "idle")

export const make = async (target: TestBrain.Target, provider?: ModelProvider.Instance) => {
  const worker = await TestBrain.make(target)
  const post = async (text: string, messageId: Session.MessageID, options: SendOptions) => {
    const response = await worker.brain(`/ren/sessions/${worker.id}/messages`, {
      messageId,
      prompt: { text },
      sender: { userId: "user_chaos" },
      ...(options.delivery && { delivery: options.delivery }),
    })
    return { messageId, status: response.status, body: await response.text() }
  }
  const configureModels = (access: Models.Access, brainToken?: string) => worker.models(access, brainToken)
  const send = (text: string, options: SendOptions = {}) =>
    post(text, options.messageId ?? Session.MessageID.create(), options)
  const read = () => messages(worker.opencode, worker.id)
  return {
    ...worker,
    sessionId: Session.ID.make(worker.id),
    start: (options: StartOptions = {}) =>
      worker.brain("/ren/sessions", {
        sessionId: worker.id,
        harness: "opencode",
        interactive: options.interactive ?? false,
        ...(options.directory && { directory: options.directory }),
        ...(options.model && { model: options.model }),
        ...(options.initialMessage && {
          initialMessage: {
            messageId: options.initialMessage.messageId,
            prompt: { text: options.initialMessage.text },
            sender: { userId: "user_chaos" },
          },
        }),
      }),
    send,
    configureModels,
    messages: read,
    settled: async (ms = 30_000) => {
      await Wait.deadline(
        `session ${worker.id} to settle`,
        ms,
        worker.opencode.experimental.session.wait({ sessionID: worker.id }),
      )
      return read()
    },
    closed: (ms = 30_000) => worker.until((state) => Bun.deepEquals(state, worker.idle), ms),
    turn: async (steps: ReadonlyArray<ModelProvider.Step>, text = "work", options: SendOptions = {}) => {
      if (!provider) throw new Error("a scripted turn needs the chaos model provider")
      const script = provider.script(steps)
      const sent = await send(`${text} ${script.marker}`, options)
      if (sent.status !== 200) throw new Error(`send answered ${sent.status}: ${sent.body}`)
      return { script, messageId: sent.messageId }
    },
  }
}

export type Driver = Awaited<ReturnType<typeof make>>

export const subscribe = (opencode: OpenCodeClient) => {
  const controller = new AbortController()
  const events: Array<OpenCodeEvent> = []
  const connected = Promise.withResolvers<void>()
  const consume = async () => {
    for await (const event of opencode.event.subscribe({ signal: controller.signal })) {
      events.push(event)
      if (event.type === "server.connected") connected.resolve()
    }
    return "ended" as const
  }
  return {
    events,
    connected: connected.promise,
    ended: consume().catch(() => (controller.signal.aborted ? ("aborted" as const) : ("failed" as const))),
    close: () => controller.abort(),
  }
}

export const firstForm = (opencode: OpenCodeClient, sessionID: string, ms = 30_000) =>
  Wait.until(`a form in ${sessionID}`, ms, async () => (await opencode.session.form.list({ sessionID })).at(0))

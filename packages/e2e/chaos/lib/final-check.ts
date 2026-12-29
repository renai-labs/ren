export * as FinalCheck from "./final-check.js"

import { expect } from "bun:test"
import { Schema } from "effect"
import type { ProcessStack } from "./process-stack.js"
import { ModelProvider } from "./provider/model.js"
import { Wait } from "./wait.js"

interface Expected {
  readonly chats?: ReadonlyArray<ProcessStack.Chat>
  readonly replacedAfter?: number
  readonly interrupted?: { readonly marker: string; readonly error: RegExp }
}

type Messages = Awaited<ReturnType<ProcessStack.Chat["live"]>>

const neverEnded = "never ended"
const Answer = Schema.Struct({ type: Schema.Literal("text"), text: Schema.NonEmptyString })

// oxlint-disable-next-line ren/no-comments -- How the turn of each message of a person ended, in order.
export const outcomes = (messages: Messages) => {
  const ends: Array<string> = []
  let answered = false
  for (const message of messages) {
    if (message.type === "user") {
      ends.push(neverEnded)
      answered = false
    }
    if (message.type === "assistant" && Array.isArray(message.content) && message.content.some(Schema.is(Answer)))
      answered = true
    if (message.type === "idle" && ends.length > 0) {
      if (ends.at(-1) !== neverEnded) throw new Error("A turn ended twice")
      ends[ends.length - 1] =
        message.outcome === "succeeded" && !answered ? "no answer" : (message.outcome ?? neverEnded)
    }
  }
  return ends
}

const Tool = Schema.Struct({
  type: Schema.Literal("tool"),
  name: Schema.Literal("shell"),
  state: Schema.Struct({
    status: Schema.String,
    input: Schema.Struct({ command: Schema.String }),
    error: Schema.optionalKey(Schema.Unknown),
    content: Schema.optionalKey(Schema.Array(Schema.Unknown)),
  }),
})

export const checkCommand = (messages: Messages, marker: string, runs: number, expected: Expected) => {
  const results = messages.flatMap((message) => {
    if (message.type !== "assistant") return []
    const parts = Schema.decodeUnknownSync(Schema.Array(Schema.Unknown))(message.content)
    return parts.filter(Schema.is(Tool))
  })
  const calls = results.filter((part) => part.state.input.command.includes(marker))
  expect(calls, "one shell call per command").toHaveLength(1)
  const state = calls.at(0)?.state
  const permitted = expected.interrupted?.marker === marker ? expected.interrupted.error : undefined
  if (state?.status === "error" && permitted) {
    expect(JSON.stringify(state.error)).toMatch(permitted)
    expect(runs).toBeLessThanOrEqual(1)
    return
  }
  expect(state?.status, `the interrupted command finished: ${JSON.stringify(state?.error)}`).toBe("completed")
  const content = JSON.stringify(state?.content)
  if (!content.includes(`result-${marker}`) && permitted) expect(content).toMatch(permitted)
  else expect(content).toContain(`result-${marker}`)
  expect(runs).toBe(1)
}

const checkChat = async (stack: ProcessStack.Instance, chat: ProcessStack.Chat, expected: Expected) => {
  if (chat.sent.length) await chat.settled()
  const before = chat.sent.length ? await chat.live() : []
  expect(outcomes(before), `each earlier turn of ${chat.id} was answered`).toEqual(chat.sent.map(() => "succeeded"))
  await Promise.all(
    chat.commands.map(async (marker) => checkCommand(before, marker, await stack.ran(marker), expected)),
  )
  const last = chat.command("echo recovered")
  const turn = await chat.turn([last.step, ModelProvider.text("checked")])
  await chat.settled()
  const toolResults = turn.calls.at(-1)?.toolResults
  const live = await chat.live()
  const users = live.filter((message) => message.type === "user").map((message) => message.id)
  expect(users.toSorted(), `each message of ${chat.id} was delivered one time`).toEqual(chat.sent.toSorted())
  expect(outcomes(live)).toEqual(chat.sent.map(() => "succeeded"))
  expect(toolResults, `the agent received the command output in ${chat.id}`).toContain("recovered\n")
  checkCommand(live, last.marker, await stack.ran(last.marker), {})
  expect(await chat.saved(), `Ren's copy of ${chat.id} equals the brain's`).toEqual(live)
  expect((await chat.access()).status, `the person sees ${chat.id} as ready`).toBe("ready")
}

// oxlint-disable-next-line ren/no-comments -- The end of the last turn closed the brain's connection, so this command needs a new handshake with the brain's own token. Its parent process tells that the executor ran it, and not the brain. The end of this turn closes the connection again, so the check leaves none that would hide a later reconnect.
const checkServed = async (stack: ProcessStack.Instance, chat: ProcessStack.Chat) => {
  const command = chat.command("echo parent-$PPID")
  const turn = await chat.turn([command.step, ModelProvider.text("served")])
  await chat.settled()
  const live = await chat.live()
  checkCommand(live, command.marker, await stack.ran(command.marker), {})
  const parent = Number(/parent-(\d+)/u.exec(turn.calls.at(-1)?.toolResults ?? "")?.at(1))
  expect(await stack.hand.pids(), "the executor ran the command of the current brain").toContain(parent)
  expect(await chat.saved(), `Ren's copy of ${chat.id} equals the brain's`).toEqual(live)
}

const checkRetired = async (stack: ProcessStack.Instance, chat: ProcessStack.Chat, expected: Expected) => {
  const current = (await stack.machine()).generation
  if (expected.replacedAfter) expect(current, "the machine was replaced").toBeGreaterThan(expected.replacedAfter)
  const generations = Array.from({ length: current }, (_, index) => current - index)
  const retired = await stack.writesToRen(chat, generations.slice(1))
  expect(retired).toHaveLength(current - 1)
  expect(retired, "Ren refuses a write of each retired machine").toEqual(retired.map(() => 403))
  // oxlint-disable-next-line ren/no-comments -- The command of checkChat taught the executor the current brain generation. A probe never does.
  const refuses = await Promise.all(generations.slice(1).map(stack.handAnswers))
  expect(refuses, "the hand refuses a call of each retired brain").toEqual(refuses.map(() => 401))
  expect(await chat.saved(), "the tries changed nothing").toEqual(await chat.live())
  await checkServed(stack, chat)
}

export const run = async (stack: ProcessStack.Instance, expected: Expected = {}) => {
  const chats = expected.chats ?? stack.chats
  const [first] = chats
  if (!first) throw new Error("the final check needs a chat")
  await Wait.until("the expected machine to become ready", 60_000, async () => {
    const row = await stack.machine()
    return row.phase === "ready" && row.generation > (expected.replacedAfter ?? 0) ? true : undefined
  })
  await Promise.all(chats.map((chat) => checkChat(stack, chat, expected)))
  await checkRetired(stack, first, expected)
}

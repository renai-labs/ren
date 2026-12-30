export * as FaultRun from "./fault-run.js"

import { expect } from "bun:test"
import { Database } from "bun:sqlite"
import path from "node:path"
import { Schema } from "effect"
import type { CaseList } from "./case-list.js"
import type { Causes } from "./causes.js"
import type { FaultProxy } from "./faults/proxy.js"
import { FinalCheck } from "./final-check.js"
import type { ProcessStack } from "./process-stack.js"
import { ModelProvider } from "./provider/model.js"
import { Wait } from "./wait.js"

interface Reached {
  readonly chat: ProcessStack.Chat
  // oxlint-disable-next-line ren/no-comments -- Lets the chat go on while the fault lasts, so that its next call meets the fault.
  readonly leave: () => unknown
  readonly callsHand: boolean
  readonly replacedAfter?: number
  readonly start?: FaultProxy.Rule
}

const done = ModelProvider.text("done")

const messageArrives = (chat: ProcessStack.Chat): Reached => ({
  chat,
  leave: () => chat.turn([chat.command().step, done]),
  callsHand: true,
})

export const moments: Record<CaseList.Moment, (stack: ProcessStack.Instance) => Promise<Reached>> = {
  idle: async (stack) => {
    const chat = await stack.chat()
    await chat.idle()
    return messageArrives(chat)
  },
  starting: async (stack) => {
    const { brain } = await stack.observeMachine()
    // oxlint-disable-next-line ren/no-comments -- After a fault of its database, Ren sends the starts of earlier chats again. Only this chat's start is held.
    const earlier = stack.chats.map((chat) => chat.id)
    const start = brain.inject(
      { operation: "POST /ren/sessions", when: (call) => !earlier.some((id) => call.body.includes(id)) },
      { type: "hold-request" },
    )
    const chat = await stack.chat()
    const call = await Wait.deadline("Ren to start this chat", 30_000, start.entered)
    expect(call.body.includes(chat.id)).toBe(true)
    expect(start.pending()).toBe(true)
    return {
      chat,
      start,
      callsHand: true,
      leave: () => {
        start.release()
        return chat.turn([chat.command().step, done])
      },
    }
  },
  "model streaming": async (stack) => {
    const chat = await stack.chat()
    const turn = await chat.turn([chat.command("true", { hold: true }).step, done])
    await turn.called(1)
    return { chat, leave: turn.release, callsHand: true }
  },
  "command running": async (stack) => {
    const chat = await stack.chat()
    const running = chat.waitingCommand()
    await chat.turn([running.step, chat.command().step, done])
    await stack.reaches(running.marker)
    return { chat, leave: running.release, callsHand: true }
  },
  syncing: async (stack) => {
    const chat = await stack.chat()
    const turn = await chat.turn([ModelProvider.text("one two", { hold: true })])
    await turn.called(1)
    const commit = stack.renProxy.inject(
      { operation: new RegExp(`${chat.id}/uploads/\\d+/commit$`, "u") },
      { type: "hold" },
    )
    turn.release()
    await Wait.deadline("the brain to save the chat", 60_000, commit.committed)
    expect(commit.expectApplied().boundary).toBe("after-commit-held")
    return { chat, leave: commit.release, callsHand: false }
  },
  restoring: async (stack) => {
    const chat = await stack.chat()
    await chat.turn([ModelProvider.text("kept")])
    await FinalCheck.run(stack, { chats: [chat] })
    const read = stack.renProxy.inject({ operation: `GET /host/sync/sessions/${chat.id}/messages` }, { type: "hold" })
    const { generation } = await stack.machine()
    await stack.loseMachine()
    const opened = chat.open()
    opened.catch(() => undefined)
    await Wait.deadline("the new machine to read the chat", 60_000, read.committed)
    expect(read.expectApplied().boundary).toBe("after-commit-held")
    return {
      chat,
      leave: () => {
        read.release()
        return opened
      },
      callsHand: false,
      replacedAfter: generation,
    }
  },
}

export const report = (name: string, recoveredMs: number) =>
  process.stderr.write(`chaos: ${name}: recovered in ${(recoveredMs / 1000).toFixed(1)} s\n`)

const check = "The command may have run\\. Check before you run it again\\."
const unavailable = /The device does not answer\. The command did not run\. Try again now\./u
const stopped = new RegExp(`The device's worker restarted\\. The command was stopped\\. ${check}`, "u")
const wrongClock = /The device clock is wrong\. The command did not run\. Do not retry\./u
const wrongClockDuring = new RegExp(`The device clock is wrong\\. ${check}`, "u")
export const aborted = new RegExp(`Ren restarted while the command ran\\. ${check}`, "u")
const interrupted: Readonly<Record<string, RegExp>> = {
  "crash of hand, idle": unavailable,
  "crash of hand, starting": unavailable,
  "restart of hand, idle": unavailable,
  "restart of hand, starting": unavailable,
  "crash of brain, command running": aborted,
  "restart of brain, command running": aborted,
  "crash of hand, command running": stopped,
  "restart of hand, command running": stopped,
  "crash of hand, model streaming": unavailable,
  "restart of hand, model streaming": unavailable,
  "clock jump of hand, idle": wrongClock,
  "clock jump of hand, starting": wrongClock,
  "clock jump of hand, model streaming": wrongClock,
  "clock jump of hand, command running": wrongClockDuring,
  "clock jump of brain, model streaming": /Ren does not answer: the brain has no valid token/u,
  "cut of brain to ren, model streaming": /Ren does not answer: Transport error/u,
  "cut of ren to postgres, model streaming": /Ren does not answer: Decode: undeclared status code \(500 POST/u,
  "crash of ren, model streaming": /Ren does not answer: Decode: undeclared status code \(502 POST/u,
  "crash of postgres, model streaming": /Ren does not answer: Decode: undeclared status code \(500 POST/u,
}

export const run = async <A extends { readonly stack: ProcessStack.Instance }>(
  at: A,
  each: CaseList.Case & { readonly moment: CaseList.Moment },
  cause: Causes.Cause<A>,
) => {
  if (each.cause === "clock jump of hand") await at.stack.observeMachine()
  const reached = await moments[each.moment](at.stack)
  const { generation, binding } = await at.stack.machine()
  const started = performance.now()
  const fault = await cause(at, reached.chat, reached)
  const left = Promise.resolve(reached.leave())
  // oxlint-disable-next-line ren/no-comments -- If the fault is never seen, that is the failure to report, and not this one.
  left.catch(() => undefined)
  await fault.seen()
  const error = interrupted[`${each.cause}, ${each.moment}`]
  if (each.moment === "model streaming" && error && each.part !== "hand") {
    const { home } = Schema.decodeUnknownSync(Schema.Struct({ home: Schema.String }))(binding)
    using disk = new Database(path.join(home, ".ren/opencode.db"), { readonly: true })
    const parts = disk.query<{ data: string }, [string]>(
      "select data from session_part where session_id = ? and type = 'tool'",
    )
    await Wait.until("the interrupted shell to report its error", 30_000, () =>
      parts.all(reached.chat.id).find((part) => error.test(part.data)),
    )
  }
  if (reached.start && each.cause === "clock jump of brain") {
    const rejected = await Wait.deadline("the held start to be refused", 15_000, reached.start.committed)
    expect(rejected.status).toBe(401)
  }
  await fault.heal?.()
  await left
  if (each.fault === "storage loss") await reached.chat.open()
  const replacedAfter = each.fault === "storage loss" ? generation : reached.replacedAfter
  const [marker] = reached.chat.commands
  await FinalCheck.run(at.stack, {
    chats: [reached.chat],
    ...(error && { interrupted: { marker: Schema.decodeUnknownSync(Schema.NonEmptyString)(marker), error } }),
    ...(replacedAfter && { replacedAfter }),
  })
  report(each.name, performance.now() - started)
}

export const isBuilt = (each: CaseList.Case): each is CaseList.Case & { readonly moment: CaseList.Moment } =>
  !each.impossible && each.moment in moments

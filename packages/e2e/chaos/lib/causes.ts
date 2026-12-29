export * as Causes from "./causes.js"

import { EgressHarness } from "@ren/server/testing"
import { expect } from "bun:test"
import type { CaseList } from "./case-list.js"
import type { Clock } from "./clock/clock.js"
import type { EgressLane } from "./egress-lane.js"
import type { Link } from "./faults/link.js"
import type { PostgresContainer } from "./postgres.js"
import type { ProcessStack } from "./process-stack.js"
import { Wait } from "./wait.js"

interface Services {
  readonly stack: ProcessStack.Instance
  readonly postgres: PostgresContainer.Instance
  readonly clocks: { readonly brain: Clock.Instance; readonly hand: Clock.Instance; readonly ren: Clock.Instance }
}

// oxlint-disable-next-line ren/no-comments -- A fault that started. `seen` ends when the fault met something, and only then the case heals it.
interface Fault {
  readonly seen: () => Promise<unknown>
  readonly heal?: () => unknown
}

export type Cause<A> = (at: A, chat: ProcessStack.Chat, options: { readonly callsHand: boolean }) => Promise<Fault>

const twoHours = 7_200_000

const answers = (label: string, expected: number | "silent", ask: () => Promise<number | "silent">) =>
  Wait.until(label, 60_000, async () => ((await ask()) === expected ? true : undefined))

const brainCalls = (stack: ProcessStack.Instance, operation = /^POST \/host\//u) => {
  const before = stack.renProxy.count(operation)
  return () =>
    Wait.until(`a call of the brain that matches ${operation}`, 60_000, () =>
      stack.renProxy.count(operation) > before ? true : undefined,
    )
}

const severed = (link: Link.Instance): Fault => {
  const refused = link.watch("refused")
  link.refuse(true)
  link.cut()
  return { seen: refused, heal: () => link.refuse(false) }
}

const silent = (link: Link.Instance): Fault => {
  const held = link.watch("held")
  link.shape({ silent: true })
  return { seen: held, heal: () => link.shape({}) }
}

const slow = (link: Link.Instance, latencyMs: number): Fault => {
  const delayed = link.watch("delayed")
  link.shape({ latencyMs, jitterMs: latencyMs, bytesPerSecond: 200_000 })
  return { seen: delayed, heal: () => link.shape({}) }
}

const duplicate = (proxy: ProcessStack.Instance["renProxy"], operation: RegExp): Fault => {
  const rule = proxy.inject({ operation }, { type: "duplicate" })
  return {
    seen: () => Wait.deadline("two deliveries of the same request", 60_000, rule.committed),
    heal: rule.cancel,
  }
}

type Own = Partial<Record<CaseList.Cause, Cause<Services>>>

type InLane = Cause<Pick<Services, "stack">>

const brainCrash: InLane = async ({ stack }) => {
  const pids = await stack.brain.crash()
  return { seen: () => stack.brain.comesBack(pids) }
}

const handCrash: InLane = async ({ stack }) => {
  const pids = await stack.hand.crash()
  return {
    seen: async () => {
      await stack.hand.comesBack(pids)
      await answers("the replacement executor to reject an unsigned request", 401, stack.handAnswers)
    },
  }
}

// oxlint-disable-next-line ren/no-comments -- After a second loss within 30 minutes Ren makes the next machine only when somebody needs it, so a person opens the chat. A machine that is lost while it boots comes back with the same generation, so the case looks for another process.
const machineLoss: InLane = async ({ stack }, chat) => {
  const lost = await stack.loseMachine()
  return {
    seen: async () => {
      void chat.open().catch(() => undefined)
      await Wait.until("Ren to make the next machine", 120_000, async () => {
        const pid = (await stack.machine()).binding?.pid
        return pid && pid !== lost ? true : undefined
      })
    },
  }
}

const renCut: InLane = ({ stack }) => Promise.resolve(severed(stack.renLink))

const ofBrain: Own = {
  "crash of brain": brainCrash,
  "restart of brain": async ({ stack }) => {
    const pids = await stack.brain.restart()
    return { seen: () => stack.brain.comesBack(pids) }
  },
  "freeze of brain": async ({ stack }) => {
    await stack.brain.freeze()
    return { seen: () => answers("the brain to be silent", "silent", stack.brainAnswers), heal: stack.brain.thaw }
  },
  "clock jump of brain": async ({ stack, clocks }) => {
    await answers("the brain to answer", 200, stack.brainAnswers)
    clocks.brain.jump(twoHours)
    return {
      seen: () => answers("the brain to refuse a valid token", 401, stack.brainAnswers),
      heal: () => clocks.brain.jump(-twoHours),
    }
  },
  "storage loss of brain storage": machineLoss,
}

const ofHand: Own = {
  "crash of hand": handCrash,
  "restart of hand": async ({ stack }) => {
    const pids = await stack.hand.restart()
    return {
      seen: async () => {
        await stack.hand.comesBack(pids)
        await answers("the restarted executor to reject an unsigned request", 401, stack.handAnswers)
      },
    }
  },
  "freeze of hand": async ({ stack }) => {
    await stack.hand.freeze()
    return { seen: () => answers("the hand to be silent", "silent", stack.handAnswers), heal: stack.hand.thaw }
  },
  "clock jump of hand": async ({ stack, clocks }, chat, { callsHand }) => {
    const { hand } = await stack.observeMachine()
    await answers("the hand to reject an unsigned request", 401, stack.handAnswers)
    const start = hand.seen.length
    const access = `POST /host/sessions/${chat.id}/environment/access`
    clocks.hand.jump(twoHours)
    return {
      seen: async () => {
        if (!callsHand) await chat.shell().catch(() => undefined)
        await Wait.until("a real hand RPC to get 401 and be retried after renewal", 30_000, () => {
          const calls = hand.seen.slice(start)
          const refused = calls.findIndex((call) => call.status === 401)
          if (refused < 0) return
          const first = calls.at(refused)
          const renewed = stack.renProxy.seen.find(
            (call) =>
              call.operation === access &&
              call.status === 200 &&
              (call.answeredAt ?? 0) > (first?.answeredAt ?? Infinity),
          )
          const retry = calls
            .slice(refused + 1)
            .some(
              (call) =>
                call.operation === first?.operation && (call.answeredAt ?? 0) > (renewed?.answeredAt ?? Infinity),
            )
          return retry ? true : undefined
        })
      },
      heal: () => clocks.hand.jump(-twoHours),
    }
  },
}

const ofRen: Own = {
  "crash of ren": async ({ stack }) => {
    await stack.ren.crash()
    return { seen: brainCalls(stack), heal: stack.ren.start }
  },
  "restart of ren": async ({ stack }) => {
    await stack.ren.crash()
    const called = brainCalls(stack)
    await stack.ren.start()
    return { seen: called }
  },
  "freeze of ren": async ({ stack }) => {
    stack.ren.freeze()
    const called = brainCalls(stack)
    return {
      seen: () => answers("Ren to be silent", "silent", stack.ren.reads).then(called),
      heal: stack.ren.thaw,
    }
  },
  "clock jump of ren": async ({ stack, clocks }) => {
    const { generation } = await stack.machine()
    const asks = () => stack.asksRen(generation)
    await answers("Ren to answer the brain", 200, asks)
    clocks.ren.jump(twoHours)
    return {
      seen: () => answers("Ren to refuse a valid token", 401, asks),
      heal: () => clocks.ren.jump(-twoHours),
    }
  },
  "cut of brain to ren": renCut,
  "freeze of brain to ren": ({ stack }) => Promise.resolve(silent(stack.renLink)),
  "slow of brain to ren": ({ stack }) => Promise.resolve(slow(stack.renLink, 200)),
  "duplicate of brain to ren": ({ stack }) =>
    Promise.resolve(duplicate(stack.renProxy, /^POST \/host\/(pull|sync\/checkpoints)$/u)),
}

const ofPostgres: Own = {
  "crash of postgres": async ({ stack, postgres }) => {
    await postgres.stop()
    return {
      seen: () =>
        Wait.until("a read of Ren to fail", 60_000, async () => ((await stack.ren.reads()) === 200 ? undefined : true)),
      heal: postgres.start,
    }
  },
  "restart of postgres": async ({ postgres }) => {
    const before = await postgres.startedAt()
    await postgres.stop()
    await postgres.start()
    return {
      seen: () =>
        Wait.until("Postgres to be a new process", 60_000, async () =>
          (await postgres.startedAt()) === before ? undefined : true,
        ),
    }
  },
  "freeze of postgres": async ({ stack, postgres }) => {
    await postgres.freeze()
    return {
      seen: () =>
        answers("a read of Ren to hang", "silent", stack.ren.reads).catch(async (error: unknown) => {
          await postgres.thaw()
          throw error
        }),
      heal: postgres.thaw,
    }
  },
  "cut of ren to postgres": ({ stack }) => Promise.resolve(severed(stack.databaseLink)),
  "freeze of ren to postgres": ({ stack }) => Promise.resolve(silent(stack.databaseLink)),
  "slow of ren to postgres": ({ stack }) => Promise.resolve(slow(stack.databaseLink, 20)),
}

const ofModel: Own = {
  "crash of model": ({ stack }) => {
    const unreached = stack.modelLink.watch("unreached")
    stack.modelLink.target(`http://127.0.0.1:${EgressHarness.freePort()}`)
    stack.modelLink.cut()
    return Promise.resolve({ seen: unreached, heal: () => stack.modelLink.target(stack.modelProxy.url) })
  },
  "cut of brain to model": ({ stack }) => Promise.resolve(severed(stack.modelLink)),
  "freeze of brain to model": ({ stack }) => Promise.resolve(silent(stack.modelLink)),
  "slow of brain to model": ({ stack }) => Promise.resolve(slow(stack.modelLink, 200)),
  "duplicate of brain to model": ({ stack }) => Promise.resolve(duplicate(stack.modelProxy, /chat\/completions$/u)),
}

export const own: Own = { ...ofBrain, ...ofHand, ...ofRen, ...ofPostgres, ...ofModel }

export interface BehindEgress {
  readonly stack: ProcessStack.Instance
  readonly egress: EgressLane.Instance
}

export const ofEgress: Partial<Record<CaseList.Cause, Cause<BehindEgress>>> = {
  "crash of egress": async ({ egress }) => {
    const unreached = egress.tunnel.watch("unreached")
    await egress.crash()
    return { seen: unreached, heal: egress.start }
  },
  "restart of egress": async ({ stack, egress }) => {
    await egress.crash()
    await egress.start()
    return { seen: brainCalls(stack) }
  },
  "freeze of egress": ({ egress }) => Promise.resolve(silent(egress.tunnel)),
}

// oxlint-disable-next-line ren/no-comments -- Why a possible fault of a process brain with its own hand has no cause yet.
export const gaps: Partial<Record<CaseList.Cause, string>> = {
  "restart of model": "the scripted model has no restart control",
  "freeze of model": "the model shares a process with the test",
  "clock jump of postgres": "the Postgres container shares the system clock",
  "duplicate of ren to postgres": "the TCP link cannot repeat a database statement",
  "concurrent of ren to postgres": "the TCP link cannot issue concurrent statements",
  "concurrent of brain to ren": "the proxy cannot send one call twice at one time",
  "concurrent of brain to model": "the proxy cannot send one call twice at one time",
  "timeout of brain to ren": "no case distinguishes expiry of a request from loss of the connection yet",
  "timeout of brain to model": "the limit is minutes long, and no test can move it",
  "timeout of ren to postgres": "no statement has a limit",
  "clock jump of egress": "the egress is a Go program, and only Bun programs can get another clock",
}

const noLane = "no lane with the final check has these machines yet"

const noLink = "the local provider gives Ren the address of the brain itself, so no link is between them"

export const gapOf = (each: CaseList.Case) => {
  if (each.machines !== "process with its own hand") return noLane
  if (each.part === "brain to hand") return "the local provider connects the executor directly over loopback"
  return each.part === "ren to brain" ? noLink : gaps[each.cause]
}

const remembered =
  "for up to 30 s after Ren is back, the chat's commands fail with the old error that Ren does not answer"

const unsaved = "a message that Ren did not save yet is lost with the machine"

// oxlint-disable-next-line ren/no-comments -- Cases that show a bug of today's code, with what goes wrong.
export const bugs: Readonly<Record<string, string>> = {
  "storage loss of brain storage, model streaming": unsaved,
  "storage loss of brain storage, command running": unsaved,
  "crash of ren, model streaming": remembered,
  "crash of postgres, model streaming": remembered,
  "cut of brain to ren, model streaming": remembered,
  "cut of ren to postgres, model streaming": remembered,
  "clock jump of brain, model streaming": remembered,
  "clock jump of brain, starting": "a chat whose start the brain refused stays at starting",
}

interface Recovery {
  readonly cause: InLane
  // oxlint-disable-next-line ren/no-comments -- The call to Ren where a test holds the recovery, so the next fault hits it before it is finished.
  readonly heldAt?: (chat: ProcessStack.Chat) => RegExp
  readonly replacesMachine?: boolean
}

const pull = () => /^POST \/host\/pull$/u

export const recoveries: Partial<Record<CaseList.Recovery, Recovery>> = {
  "brain restarts": { cause: brainCrash, heldAt: pull },
  "machine is replaced": { cause: machineLoss, heldAt: pull, replacesMachine: true },
  "chat restores": {
    cause: machineLoss,
    heldAt: (chat) => new RegExp(`^GET /host/sync/sessions/${chat.id}/messages$`, "u"),
    replacesMachine: true,
  },
  "sync catches up": {
    cause: ({ stack }, chat) => {
      const rule = stack.renProxy.inject(
        { operation: `POST /host/sync/sessions/${chat.id}/uploads` },
        { type: "status", status: 503 },
        Number.POSITIVE_INFINITY,
      )
      return Promise.resolve({
        seen: async () => {
          await Wait.until("Ren to refuse this chat's upload", 60_000, () => rule.applied() || undefined)
          expect(rule.expectApplied().boundary).toBe("before-delivery")
        },
        heal: rule.cancel,
      })
    },
    heldAt: (chat) => new RegExp(`${chat.id}/uploads/\\d+/commit$`, "u"),
  },
  "hand reconnects": { cause: handCrash },
}

export const chainGapOf = (chain: (typeof CaseList.chains)[number]): string | undefined => {
  if (chain.machines !== "process with its own hand") return noLane
  if (!recoveries[chain.first] || !recoveries[chain.second]) return "no hold point during token renewal yet"
  if (chain.second !== "sync catches up") return
  if (chain.first === "brain restarts") return "the restart pull times out before the second chat can upload"
  if (chain.first === "sync catches up" || chain.first === "chat restores")
    return "the first RPC holds the shared sync and restore permit, so a second upload cannot start"
  return chain.first === "machine is replaced"
    ? "the replacement cannot take a message until the held boot pull returns"
    : undefined
}

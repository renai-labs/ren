import type { SessionHand } from "@ren/schema/session-hand"
import { afterAll, beforeAll, expect, test } from "bun:test"
import { Equal } from "effect"
import { Laptop } from "../lib/laptop.js"
import { ProcessStack } from "../lib/process-stack.js"
import { ModelProvider } from "../lib/provider/model.js"
import { Wait } from "../lib/wait.js"

// oxlint-disable-next-line ren/no-comments -- One person's day with a computer that they connected to Ren. The cases run in this order and share the computer and its chat.
const day = Promise.withResolvers<{
  readonly stack: ProcessStack.Instance
  readonly laptop: Laptop.Laptop
  readonly chat: ProcessStack.Chat
}>()

const release: Array<() => Promise<void>> = []

const onLaptop = (laptop: Laptop.Laptop) => ({ placement: "device", deviceId: laptop.id }) as const

beforeAll(async () => {
  const environment = await Laptop.environment()
  release.push(environment.stop)
  const stack = await ProcessStack.start({ env: environment.env })
  release.unshift(() => stack.dispose())
  const laptop = await Laptop.connect(stack, { spaceIds: [stack.spaceId] })
  day.resolve({ stack, laptop, chat: await stack.chat({ hand: onLaptop(laptop) }) })
}, 300_000)

afterAll(async () => {
  await release.reduce((earlier, stop) => earlier.then(stop), Promise.resolve())
}, 60_000)

// oxlint-disable-next-line ren/no-comments -- Ren continues a chat only when the computer was online for some minutes, and some minutes after the failed call. This makes both older instead of a wait for that time.
const longOnline = async (stack: ProcessStack.Instance, laptop: Laptop.Laptop) => {
  await stack.sql`update session_hand set waiting_since = waiting_since - interval '10 minutes'
    where device_id = ${laptop.id} and waiting_since is not null`
  return stack.sql`update device set online_since = online_since - interval '10 minutes'
    where id = ${laptop.id} and online_since is not null returning id`
}

const isOnline = async (stack: ProcessStack.Instance, laptop: Laptop.Laptop) => {
  const rows = await stack.sql<{ online: boolean }[]>`select online_since is not null as online
    from device where id = ${laptop.id}`
  return rows.at(0)?.online ?? false
}

test("a chat of a person runs its commands on their computer, in its own folder and with no key of Ren", async () => {
  const { stack, laptop, chat } = await day.promise
  const secret = `secret_${crypto.randomUUID()}`
  const kept = await fetch(`${stack.url}/credentials`, {
    method: "POST",
    headers: { "content-type": "application/json", ...stack.login },
    body: JSON.stringify({
      owner: { kind: "org" },
      label: "REPORTS_PASSWORD",
      hosts: ["reports.example.com"],
      delivery: "delivered",
      value: { type: "key", value: secret },
    }),
  })
  expect(kept.status).toBe(200)
  const cloud = await stack.chat({ hand: { placement: "colocated" } })
  await Wait.until("the brain to get the key of the space", 120_000, async () => {
    const asked = await cloud.turn([
      ModelProvider.tool("shell", { command: "echo $REPORTS_PASSWORD" }),
      ModelProvider.text("done"),
    ])
    const got = (await asked.called(2, 120_000)).toolResults
    await cloud.idle()
    return got.includes(secret) ? true : undefined
  })
  const turn = await chat.turn([
    ModelProvider.tool("shell", { command: "pwd; env" }),
    ModelProvider.tool("write", { path: "notes.txt", content: "from the laptop" }),
    ModelProvider.text("done"),
  ])
  const said = (await turn.called(2, 120_000)).toolResults
  await turn.called(3, 60_000)
  await chat.idle()
  expect(said).toContain(`${laptop.chats}/${chat.id}`)
  expect(said).toContain(`HOME=${laptop.home}`)
  const keys = [secret, "REPORTS_PASSWORD", "ren:", "REN_DEVICE_", await laptop.token()]
  expect(keys.filter((key) => said.includes(key))).toEqual([])
  expect(await Bun.file(`${laptop.chats}/${chat.id}/notes.txt`).text()).toBe("from the laptop")
  expect(await chat.state()).toMatchObject({ hand: onLaptop(laptop), name: laptop.name, state: { status: "ready" } })
}, 300_000)

// oxlint-disable-next-line ren/no-comments -- The computer loses its network while the command of a turn runs there. The agent then ends its turn.
const losesLine = async () => {
  const { stack, laptop, chat } = await day.promise
  const running = chat.waitingCommand()
  const turn = await chat.turn([running.step, ModelProvider.text("The computer is away.")])
  await using _command = { [Symbol.asyncDispose]: async () => void (await running.release()) }
  await stack.reaches(running.marker)
  using line = await Laptop.goesOffline(stack, laptop)
  const told = (await turn.called(2, 180_000)).toolResults
  await chat.idle()
  await running.release()
  await line.comesBack()
  await Wait.until("Ren to see the computer again", 60_000, async () =>
    (await isOnline(stack, laptop)) ? true : undefined,
  )
  return { turn, told, marker: running.marker }
}

test("a line that drops during a command starts nothing twice, and the chat works again when it is back", async () => {
  const { stack, chat } = await day.promise
  const lost = await losesLine()
  expect(lost.told).toContain("The command may have run. Check before you run it again.")
  const next = await chat.turn([
    ModelProvider.tool("shell", { command: "echo still here" }),
    ModelProvider.text("done"),
  ])
  expect((await next.called(2, 120_000)).toolResults).toContain("still here")
  await chat.idle()
  expect(await stack.ran(lost.marker)).toBe(1)
}, 600_000)

test("a chat whose computer was away goes on by itself, one time", async () => {
  const { stack, laptop, chat } = await day.promise
  const lost = await losesLine()
  const waits = async () => [
    ...(await stack.sql<{ waiting: boolean; starts: number }[]>`select waiting_since is not null as waiting,
      cardinality(continued_at) as starts from session_hand where session_id = ${chat.id} and state = 'current'`),
  ]
  await chat.settled()
  expect(await waits()).toEqual([{ waiting: true, starts: 0 }])
  expect(lost.turn.calls).toHaveLength(2)
  await longOnline(stack, laptop)
  expect((await lost.turn.called(3, 120_000)).prompt).toContain(`${laptop.name} is online again.`)
  await chat.idle()
  expect(await stack.ran(lost.marker)).toBe(1)
  // oxlint-disable-next-line ren/no-comments -- The chat ended a turn before this one, so only the note and an end after it, in one finished save, tell that this turn is saved.
  await Wait.until("Ren to save the turn that went on", 60_000, async () => {
    const rows = await stack.sql`select note.id from agent_session s
      join opencode_message note on note.session_id = s.id and note.type = 'synthetic'
        and note.data like '%deviceIsBack%' and note.removed_at is null
      join opencode_message ended on ended.session_id = s.id and ended.type = 'idle'
        and ended.seq > note.seq and ended.removed_at is null
      where s.id = ${chat.id} and not s.sync_upload_open
        and not exists (select 1 from session_note open where open.session_id = s.id)`
    return rows.length > 0 ? true : undefined
  })
  expect(await waits()).toEqual([{ waiting: false, starts: 1 }])

  // oxlint-disable-next-line ren/no-comments -- A new connection of the computer that is old enough finds nothing that waits.
  const at = laptop.screen().length
  await laptop.crash()
  await laptop.sees("● Connected", at)
  await longOnline(stack, laptop)
  const next = await chat.turn([ModelProvider.tool("shell", { command: "echo again" }), ModelProvider.text("done")])
  expect((await next.called(2, 120_000)).toolResults).toContain("again")
  await chat.idle()
  await chat.settled()
  const notes = await stack.sql`select id from opencode_message
    where session_id = ${chat.id} and type = 'synthetic' and data like '%deviceIsBack%' and removed_at is null`
  expect(notes).toHaveLength(1)
  expect(await waits()).toEqual([{ waiting: false, starts: 1 }])
  expect(lost.turn.calls).toHaveLength(3)
  expect(await stack.ran(lost.marker)).toBe(1)
}, 600_000)

// oxlint-disable-next-line ren/no-comments -- A repository as an agent leaves it: a commit, a change, a new file, and a file that git ignores.
const leavesWork = async (chat: ProcessStack.Chat) => {
  const git = "git -c user.name=Ada -c user.email=ada@example.com"
  const turn = await chat.turn([
    ModelProvider.tool("shell", {
      command: `mkdir app && cd app && git init -q && echo .env > .gitignore && echo committed > a.txt && git add . && ${git} commit -qm "Only here" && echo changed >> a.txt && echo new > new.txt && echo secret > .env`,
    }),
    ModelProvider.text("done"),
  ])
  await turn.called(2, 120_000)
  await chat.idle()
}

const readsWork = async (chat: ProcessStack.Chat) => {
  const turn = await chat.turn([
    ModelProvider.tool("shell", { command: "pwd; cd app && git log --format=%s && cat a.txt new.txt && ls -A" }),
    ModelProvider.text("done"),
  ])
  const said = (await turn.called(2, 120_000)).toolResults
  await chat.idle()
  return said
}

const isOn = (chat: ProcessStack.Chat, hand: SessionHand.Choice) =>
  Wait.until(`chat ${chat.id} to be on its new device`, 120_000, async () => {
    const state = await chat.state()
    if (state.failedMove) throw new Error(`The move ended at ${state.failedMove.step}: ${state.failedMove.reason}`)
    return !state.move && Equal.equals(state.hand, hand) ? state : undefined
  })

const spaceDevice = { placement: "colocated" } as const

test("a chat moves to the space's own machine with the work that is on no remote, and back", async () => {
  const { stack, laptop } = await day.promise
  const chat = await stack.chat({ hand: onLaptop(laptop) })
  const folder = `${laptop.chats}/${chat.id}`
  await leavesWork(chat)
  const goes = async (hand: SessionHand.Choice) => {
    const answer = await fetch(`${stack.url}/sessions/${chat.id}/hand`, {
      method: "POST",
      headers: { "content-type": "application/json", ...stack.login },
      body: JSON.stringify({ hand }),
    })
    expect({ status: answer.status, body: await answer.text() }).toMatchObject({ status: 200 })
    return isOn(chat, hand)
  }
  await goes(spaceDevice)
  const there = await readsWork(chat)
  expect(there).not.toContain(folder)
  expect(there).toContain(`/${chat.id}\nOnly here\ncommitted\nchanged\nnew\n`)
  expect(there.split(/\s+/u)).toContain(".gitignore")
  expect(there.split(/\s+/u)).not.toContain(".env")
  const [note] = await stack.sql<{ data: string }[]>`select data from opencode_message
    where session_id = ${chat.id} and type = 'synthetic' and data like '%This chat now runs on%' and removed_at is null`
  expect(note?.data).toContain("Your unpushed work moved with it.")
  expect(await Bun.file(`${folder}/app/.env`).text()).toBe("secret\n")
  await goes(onLaptop(laptop))
  const back = await readsWork(chat)
  expect(back).toContain(`${folder}\nOnly here\ncommitted\nchanged\nnew\n`)
  const older = await Array.fromAsync(
    new Bun.Glob(`${chat.id}.before-*/app/.env`).scan({ cwd: laptop.chats, dot: true }),
  )
  expect(older).toHaveLength(1)
}, 600_000)

test("an agent whose computer sleeps moves its chat with the last copy, goes on there, and stays when the computer is back", async () => {
  const { stack, laptop } = await day.promise
  const chat = await stack.chat({ hand: onLaptop(laptop) })
  await leavesWork(chat)
  await Wait.until("Ren to keep a copy of the work", 60_000, async () => {
    const rows =
      await stack.sql`select 1 from session_checkpoint where session_id = ${chat.id} and storage_key is not null`
    return rows.length > 0 ? true : undefined
  })
  await Bun.write(`${laptop.chats}/${chat.id}/app/later.txt`, "after the copy")
  using line = await Laptop.goesOffline(stack, laptop)
  await Wait.until("Ren to see that the computer sleeps", 120_000, async () =>
    (await chat.state()).state.status === "offline" ? true : undefined,
  )
  const turn = await chat.turn([
    ModelProvider.tool("execute", {
      code: `return await tools.ren.move_chat({ device: "Space device", reason: "offline" })`,
    }),
    ModelProvider.text("I go on there."),
  ])
  await turn.called(2, 120_000)
  await isOn(chat, spaceDevice)
  const note = (await turn.called(3, 120_000)).prompt
  expect(note).toContain("This chat now runs on")
  expect(note).toContain(`what changed on ${laptop.name} after`)
  await chat.idle()
  await line.comesBack()
  await Wait.until("Ren to see the computer again", 60_000, async () =>
    (await isOnline(stack, laptop)) ? true : undefined,
  )
  expect(await Bun.file(`${laptop.chats}/${chat.id}/app/later.txt`).text()).toBe("after the copy")
  const there = await readsWork(chat)
  expect(there).toContain("Only here\ncommitted\nchanged\nnew\n")
  expect(there).not.toContain("later.txt")
  expect((await chat.state()).hand).toEqual(spaceDevice)
}, 600_000)

test("after the person removes the computer its program ends, and Ren and the relay refuse every token of it", async () => {
  const { stack, laptop, chat } = await day.promise
  const own = { authorization: `Bearer ${await laptop.token()}`, "content-type": "application/json" }
  const asDevice = async () => {
    const answer = await fetch(`${stack.url}/device/leave`, { method: "POST", headers: own })
    return answer.status
  }
  const signed = await stack.deviceToken(laptop.id)
  expect(await stack.deviceAnswers(laptop.id, signed)).toBe(200)
  const at = laptop.screen().length
  const removed = await fetch(`${stack.url}/devices/${laptop.id}`, { method: "DELETE", headers: stack.login })
  expect(removed.status).toBe(200)
  await laptop.sees("was removed from Ren", at)
  await Wait.until("the program on the computer to end", 30_000, () => (laptop.isRunning() ? undefined : true))
  const refusal = await Wait.until("the relay to refuse a token from before", 30_000, async () => {
    const status = await stack.deviceAnswers(laptop.id, signed)
    return status === 200 ? undefined : status
  })
  expect(refusal).toBe(410)
  expect(await asDevice()).toBe(401)
  const turn = await chat.turn([ModelProvider.tool("shell", { command: "echo no" }), ModelProvider.text("done")])
  expect((await turn.called(2, 120_000)).toolResults).toContain("was removed from Ren.")
  await chat.idle()
  expect((await chat.state()).state).toEqual({ status: "removed", reason: "device" })
}, 300_000)

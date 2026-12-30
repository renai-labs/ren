import { afterAll, beforeAll, expect, test } from "bun:test"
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

// oxlint-disable-next-line ren/no-comments -- Ren continues a chat only when the computer was online for some minutes. This makes the connection older instead of a wait for that time.
const longOnline = (stack: ProcessStack.Instance, laptop: Laptop.Laptop) =>
  stack.sql`update device set online_since = online_since - interval '10 minutes'
    where id = ${laptop.id} and online_since is not null returning id`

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
  await stack.reaches(running.marker)
  const at = laptop.screen().length
  stack.publicLink.refuse(true)
  stack.publicLink.cut()
  await laptop.sees("Connection lost", at)
  const told = (await turn.called(2, 180_000)).toolResults
  await chat.idle()
  await running.release()
  stack.publicLink.refuse(false)
  await laptop.sees("Connected", at)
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
  await longOnline(stack, laptop)
  expect((await lost.turn.called(3, 120_000)).prompt).toContain(`${laptop.name} is online again.`)
  await chat.idle()
  expect(await stack.ran(lost.marker)).toBe(1)
  // oxlint-disable-next-line ren/no-comments -- The chat ended a turn before this one, so only the note itself tells that this turn is saved.
  const notes = await Wait.until("Ren to save the turn that went on", 60_000, async () => {
    const rows = await stack.sql`select id from opencode_message
      where session_id = ${chat.id} and type = 'synthetic' and data like '%deviceIsBack%' and removed_at is null`
    return rows.length > 0 ? rows : undefined
  })
  expect(notes).toHaveLength(1)
  const waits = await stack.sql<{ waiting: boolean; starts: number }[]>`select waiting_since is not null as waiting,
    cardinality(continued_at) as starts from session_hand where session_id = ${chat.id} and state = 'current'`
  expect([...waits]).toEqual([{ waiting: false, starts: 1 }])
  expect(lost.turn.calls).toHaveLength(3)
}, 600_000)

test.todo("the chat moves to the space's own machine with the work that is on no remote", () => {})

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

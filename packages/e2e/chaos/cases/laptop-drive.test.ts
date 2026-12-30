import { Drives } from "@ren/core/drives"
import { TestDrives } from "@ren/core/testing"
import { Space } from "@ren/schema/space"
import { TestLaptop } from "@ren/server/testing"
import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { Schema } from "effect"
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises"
import path from "node:path"
import { Link } from "../lib/faults/link.js"
import { Laptop } from "../lib/laptop.js"
import { ProcessStack } from "../lib/process-stack.js"
import { ModelProvider } from "../lib/provider/model.js"
import { Wait } from "../lib/wait.js"

const lane: {
  storage?: Link.Instance
  stack?: ProcessStack.Instance
  environment?: Awaited<ReturnType<typeof Laptop.environment>>
} = {}

const current = () => {
  if (!lane.stack) throw new Error("the stack did not start")
  return lane.stack
}

beforeAll(async () => {
  lane.environment = await Laptop.environment()
  // oxlint-disable-next-line ren/no-comments -- The bytes of a file go between the computer and the storage, not over the line to Ren.
  lane.storage = await Link.make(TestDrives.config.DRIVE_ENDPOINT)
  lane.stack = await ProcessStack.start({ env: { ...lane.environment.env, DRIVE_ENDPOINT: lane.storage.url } })
}, 180_000)

afterAll(async () => {
  await lane.stack?.dispose()
  await lane.storage?.stop()
  await lane.environment?.stop()
}, 60_000)

const Page = Schema.Struct({ items: Schema.Array(Schema.Struct({ id: Schema.String, isOnline: Schema.Boolean })) })

const devices = async () => {
  const answer = await fetch(`${current().publicLink.url}/devices`, { headers: current().login })
  return Schema.decodeUnknownSync(Page)(await answer.json()).items
}

describe("pairing", () => {
  test("only the person on the page of Ren, with the tick and in the organization that it shows, connects a computer", async () => {
    const stack = current()
    const url = stack.publicLink.url
    const home = await Laptop.homeOf(stack)
    const agent = await Laptop.signIn(stack, home)
    const terminal = TestLaptop.openTerminal({ url, home })
    stack.defer(() => terminal.child.kill("SIGKILL"))
    const code = await TestLaptop.codeOf(terminal)
    const organizationId = await Laptop.organizationOf(stack)
    const attempt = async (headers: Readonly<Record<string, string>>, change: Readonly<Record<string, unknown>> = {}) =>
      (await TestLaptop.approve({ url, code, headers, organizationId, change })).status

    expect(await attempt(stack.browser, { isOwnComputer: false })).toBe(400)
    expect(await attempt(stack.browser, { organizationId: "org_01MB2MFZFB6BSMW7JA884Z0JRG" })).toBe(409)
    expect(await attempt({ authorization: `Bearer ${agent}`, origin: stack.browser.origin })).toBe(403)
    expect(await attempt({ cookie: stack.browser.cookie, origin: "http://localhost:9999" })).toBe(403)
    expect(await devices()).toEqual([])
    expect(terminal.screen()).not.toContain("Approved")

    expect(await attempt(stack.browser)).toBe(200)
    await terminal.sees("Is this right?")
    terminal.type("n\r")
    await Wait.deadline("the terminal to end", 30_000, terminal.child.exited, terminal.screen)
    await Wait.until("Ren to remove the computer again", 30_000, async () =>
      (await devices()).length === 0 ? true : undefined,
    )
    expect(await Bun.file(path.join(home, ".ren", "device.json")).exists()).toBe(false)
  }, 180_000)

  test("a connected computer comes back after a crash of its program and after a lost line", async () => {
    const stack = current()
    const laptop = await Laptop.connect(stack)
    expect(laptop.isRunning()).toBe(true)
    expect(await devices()).toMatchObject([{ id: laptop.id, isOnline: true }])
    expect(await laptop.token()).not.toBe("")
    expect(laptop.screen()).not.toContain(await laptop.token())

    const before = laptop.screen().length
    await laptop.crash()
    const back = await laptop.sees("● Connected", before)
    stack.publicLink.cut()
    const lost = await laptop.sees("○ Connection lost", back)
    await laptop.sees("● Connected", lost)

    await laptop.stop()
    expect(laptop.isRunning()).toBe(false)
  }, 240_000)
})

// oxlint-disable-next-line ren/no-comments -- The storage itself, as another chat or the app fills it.
const driveOf = async (stack: ProcessStack.Instance) => {
  const s3 = new Bun.S3Client({
    bucket: TestDrives.config.DRIVE_BUCKET,
    endpoint: TestDrives.config.DRIVE_ENDPOINT,
    accessKeyId: TestDrives.config.DRIVE_ACCESS_KEY_ID,
    secretAccessKey: TestDrives.config.DRIVE_SECRET_ACCESS_KEY,
  })
  const prefix = Drives.prefixOf({
    organizationId: await Laptop.organizationOf(stack),
    spaceId: Space.ID.make(stack.spaceId),
  })
  return {
    put: (name: string, text: string) => s3.write(`${prefix}${name}`, text),
    text: (name: string) =>
      s3
        .file(`${prefix}${name}`)
        .text()
        .catch(() => undefined),
    names: async (inside: string) => {
      const listed = await s3.list({ prefix: `${prefix}${inside}/`, maxKeys: 1000 })
      return (listed.contents ?? []).map((object) => object.key.slice(prefix.length)).toSorted()
    },
  }
}

describe("the drive of a space on a computer", () => {
  const open = async () => {
    const stack = current()
    const laptop = await Laptop.connect(stack)
    const folder = path.join(laptop.home, ".ren", "drive", stack.spaceId)
    const chat = await stack.chat({ hand: { placement: "device", deviceId: laptop.id } })
    return {
      stack,
      laptop,
      chat,
      drive: await driveOf(stack),
      at: (name: string) => path.join(folder, name),
      here: (name: string) => readFile(path.join(folder, name), "utf8").catch(() => undefined),
      names: async (inside: string) =>
        (await Array.fromAsync(new Bun.Glob(`${inside}/**/*`).scan(folder)).catch((): Array<string> => [])).toSorted(),
      halfDone: () => readdir(path.join(folder, ".ren", "incoming")).catch((): Array<string> => []),
      write: async (name: string, text: string) => {
        await mkdir(path.dirname(path.join(folder, name)), { recursive: true })
        await writeFile(path.join(folder, name), text)
      },
    }
  }

  const becomes = <A>(label: string, read: () => Promise<A>, expected: A) => {
    const last: { found: A | undefined } = { found: undefined }
    return Wait.until(
      label,
      60_000,
      async () => {
        last.found = await read()
        return Bun.deepEquals(last.found, expected) ? true : undefined
      },
      () => `last: ${JSON.stringify(last.found)}`,
    )
  }

  // oxlint-disable-next-line ren/no-comments -- The agent reads one file with its tool, in a turn of its own. It returns what the tool said.
  const agentReads = async (chat: ProcessStack.Chat, file: string) => {
    const turn = await chat.turn([ModelProvider.tool("read", { path: file }), ModelProvider.text("read")])
    const said = (await turn.called(2, 120_000)).toolResults
    await chat.idle()
    return said
  }

  test("a file of the drive comes to the computer, the agent reads it, and what the agent writes there is saved", async () => {
    const { chat, drive, at, here } = await open()
    const folder = crypto.randomUUID()
    const name = `${folder}/colors.md`
    await drive.put(name, "the brand is blue")
    expect(await agentReads(chat, at(name))).toContain("the brand is blue")
    expect(await here(name)).toBe("the brand is blue")

    const report = `${folder}/report.md`
    const writes = await chat.turn([
      ModelProvider.tool("write", { path: at(report), content: "from the agent" }),
      ModelProvider.text("written"),
    ])
    await writes.called(2, 120_000)
    await becomes("the agent's file in the drive", () => drive.text(report), "from the agent")
    await chat.idle()
    expect(await drive.names(folder)).toEqual([name, report])
  }, 240_000)

  test("a file that changed on both sides while the line was down is there twice, on both sides", async () => {
    const { stack, laptop, chat, drive, here, at, names, write } = await open()
    const folder = crypto.randomUUID()
    const name = `${folder}/plan.md`
    await drive.put(name, "one")
    expect(await agentReads(chat, at(name))).toContain("one")

    const before = laptop.screen().length
    stack.publicLink.refuse(true)
    stack.publicLink.cut()
    const lost = await laptop.sees("○ Connection lost", before)
    await write(name, "mine")
    await drive.put(name, "theirs")
    stack.publicLink.refuse(false)
    await laptop.sees("● Connected", lost)
    await agentReads(chat, at(name))

    const other = await Wait.until("the version of the computer in the drive", 60_000, async () =>
      (await drive.names(folder)).find((each) => each !== name),
    )
    await becomes("the version of the drive on the computer", () => here(name), "theirs")
    expect(other).toMatch(/\/plan \(from .+\)\.md$/u)
    expect(await drive.text(other)).toBe("mine")
    expect(await drive.text(name)).toBe("theirs")
    expect(await here(other)).toBe("mine")
    const both = [name, other].toSorted()
    expect(await drive.names(folder)).toEqual(both)
    expect(await names(folder)).toEqual(both)
  }, 240_000)

  test("a line that breaks while the drive is copied loses no file and doubles none", async () => {
    const { stack, laptop, chat, drive, at, here, names, halfDone, write } = await open()
    const folder = crypto.randomUUID()
    const small = Array.from({ length: 200 }, (_, count) => `${folder}/small-${count}.txt`)
    const large = Array.from({ length: 30 }, (_, count) => `${folder}/large-${count}.txt`)
    const mine = Array.from({ length: 30 }, (_, count) => `${folder}/mine-${count}.txt`)
    const textOf = (name: string) => (large.includes(name) ? name.padEnd(256 * 1024, ".") : name)
    const theirs = [...small, ...large]
    await Promise.all(theirs.map((name) => drive.put(name, textOf(name))))
    const before = laptop.screen().length
    lane.storage?.shape({ bytesPerSecond: 512 * 1024 })
    const turn = await chat.turn([
      ModelProvider.tool("read", { path: at(small[0] ?? "") }),
      ModelProvider.text("copying the drive", { hold: true }),
    ])
    const isLarge = (name: string) => large.includes(name)
    await Wait.until("a large file on its way", 120_000, async () =>
      (await names(folder)).some(isLarge) && (await halfDone()).length > 0 ? true : undefined,
    )
    stack.publicLink.refuse(true)
    stack.publicLink.cut()
    const lost = await laptop.sees("○ Connection lost", before)
    expect((await names(folder)).length).toBeLessThan(theirs.length)
    await Promise.all(mine.map((name) => write(name, name)))
    lane.storage?.shape({})
    stack.publicLink.refuse(false)
    await laptop.sees("● Connected", lost)

    const all = [...theirs, ...mine].toSorted()
    await becomes("every file on the computer", () => names(folder), all)
    await becomes("every file in the drive", () => drive.names(folder), all)
    turn.release()
    await chat.idle()
    expect(await drive.names(folder)).toEqual(all)
    const wrong = async (read: (name: string) => Promise<string | undefined>) => {
      const found = await Promise.all(all.map(async (name) => ((await read(name)) === textOf(name) ? [] : [name])))
      return found.flat()
    }
    expect(await wrong(drive.text)).toEqual([])
    expect(await wrong(here)).toEqual([])
  }, 300_000)

  test("a space that loses the computer gets no link any more, and its copy goes from the computer", async () => {
    const { stack, laptop, chat, drive, at, here, names, write } = await open()
    const folder = crypto.randomUUID()
    const name = `${folder}/plan.md`
    await drive.put(name, "one")
    expect(await agentReads(chat, at(name))).toContain("one")
    const link = () =>
      stack.asBrain(`/host/sessions/${chat.id}/drive/links`, { direction: "download", kind: "space", path: name })
    expect(await link()).toMatchObject({ status: 200, body: { type: "link" } })

    await Laptop.share(stack, laptop.id, [])
    expect(await link()).toMatchObject({ status: 422, body: { _tag: "LinkRefusedError", reason: "notAllowed" } })
    const late = `${folder}/late.md`
    await write(late, "written after")
    // oxlint-disable-next-line ren/no-comments -- The computer learns at each connection which spaces can use it.
    stack.publicLink.cut()
    await becomes("the copy to go", () => names(folder), [late])
    expect(await here(late)).toBe("written after")
    expect(await drive.names(folder)).toEqual([name])
  }, 240_000)
})

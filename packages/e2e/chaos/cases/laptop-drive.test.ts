import { Drives } from "@ren/core/drives"
import { TestDrives } from "@ren/core/testing"
import { Space } from "@ren/schema/space"
import { TestLaptop } from "@ren/server/testing"
import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { Schema } from "effect"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import path from "node:path"
import { Laptop } from "../lib/laptop.js"
import { ProcessStack } from "../lib/process-stack.js"
import { ModelProvider } from "../lib/provider/model.js"
import { Wait } from "../lib/wait.js"

const lane: { stack?: ProcessStack.Instance; environment?: Awaited<ReturnType<typeof Laptop.environment>> } = {}

const current = () => {
  if (!lane.stack) throw new Error("the stack did not start")
  return lane.stack
}

beforeAll(async () => {
  lane.environment = await Laptop.environment()
  lane.stack = await ProcessStack.start({ env: lane.environment.env })
}, 180_000)

afterAll(async () => {
  await lane.stack?.dispose()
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
    names: async () => {
      const listed = await s3.list({ prefix, maxKeys: 1000 })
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
      names: async () => (await Array.fromAsync(new Bun.Glob("**/*").scan(folder))).toSorted(),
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

  test.todo("a file of the drive comes to the computer, the agent reads it, and what the agent writes there is saved", async () => {
    const { chat, drive, at, here } = await open()
    const secret = crypto.randomUUID()
    const name = `${secret}/colors.md`
    await drive.put(name, `the brand is ${secret}`)
    const read = await chat.turn([ModelProvider.tool("read", { path: at(name) }), ModelProvider.text("read")])
    await chat.idle()
    expect(read.calls.map((call) => call.toolResults).join("\n")).toContain(`the brand is ${secret}`)
    expect(await here(name)).toBe(`the brand is ${secret}`)

    const report = `${secret}/report.md`
    await chat.turn([
      ModelProvider.tool("write", { path: at(report), content: `from the agent ${secret}` }),
      ModelProvider.text("written"),
    ])
    await chat.idle()
    await becomes("the agent's file in the drive", () => drive.text(report), `from the agent ${secret}`)
  }, 240_000)

  test.todo("a file that changed on the computer and in the drive while the line was down is there twice, on both sides", async () => {
    const { stack, laptop, chat, drive, here, at, names, write } = await open()
    const folder = crypto.randomUUID()
    const name = `${folder}/plan.md`
    await drive.put(name, "one")
    await chat.turn([ModelProvider.tool("read", { path: at(name) }), ModelProvider.text("read")])
    await chat.idle()
    await becomes("the first version on the computer", () => here(name), "one")

    const before = laptop.screen().length
    stack.publicLink.refuse(true)
    stack.publicLink.cut()
    const lost = await laptop.sees("○ Connection lost", before)
    await write(name, "mine")
    await drive.put(name, "theirs")
    stack.publicLink.refuse(false)
    await laptop.sees("● Connected", lost)
    await chat.turn([ModelProvider.tool("read", { path: at(name) }), ModelProvider.text("read again")])
    await chat.idle()

    const own = async () =>
      (await drive.names()).filter((each) => /^plan \(from .+\)\.md$/u.test(each.slice(folder.length + 1)))
    await Wait.until("the version of the computer in the drive", 60_000, async () =>
      (await own()).length === 1 ? true : undefined,
    )
    const other = (await own())[0] ?? ""
    expect(await drive.text(other)).toBe("mine")
    expect(await drive.text(name)).toBe("theirs")
    await becomes("the version of the drive on the computer", () => here(name), "theirs")
    expect(await here(other)).toBe("mine")
    expect((await names()).filter((each) => each.startsWith(folder))).toEqual([name, other].toSorted())
  }, 240_000)

  test.todo("a line that breaks while the drive is copied loses no file and doubles none", async () => {
    const { stack, laptop, chat, drive, at, names, write } = await open()
    const folder = crypto.randomUUID()
    const theirs = Array.from({ length: 300 }, (_, count) => `${folder}/theirs-${count}.txt`)
    const mine = Array.from({ length: 30 }, (_, count) => `${folder}/mine-${count}.txt`)
    for (const name of theirs) await drive.put(name, name)
    const turn = await chat.turn([
      ModelProvider.tool("read", { path: at(theirs[0] ?? "") }),
      ModelProvider.text("copying", { hold: true }),
    ])
    const local = async () => (await names()).filter((each) => each.startsWith(folder))
    await Wait.until("the first files", 60_000, async () => ((await local()).length > 5 ? true : undefined))
    stack.publicLink.cut()
    expect((await local()).length).toBeLessThan(theirs.length)
    for (const name of mine) await write(name, name)
    await laptop.sees("○ Connection lost")
    const all = [...theirs, ...mine].toSorted()
    await becomes("every file on the computer", local, all)
    const saved = async () => (await drive.names()).filter((each) => each.startsWith(folder))
    await becomes("every file in the drive", saved, all)
    turn.release()
    await chat.idle()
    expect(await saved()).toEqual(all)
    expect(await Promise.all(all.map((name) => drive.text(name)))).toEqual(all)
  }, 300_000)

  test.todo("a space that loses the computer gets no link any more, and its copy goes from the computer", async () => {
    const { stack, laptop, chat, drive, at, here, names, write } = await open()
    const folder = crypto.randomUUID()
    const name = `${folder}/plan.md`
    await drive.put(name, "one")
    await chat.turn([ModelProvider.tool("read", { path: at(name) }), ModelProvider.text("read")])
    await chat.idle()
    await becomes("the file on the computer", () => here(name), "one")

    await Laptop.share(stack, laptop.id, [])
    await write(`${folder}/late.md`, "written after")
    await becomes("the copy to go", async () => (await names()).filter((each) => each.startsWith(folder)), [
      `${folder}/late.md`,
    ])
    expect(await here(`${folder}/late.md`)).toBe("written after")
    expect((await drive.names()).filter((each) => each.startsWith(folder))).toEqual([name])
  }, 240_000)
})

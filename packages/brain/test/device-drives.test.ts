import { expect, setDefaultTimeout } from "bun:test"
import { DriveStorage, TestDevice, TestHand, testEffect } from "@ren/executor/testing"
import { Machine } from "@ren/schema/machine"
import { Space } from "@ren/schema/space"
import { DateTime, Duration, Effect, Schedule } from "effect"
import { FetchHttpClient } from "effect/http"
import { mkdtemp, readFile, realpath } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { DriveCopy } from "@ren/hand-api/drive-copy"
import { TestGitHub } from "./lib/github.js"
import { ReferenceChat } from "./lib/reference-chat.js"
import { Shared } from "./lib/shared.js"
import type { StubModel } from "./lib/stub-model.js"

setDefaultTimeout(30_000)

const machineId = Machine.ID.create()
const workspace = await realpath(await mkdtemp(join(tmpdir(), "ren-laptop-")))
const stub = Shared.stub()
const it = testEffect(TestHand.layer({ machineId, workspace }))

const linksTo = (storage: DriveStorage.Interface, listsIn: Duration.Duration): DriveCopy.Ren => {
  const linkOf = (link: ReturnType<typeof storage.link>, saveAs?: string) => ({
    type: "link" as const,
    link: { url: link.url, headers: link.headers ?? {}, expiresAt: DateTime.makeUnsafe(0), ...(saveAs && { saveAs }) },
  })
  return {
    list: (input) =>
      Effect.sync(() => ({ files: input.kind === "space" ? storage.list() : [], next: null })).pipe(
        Effect.delay(listsIn),
      ),
    link: (input) =>
      Effect.sync(() => {
        if (input.direction === "download") return linkOf(storage.link(input.path))
        const given = storage.uploadLink(input.path, input.basedOn)
        return linkOf(given.link, given.saveAs)
      }),
    remove: (input) =>
      storage.remove(input.path)
        ? Effect.void
        : Effect.fail(new DriveCopy.NoLink({ message: `The drive has no file ${input.path}.`, isFinal: true })),
  }
}

const open = Effect.fnUntraced(function* (options: { readonly listsIn?: Duration.Duration }) {
  const storage = yield* DriveStorage.make
  const spaceId = Space.ID.create()
  const device = yield* TestDevice.serve({ root: join(workspace, ".ren", "drive") })
  const url = yield* device.joinedWith(yield* TestHand.url)
  const start = () =>
    Effect.flatMap(TestGitHub.make({ repo: `docs-${crypto.randomUUID().slice(0, 8)}` }), (github) =>
      ReferenceChat.open(
        { url, machineId, directoryOf: (sessionId) => join(workspace, sessionId) },
        github,
        {},
        undefined,
        {
          device: {
            links: linksTo(storage, options.listsIn ?? Duration.zero),
            drives: {
              spaceId,
              drives: [
                { kind: "space", description: "The files of this space.", access: "write" },
                { kind: "org", description: "The files of the organization.", access: "read" },
              ],
            },
          },
        },
      ),
    )
  return { storage, start, folder: join(workspace, ".ren", "drive", spaceId) }
}, Effect.provide(FetchHttpClient.layer))

const result = (call: StubModel.Call) =>
  JSON.stringify(call.body.messages.findLast((message) => message.role === "tool")?.content ?? "")

const becomes = <A>(look: () => A, expected: A) =>
  Effect.sync(look).pipe(
    Effect.repeat({ until: (found) => found === expected, schedule: Schedule.spaced("20 millis") }),
    Effect.timeout("20 seconds"),
  )

it.live("a chat on a laptop reads a file of the drive, and what it writes there is saved", () =>
  Effect.gen(function* () {
    const drive = yield* open({})
    drive.storage.put("brand/colors.md", "the brand is blue")
    const chat = yield* drive.start()
    const read = yield* chat.tool("read", { path: join(drive.folder, "brand/colors.md") })
    expect(result(read)).toContain("the brand is blue")
    expect(read.system).toContain(`The drive of this space is the folder ${drive.folder}`)
    yield* chat.tool("write", { path: join(drive.folder, "report.md"), content: "from the agent" })
    yield* becomes(() => drive.storage.text("report.md"), "from the agent")
  }),
)

it.live("two reads at the start of a turn both wait for the names of the drive, and both get their file", () =>
  Effect.gen(function* () {
    const drive = yield* open({ listsIn: Duration.millis(500) })
    drive.storage.put("brand/colors.md", "the brand is blue")
    drive.storage.put("brand/fonts.md", "the font is Inter")
    const chat = yield* drive.start()
    const reads = ["brand/colors.md", "brand/fonts.md"].map((path) => ({
      name: "read",
      input: { path: join(drive.folder, path) },
    }))
    const call = yield* chat.turn(stub.script({ parallelTools: reads }))
    const said = JSON.stringify(call.body.messages.filter((message) => message.role === "tool"))
    expect(said).toContain("the brand is blue")
    expect(said).toContain("the font is Inter")
  }),
)

it.live("a file that somebody else changed too is shown under the name that it has in the drive", () =>
  Effect.gen(function* () {
    const drive = yield* open({})
    drive.storage.put("plan.md", "first")
    const chat = yield* drive.start()
    yield* chat.tool("read", { path: join(drive.folder, "plan.md") })
    drive.storage.put("plan.md", "theirs")
    yield* Effect.promise(() => Bun.write(join(drive.folder, "plan.md"), "mine"))
    const shown = yield* chat.tool("show_file", { path: join(drive.folder, "plan.md") })
    expect(result(shown)).toContain("plan (from Laptop).md")
    expect(drive.storage.text("plan (from Laptop).md")).toBe("mine")
  }),
)

it.live("a file that the drive did not take is not shown as if it were there", () =>
  Effect.gen(function* () {
    const drive = yield* open({})
    const chat = yield* drive.start()
    yield* chat.tool("write", { path: "chart.html", content: "<p>chart</p>" })
    drive.storage.faults.isDown = true
    expect(result(yield* chat.tool("show_file", { path: "chart.html" }))).toContain("could not be put in the space")
  }),
)

it.live("a file that the agent shows goes to the drive, and its card has the path there", () =>
  Effect.gen(function* () {
    const drive = yield* open({})
    const chat = yield* drive.start()
    yield* chat.tool("write", { path: "chart.html", content: "<p>chart</p>" })
    const shown = yield* chat.tool("show_file", { path: "chart.html" })
    const path = `chats/${chat.sessionId}/outputs/chart.html`
    expect(result(shown)).toContain(path)
    expect(drive.storage.text(path)).toBe("<p>chart</p>")
  }),
)

it.live("a file that a person attached is on the laptop before the agent starts", () =>
  Effect.gen(function* () {
    const drive = yield* open({})
    drive.storage.put("chats/one/uploads/msg_1/brief.md", "make it blue")
    const chat = yield* drive.start()
    const script = stub.script()
    yield* chat.prompt([{ path: "chats/one/uploads/msg_1/brief.md", name: "brief.md" }], `${script.marker} read it`)
    yield* Effect.promise(() => script.called(1))
    yield* chat.wait
    const file = join(chat.directory, "attachments/msg_1/brief.md")
    expect(yield* Effect.promise(() => readFile(file, "utf8"))).toBe("make it blue")
    expect(JSON.stringify(script.calls.at(0)?.body)).toContain(file)
  }),
)

it.live("only the tool of the agent deletes a file in the drive, and the organization's drive stays as it is", () =>
  Effect.gen(function* () {
    const drive = yield* open({})
    drive.storage.put("old.md", "old")
    drive.storage.put("kept.md", "kept")
    const chat = yield* drive.start()
    yield* chat.tool("read", { path: join(drive.folder, "kept.md") })
    yield* chat.tool("shell", { command: `rm ${join(drive.folder, "kept.md")}` })
    yield* chat.tool("drive_remove", { path: join(drive.folder, "old.md") })
    expect(drive.storage.paths()).toEqual(["kept.md"])
    const refused = yield* chat.tool("write", { path: join(`${drive.folder}-organization`, "a.md"), content: "a" })
    expect(result(refused)).toContain("read-only drive")
    expect(result(yield* chat.tool("drive_remove", { path: "chart.html" }))).toContain("not in the drive")
  }),
)

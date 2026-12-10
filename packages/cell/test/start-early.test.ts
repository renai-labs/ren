import { afterAll, expect, test } from "bun:test"
import { mkdir, mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Entrypoints } from "../machine/entrypoints.js"
import { MachineStart } from "../machine/start.js"

const work = await mkdtemp(join(tmpdir(), "ren-early-"))

afterAll(() => rm(work, { recursive: true, force: true }))

// oxlint-disable-next-line ren/no-comments -- A brain whose code loads, then waits for its variables as src/bun.ts does, and writes the one it was given.
const brain = `
const file = process.env.REN_WAIT_FILE
await Bun.write(file + ".waiting", String(process.pid))
const wait = async () => ((await Bun.file(file).exists()) ? Bun.file(file).json() : Bun.sleep(20).then(wait))
const variables = await wait()
await Bun.write(process.env.REN_HOME + "/served", variables.REN_BRAIN_ID)
`

test("a brain from the image's code starts before brain.env, waits, and serves with the variables it is handed", async () => {
  const home = await mkdtemp(join(work, "home-"))
  const tree = join(home, ".ren", "code", "brain", "tree-1")
  await mkdir(join(tree, "packages", "cell", "src"), { recursive: true })
  await Bun.write(join(tree, Entrypoints.brain), brain)
  await Bun.write(join(tree, ".ready"), "")
  const waiting = await MachineStart.early(home)
  expect(waiting?.tree).toBe("tree-1")
  expect(waiting?.child.exitCode).toBeNull()
  await Bun.write(waiting?.file ?? "", JSON.stringify({ REN_BRAIN_ID: "brn_waited" }))
  await waiting?.child.exited
  expect(await Bun.file(join(home, "served")).text()).toBe("brn_waited")
})

test("no brain waits when the image holds no ready brain code", async () => {
  const home = await mkdtemp(join(work, "home-"))
  await mkdir(join(home, ".ren", "code", "brain", "tree-1"), { recursive: true })
  expect(await MachineStart.early(home)).toBeUndefined()
})

test("brain.env is read as the shell reads it, quotes and line breaks included", async () => {
  const home = await mkdtemp(join(work, "home-"))
  await mkdir(join(home, ".ren"), { recursive: true })
  const quote = (value: string) => `'${value.replaceAll("'", `'"'"'`)}'`
  const values = {
    REN_BRAIN_ID: "brn_1",
    REN_BUNDLES: `[{"url":"https://x/y?a=1&b=2"}]`,
    ODD: "it's\nmulti line $HOME",
  }
  await Bun.write(
    join(home, ".ren", "brain.env"),
    `${Object.entries(values)
      .map((entry) => `${entry[0]}=${quote(entry[1])}`)
      .join("\n")}\n`,
  )
  expect(await MachineStart.variablesOf(home)).toEqual(values)
})

import { expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { WorkerDeploy } from "../cloudflare/worker-deploy.js"

const deploy = async (answers: ReadonlyArray<string>) => {
  const directory = await mkdtemp(join(tmpdir(), "ren-deploy-"))
  const count = join(directory, "count")
  const script = `n=$(($(cat ${count} 2>/dev/null || echo 0) + 1)); echo $n > ${count}; case $n in ${answers
    .map((answer, index) => `${index + 1}) ${answer};;`)
    .join(" ")} esac`
  const waits: Array<number> = []
  const code = await WorkerDeploy.deploy({
    command: ["sh", "-c", script],
    wait: (ms) => Promise.resolve(waits.push(ms)),
  })
  const tried = Number(await Bun.file(count).text())
  await rm(directory, { recursive: true })
  return { code, tried, waits: waits.length }
}

const refused = "echo 'Script startup exceeded CPU time limit. [code: 10021]' >&2; exit 1"

test("a start that Cloudflare refused is tried again, at most 5 times", async () => {
  expect(await deploy([refused, refused, "exit 0"])).toEqual({ code: 0, tried: 3, waits: 2 })
  expect(await deploy(Array.from({ length: 6 }, () => refused))).toEqual({ code: 1, tried: 5, waits: 4 })
})

test("another failure of the deploy ends it at once", async () => {
  expect(await deploy(["echo 'Authentication error [code: 10000]' >&2; exit 1"])).toEqual({
    code: 1,
    tried: 1,
    waits: 0,
  })
})

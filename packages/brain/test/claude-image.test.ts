import { expect, test } from "bun:test"
import { join } from "node:path"

const root = join(import.meta.dir, "../../..")

test("the image for claude has the program that bun.lock names for the SDK", async () => {
  const lock = await Bun.file(join(root, "bun.lock")).text()
  const found = /"@anthropic-ai\/claude-agent-sdk-linux-x64@([^"]+)".*"sha512-([^"]+)"\]/u.exec(lock)
  const dockerfile = await Bun.file(join(root, "packages/brain/cloudflare/claude/Dockerfile")).text()
  expect(dockerfile).toContain(`claude-agent-sdk-linux-x64-${found?.[1]}.tgz `)
  expect(dockerfile).toContain(`echo "${Buffer.from(found?.[2] ?? "", "base64").toString("hex")} `)
})

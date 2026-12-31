import { expect, test } from "bun:test"
import { PageScript } from "../script/lib/page-script.js"

test("the generated page script equals a fresh build", async () => {
  const generated = await Bun.file(new URL("../src/generated/page-script.ts", import.meta.url)).text()

  expect(generated === (await PageScript.build())).toBe(true)
})

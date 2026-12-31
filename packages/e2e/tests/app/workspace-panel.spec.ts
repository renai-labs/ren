import { expect, test, type Page } from "@playwright/test"
import { Session } from "@ren/schema/session"
import { SessionMessage } from "@ren/schema/session/message"
import { Schema } from "effect"
import { appOrigin, createOrganization, script, serverURL } from "../lib/servers.js"

const brainStart = 30_000

test.describe.configure({ timeout: 120_000 })

const highlight = 20_000

const showStepsInChat = (page: Page) =>
  page.addInitScript(() => localStorage.setItem("ren.chat.steps.v1", JSON.stringify("chat")))

const run = async (page: Page, command: string) => {
  const input = page.getByRole("complementary", { name: "Workspace" }).getByRole("textbox", { name: "Terminal" })
  await input.fill(command)
  await input.press("Enter")
}

const openTab = async (page: Page, label: string) => {
  const panel = page.getByRole("complementary", { name: "Workspace" })
  await panel.getByRole("button", { name: "New tab", exact: true }).click()
  await panel.getByRole("button", { name: label, exact: true }).click()
}

test("a shell row in the transcript opens to the full command, highlighted, above its output", async ({ page }) => {
  await showStepsInChat(page)
  await createOrganization(page.request, { name: "Grace Hopper" })
  await page.goto("/")
  const message = page.getByRole("main").getByRole("textbox", { name: "Message" })
  await message.fill("Say hi [stub:bash echo hi]")
  await message.press("Enter")
  await expect(page.getByText("stub reply")).toBeVisible({ timeout: brainStart })

  const transcript = page.getByRole("main")
  await transcript.getByRole("button", { name: /^Worked/ }).click()
  await transcript.getByRole("button", { name: /^Ran\b/ }).click()
  const command = transcript.locator("[data-slot=code-block-content]").filter({ hasText: "$ echo hi" })
  await expect(command).toBeVisible()
  await expect(command.locator("[data-slot=code-block-line-content] span[style]").first()).toBeVisible()
  await expect(transcript.locator("[data-slot=code-block-content]").filter({ hasText: /^hi/ })).toBeVisible()
  await page.screenshot({ path: test.info().outputPath("shell-command.png") })
})

test("a member runs commands in the chat's terminal, browses and opens its files, and reviews its repository's changes", async ({
  page,
}) => {
  await createOrganization(page.request, { name: "Grace Hopper" })
  await page.goto("/")
  const message = page.getByRole("main").getByRole("textbox", { name: "Message" })
  await message.fill("Set up the project")
  const first = page.waitForRequest(
    (request) => request.method() === "POST" && request.url() === `${serverURL}/sessions`,
  )
  await message.press("Enter")
  const model = Schema.decodeUnknownSync(Schema.Struct({ model: Schema.optional(Schema.Unknown) }))(
    (await first).postDataJSON(),
  ).model
  await expect(page.getByText("stub reply")).toBeVisible({ timeout: brainStart })

  await page.getByRole("button", { name: "Open panel", exact: true }).click()
  const panel = page.getByRole("complementary", { name: "Workspace" })
  await panel.getByRole("button", { name: "Terminal", exact: true }).click()
  await run(
    page,
    "mkdir -p src && printf 'export const answer = 42\\n' > src/answer.ts && printf 'export const question = 6 * 7 // wizard\\n' > question.ts && echo created",
  )
  await expect(panel.getByText("created", { exact: true })).toBeVisible()
  await run(page, "ls src; exit 3")
  await expect(panel.getByText("answer.ts", { exact: true })).toBeVisible()
  await page.screenshot({ path: test.info().outputPath("terminal.png") })

  await openTab(page, "Files")
  await panel.getByRole("treeitem", { name: "src", exact: true }).click()
  await panel.getByRole("treeitem", { name: "answer.ts", exact: true }).click()
  await expect(panel.getByText("export const answer = 42")).toBeVisible({ timeout: highlight })
  await page.screenshot({ path: test.info().outputPath("files.png") })

  await panel.getByRole("treeitem", { name: "answer.ts", exact: true }).dblclick()
  await panel.getByRole("treeitem", { name: "question.ts", exact: true }).dblclick()
  await expect(panel.getByRole("tab", { name: "answer.ts" })).toBeVisible()
  await expect(panel.getByRole("tab", { name: "question.ts" })).toBeVisible()
  await panel.getByRole("button", { name: "Close answer.ts" }).click()
  await expect(panel.getByRole("tab", { name: "answer.ts" })).toHaveCount(0)
  await panel.getByText("export const question").click()
  await page.keyboard.press("ControlOrMeta+f")
  await panel.getByRole("searchbox", { name: "Find in file" }).fill("wizard")
  await expect(panel.getByText("1/1", { exact: true })).toBeVisible()
  await panel.getByRole("button", { name: "Close find" }).click()
  await panel.getByRole("button", { name: "Wrap lines" }).click()
  await expect(panel.getByRole("button", { name: "Wrap lines" })).toHaveAttribute("aria-pressed", "true")
  await page.reload()
  await expect(panel.getByRole("tab", { name: "question.ts", selected: true })).toBeVisible()
  await expect(panel.getByRole("button", { name: "Wrap lines" })).toHaveAttribute("aria-pressed", "true")

  const repository = Session.ID.create()
  await panel.getByRole("tab", { name: "Terminal" }).click()
  await run(
    page,
    [
      `mkdir ../${repository} && cd ../${repository}`,
      "git init -q -b main && printf 'one\\n' > notes.md && git add .",
      "git -c user.email=ren@example.com -c user.name=Ren commit -qm first",
      "printf 'two\\n' > notes.md && printf 'new\\n' > todo.md && echo ready",
    ].join(" && "),
  )
  await expect(panel.getByText("ready", { exact: true })).toBeVisible()

  const spaces = Schema.decodeUnknownSync(Schema.Struct({ items: Schema.Array(Schema.Struct({ id: Schema.String })) }))(
    await (await page.request.get(`${serverURL}/spaces?page=1&pageSize=25`)).json(),
  )
  const created = await page.request.post(`${serverURL}/sessions`, {
    headers: { origin: appOrigin },
    data: {
      id: repository,
      spaceId: spaces.items[0]?.id,
      model,
      message: { id: SessionMessage.ID.create(), text: "Review the notes" },
    },
  })
  expect(created.ok()).toBe(true)
  await page.goto(`/sessions/${repository}`)
  await expect(page.getByText("stub reply")).toBeVisible({ timeout: brainStart })
  await page.getByRole("button", { name: "Open panel", exact: true }).click()
  await panel.getByRole("button", { name: "Changes", exact: true }).click()
  await expect(panel.getByRole("button", { name: "Repository", exact: true })).toBeVisible()
  await expect(panel.getByText("2 files", { exact: true })).toBeVisible()
  await expect(panel.getByText("main", { exact: true })).toBeVisible()
  await page.screenshot({ path: test.info().outputPath("changes.png") })
})

test("a member opens a file from its chip in the chat, and copies its path from the chip's menu", async ({ page }) => {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"])
  await showStepsInChat(page)
  await createOrganization(page.request, { name: "Grace Hopper" })
  const marker = await script(page.request, {
    tools: [{ name: "write", input: { path: "src/answer.ts", content: "export const answer = 42\n" } }],
  })
  await page.goto("/")
  const message = page.getByRole("main").getByRole("textbox", { name: "Message" })
  await message.fill(`Write the answer ${marker}`)
  await message.press("Enter")
  await expect(page.getByText("stub reply")).toBeVisible({ timeout: brainStart })

  const chat = page.getByRole("main")
  await chat.getByRole("button", { name: /^Worked for/ }).click()
  await chat
    .getByRole("button", { name: /answer\.ts/ })
    .first()
    .click()
  const chip = chat.getByRole("button", { name: "src/answer.ts", exact: true })
  const panel = page.getByRole("complementary", { name: "Workspace" })
  await chip.click()
  await expect(panel.getByRole("tab", { name: /^answer\.ts/ })).toHaveAttribute("aria-selected", "true")
  await expect(panel.getByText("export const answer = 42")).toBeVisible({ timeout: highlight })
  await expect(panel.getByRole("treeitem", { name: "answer.ts", exact: true })).toHaveAttribute("aria-selected", "true")

  await page.mouse.move(0, 0)
  await chip.hover()
  await expect(page.locator('[data-slot="tooltip-content"]')).toHaveText("src/answer.ts")
  await chip.click({ button: "right" })
  await page.getByRole("menuitem", { name: "Copy path" }).click()
  await expect(page.getByText("Path copied")).toBeVisible()
  expect(await page.evaluate("navigator.clipboard.readText()")).toBe("src/answer.ts")

  await chip.focus()
  await chip.press("Shift+F10")
  await expect(page.getByRole("menuitem", { name: "Open in Files" })).toBeVisible()
  await page.keyboard.press("Escape")
})

test("a member opens a nested folder, finds a file that is not loaded yet and drags a file onto the composer", async ({
  page,
}) => {
  await createOrganization(page.request, { name: "Katherine Johnson" })
  await page.goto("/")
  const message = page.getByRole("main").getByRole("textbox", { name: "Message" })
  await message.fill("Set up the project")
  await message.press("Enter")
  await expect(page.getByText("stub reply")).toBeVisible({ timeout: brainStart })

  await page.getByRole("button", { name: "Open panel", exact: true }).click()
  const panel = page.getByRole("complementary", { name: "Workspace" })
  await panel.getByRole("button", { name: "Terminal", exact: true }).click()
  await run(
    page,
    "mkdir -p packages/app/src packages/chat && printf 'one\\n' > packages/app/src/deep.ts && printf 'two\\n' > packages/chat/index.ts && printf 'hello\\n' > README.md && echo seeded",
  )
  await expect(panel.getByText("seeded", { exact: true })).toBeVisible()

  await openTab(page, "Files")
  await expect(panel.getByText("This folder is empty")).toBeHidden()
  await panel.getByRole("treeitem", { name: "packages", exact: true }).click()
  await panel.getByRole("treeitem", { name: "chat", exact: true }).click()
  await expect(panel.getByRole("treeitem", { name: "index.ts", exact: true })).toBeVisible()
  await expect(panel.getByRole("treeitem", { name: "deep.ts", exact: true })).toBeHidden()

  await panel.getByRole("button", { name: "Collapse all" }).click()
  await expect(panel.getByRole("treeitem", { name: "index.ts", exact: true })).toBeHidden()

  await panel.getByRole("button", { name: "Search files" }).click()
  const search = panel.getByRole("searchbox", { name: "Search files" })

  await expect(async () => {
    await search.fill("")
    await search.fill("deep")
    await expect(panel.getByRole("treeitem", { name: "deep.ts", exact: true })).toBeVisible({ timeout: 2_000 })
  }).toPass({ timeout: 60_000 })
  await panel.getByRole("treeitem", { name: "deep.ts", exact: true }).click()
  await expect(panel.getByText("one", { exact: true })).toBeVisible()
  await page.screenshot({ path: test.info().outputPath("search.png") })

  await search.fill("")
  await panel.getByRole("treeitem", { name: "README.md", exact: true }).click({ button: "right" })
  await expect(panel.getByRole("menuitem")).toHaveText(["Open", "Copy path", "Mention in prompt", "Reveal in terminal"])
  await page.screenshot({ path: test.info().outputPath("menu.png") })
  await panel.getByRole("menuitem", { name: "Mention in prompt" }).click()
  await expect(message).toHaveValue("@  README.md ")

  await message.fill("")
  const uploads: Array<string> = []
  page.on("request", (request) => {
    if (request.method() === "POST" && request.url().includes("/drive")) uploads.push(request.url())
  })
  await panel.getByRole("button", { name: "Collapse all" }).click()
  await panel.getByRole("treeitem", { name: "packages", exact: true }).click()
  await panel.getByRole("treeitem", { name: "chat", exact: true }).click()
  await panel.getByRole("treeitem", { name: "index.ts", exact: true }).dragTo(message)
  await expect(message).toHaveValue("@  packages/chat/index.ts ")
  await expect(page.getByText("Drop files to attach")).toBeHidden()
  await page.screenshot({ path: test.info().outputPath("drop.png") })
  expect(uploads).toEqual([])
})

test("a member keeps, orders and reopens tabs, and expands the workspace without losing a draft", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await createOrganization(page.request, { name: "Grace Hopper" })
  const names = ["a.ts", "b.ts", "c.ts", "d.ts", "e.ts"]
  const marker = await script(page.request, {
    tools: names.map((name) => ({ name: "write", input: { path: name, content: `export const from = "${name}"\n` } })),
  })
  await page.goto("/")
  const message = page.getByRole("main").getByRole("textbox", { name: "Message" })
  await message.fill(`Write five files ${marker}`)
  await message.press("Enter")
  await expect(page.getByText("stub reply")).toBeVisible({ timeout: brainStart })
  await message.fill("An unsent draft")

  const panel = page.getByRole("complementary", { name: "Workspace" })
  const tabs = panel.getByRole("tablist", { name: "Workspace tabs" }).getByRole("tab")
  const file = (name: string) => panel.getByRole("treeitem", { name, exact: true })
  await page.getByRole("button", { name: "Open panel", exact: true }).click()
  await panel.getByRole("button", { name: "Files", exact: true }).click()
  for (const name of names) {
    await file(name).click()
    await expect(tabs).toHaveText([`${name}, temporary`])
  }
  await expect(panel.getByText('export const from = "e.ts"')).toBeVisible({ timeout: highlight })

  await tabs.first().dblclick()
  await expect(tabs).toHaveText(["e.ts"])
  await file("a.ts").dblclick()
  await file("b.ts").click()
  await expect(tabs).toHaveText(["e.ts", "a.ts", "b.ts, temporary"])
  await file("e.ts").click()
  await expect(tabs).toHaveCount(3)
  await expect(panel.getByRole("tab", { name: "e.ts", selected: true })).toBeVisible()

  await panel.getByRole("tab", { name: "a.ts" }).click({ button: "right" })
  await page.getByRole("menuitem", { name: "Move left" }).click()
  await expect(tabs).toHaveText(["a.ts", "e.ts", "b.ts, temporary"])
  await tabs.nth(1).dragTo(tabs.nth(0))
  await expect(tabs).toHaveText(["e.ts", "a.ts", "b.ts, temporary"])

  await panel.getByRole("tab", { name: "a.ts" }).click({ button: "right" })
  await page.screenshot({ path: test.info().outputPath("tab-menu.png") })
  await page.getByRole("menuitem", { name: "Close others" }).click()
  await expect(tabs).toHaveText(["a.ts"])
  await tabs.first().press("Shift+F10")
  await page.getByRole("menuitem", { name: "Reopen closed tab" }).click()
  await tabs.first().press("Shift+F10")
  await page.getByRole("menuitem", { name: "Reopen closed tab" }).click()
  await expect(tabs).toHaveText(["e.ts", "a.ts", "b.ts"])

  await panel.getByRole("tab", { name: "a.ts" }).click()
  await page.reload()
  await expect(tabs).toHaveText(["e.ts", "a.ts", "b.ts"])
  await expect(panel.getByRole("tab", { name: "a.ts", selected: true })).toBeVisible()
  await expect(panel.getByText('export const from = "a.ts"')).toBeVisible({ timeout: highlight })
  await expect(message).toHaveValue("An unsent draft")

  const sidebar = page.locator('[data-slot="sidebar"]')
  const width = (await panel.boundingBox())?.width ?? 0
  await panel.getByRole("button", { name: "Expand workspace" }).click()
  await expect(message).toBeHidden()
  await expect(sidebar).toBeHidden()
  await expect.poll(async () => (await panel.boundingBox())?.width ?? 0).toBeGreaterThan(1300)
  await page.screenshot({ path: test.info().outputPath("expanded.png") })

  await panel.getByRole("button", { name: /^Chat/ }).click()
  await expect(message).toBeVisible()
  await expect(message).toHaveValue("An unsent draft")
  expect((await message.boundingBox())?.x ?? 0).toBeLessThan((await panel.boundingBox())?.x ?? 0)
  await message.fill("A longer unsent draft")
  await page.screenshot({ path: test.info().outputPath("docked.png") })

  await panel.getByRole("button", { name: "Restore layout" }).click()
  await expect(sidebar).toBeVisible()
  await expect(message).toHaveValue("A longer unsent draft")
  await expect(panel.getByRole("tab", { name: "a.ts", selected: true })).toBeVisible()
  await expect.poll(async () => (await panel.boundingBox())?.width ?? 0).toBeCloseTo(width, 0)

  await panel.getByRole("button", { name: "Expand workspace" }).click()
  await panel.getByRole("tab", { name: "a.ts" }).press("Escape")
  await expect(sidebar).toBeVisible()
  await expect(message).toHaveValue("A longer unsent draft")
})

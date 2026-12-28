import { expect, test } from "@playwright/test"
import { Ren } from "@ren/client"
import { Schema } from "effect"
import { createOrganization, mailboxURL, script, serverURL } from "../lib/servers.js"

const brainStart = 30_000

test.describe.configure({ timeout: 120_000 })

test("a member hands a chat to another agent and back, and a busy chat or a task's chat keeps its agent", async ({
  page,
}) => {
  await createOrganization(page.request, { name: "Grace Hopper" })
  const cookie = (await page.request.storageState()).cookies.map((entry) => `${entry.name}=${entry.value}`).join("; ")
  const ren = Ren.make({ baseUrl: serverURL, headers: { cookie } })
  const spaceId = (await ren.space.list({ page: 1, pageSize: 25 })).items[0]?.id ?? ""
  const expert = await ren.agent.create({
    ownerSpaceId: spaceId,
    name: "expert",
    isSubagent: false,
    settings: { model: { endpointId: "ren", modelId: "stub/stub-model" } },
  })
  const agentOf = async (id: string) => (await ren.session.get({ idOrSlug: id })).agentId
  const message = page.getByRole("textbox", { name: "Message" })
  const send = async (text: string, reply: string) => {
    const marker = await script(page.request, { reply })
    await message.pressSequentially(`${text} ${marker}`)
    await expect(page.getByRole("button", { name: "Send", exact: true })).toBeEnabled()
    await message.press("Enter")
    await expect(page.getByText(reply, { exact: true })).toBeVisible({ timeout: brainStart })
  }

  await page.goto(`/?spaceId=${spaceId}`)
  await expect(page.getByRole("button", { name: "Choose model, Stub" })).toBeVisible()
  await send("Hello", "Ren greets you")
  await expect(page).toHaveURL(/\/sessions\/ses_\w+$/)
  const chat = new URL(page.url()).pathname.split("/").at(-1) ?? ""
  expect(await agentOf(chat)).toBeNull()

  await message.pressSequentially("Ask @exp")
  await page.getByRole("listbox", { name: "Mentions" }).getByRole("option", { name: "expert" }).click()
  await send("to review", "The expert reviews")
  expect(await agentOf(chat)).toBe(expert.id)
  await expect(page.getByText("Agent changed")).toHaveCount(1)

  await send("Do not ping @ren yet", "The expert goes on")
  expect(await agentOf(chat)).toBe(expert.id)

  const held = await page.request.post(`${mailboxURL}/hold`)
  const marker = Schema.decodeUnknownSync(Schema.Struct({ marker: Schema.String }))(await held.json()).marker
  await message.fill(`Work on it ${marker}`)
  await message.press("Enter")
  await expect(page.getByRole("button", { name: "Stop" })).toBeVisible({ timeout: brainStart })
  await message.fill("@ren take over")
  await message.press("Enter")
  await expect(page.getByText("This chat is still working.", { exact: false })).toBeVisible()
  await expect(message).toHaveValue("@ren take over")
  expect(await agentOf(chat)).toBe(expert.id)

  await message.fill("")
  await expect(page.getByRole("button", { name: "Stop" })).toBeVisible()
  await page.request.post(`${mailboxURL}/release?marker=${marker}`)
  await expect(page.getByRole("button", { name: "Stop" })).toBeHidden({ timeout: brainStart })
  await send("@ren wrap up", "Ren wraps up")
  expect(await agentOf(chat)).toBeNull()
  await expect(page.getByText("Agent changed")).toHaveCount(2)

  const task = await ren.task.create({ spaceId, title: "Check the report", agentId: expert.id })
  const started = await ren.task.start({ id: task.id, mode: "new" })
  const taskChat = started.session?.id ?? ""
  await page.goto(`/sessions/${taskChat}`)
  await expect(page.getByText("stub reply")).toBeVisible({ timeout: brainStart })
  await send("@ren how is it going", "The expert is on it")
  expect(await agentOf(taskChat)).toBe(expert.id)
})

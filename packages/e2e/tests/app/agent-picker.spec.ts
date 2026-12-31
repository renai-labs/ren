import { expect, test } from "@playwright/test"
import { Ren } from "@ren/client"
import { createOrganization, mailboxURL, script, serverURL } from "../lib/servers.js"
import { Schema } from "effect"

const brainStart = 30_000

const listRead = 45_000

test.describe.configure({ timeout: 180_000 })

test("a member picks who answers a chat, each agent brings its model back, a running turn goes on as the new agent, and a task's chat keeps its own", async ({
  page,
}) => {
  await createOrganization(page.request, { name: "Grace Hopper" })
  const cookie = (await page.request.storageState()).cookies.map((entry) => `${entry.name}=${entry.value}`).join("; ")
  const ren = Ren.make({ baseUrl: serverURL, headers: { cookie } })
  const spaceId = (await ren.space.list({ page: 1, pageSize: 25 })).items[0]?.id ?? ""
  const main = page.getByRole("main")
  const agent = main.getByRole("button", { name: /^Choose agent/u })
  const model = main.getByRole("button", { name: /^Choose model/u })
  const message = main.getByRole("textbox", { name: "Message" })
  const messages = page.getByRole("region", { name: "Messages" })
  const pick = async (name: string) => {
    await agent.click()
    await page.getByRole("menuitemradio", { name, exact: true }).click()
  }
  const send = async (reply: string) => {
    await message.fill(`Go on ${await script(page.request, { reply })}`)
    await message.press("Enter")
    await expect(page.getByText(reply, { exact: true })).toBeVisible({ timeout: brainStart })
  }

  await page.goto(`/?spaceId=${spaceId}`)
  await expect(async () => {
    await page.reload()
    await expect(model).toHaveAccessibleName("Choose model, Stub", { timeout: 2_000 })
  }).toPass({ timeout: listRead })
  await expect(agent).toHaveCount(0)

  const expert = await ren.agent.create({
    ownerSpaceId: spaceId,
    name: "expert",
    isSubagent: false,
    settings: { model: { endpointId: "ren", modelId: "stub/stub-other" } },
  })
  const agentOf = async (id: string) => (await ren.session.get({ idOrSlug: id })).agentId
  await page.reload()
  await expect(agent).toHaveAccessibleName("Choose agent, Ren")
  await pick("expert")
  await expect(model).toHaveAccessibleName("Choose model, Stub Other")
  await page.keyboard.press("ControlOrMeta+.")
  await expect(agent).toHaveAccessibleName("Choose agent, Ren")
  await expect(model).toHaveAccessibleName("Choose model, Stub")
  await pick("expert")
  await send("The expert greets you")
  await expect(page).toHaveURL(/\/sessions\/ses_\w+$/u)
  const chat = new URL(page.url()).pathname.split("/").at(-1) ?? ""
  expect(await agentOf(chat)).toBe(expert.id)
  await expect(agent).toHaveAccessibleName("Choose agent, expert")
  await expect(model).toHaveAccessibleName("Choose model, Stub Other")

  await pick("Ren")
  await expect(model).toHaveAccessibleName("Choose model, Stub")
  expect(await agentOf(chat)).toBe(expert.id)
  await send("Ren takes over")
  expect(await agentOf(chat)).toBeNull()
  await expect(messages.getByText("Ren", { exact: true })).toBeVisible()
  await page.reload()
  await expect(agent).toHaveAccessibleName("Choose agent, Ren")
  await pick("expert")
  await expect(model).toHaveAccessibleName("Choose model, Stub Other")
  await pick("Ren")

  const held = await page.request.post(`${mailboxURL}/hold`)
  const marker = Schema.decodeUnknownSync(Schema.Struct({ marker: Schema.String }))(await held.json()).marker
  await message.fill(`Work on it ${marker}`)
  await message.press("Enter")
  await expect(page.getByRole("button", { name: "Stop" })).toBeVisible({ timeout: brainStart })
  await pick("expert")
  await message.fill("Queue this")
  await message.press("Enter")
  await expect(page.getByText("Queue this")).toBeVisible()
  await expect(agent).toHaveAccessibleName("Choose agent, expert")
  expect(await agentOf(chat)).toBeNull()
  await message.fill("Now you")
  await message.press("ControlOrMeta+Enter")
  await expect(messages.getByText("expert", { exact: true })).toBeVisible()
  expect(await agentOf(chat)).toBe(expert.id)
  await page.request.post(`${mailboxURL}/release?marker=${marker}`)
  await expect(page.getByRole("button", { name: "Stop" })).toBeHidden({ timeout: brainStart })

  const task = await ren.task.create({ spaceId, title: "Check the report", agentId: expert.id })
  const started = await ren.task.start({ id: task.id, mode: "new" })
  await page.goto(`/sessions/${started.session?.id ?? ""}`)
  await expect(page.getByText("stub reply")).toBeVisible({ timeout: brainStart })
  await expect(agent).toHaveAccessibleName("Choose agent, expert")
  await expect(agent).toBeDisabled()
})

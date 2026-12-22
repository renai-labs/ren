import { expect, test } from "@playwright/test"
import { ports } from "../lib/env.js"
import { client, createOrganization, mailboxURL } from "../lib/servers.js"

const brainStart = 30_000

const listRead = 45_000

const controlURL = `http://127.0.0.1:${ports.mailbox}/models`

const entry = (providerKey: string, modelKey: string, name: string) => ({
  id: `${providerKey}/${modelKey}`,
  type: "chat",
  protocol: "openai-chat",
  name,
  limit: { context: 100_000, output: 4000 },
})

const defaults = [
  entry("stub", "stub-model", "Stub"),
  entry("stub", "stub-other", "Stub Other"),
  entry("anthropic", "stub-claude", "Stub Claude"),
]

test.describe.configure({ timeout: 180_000 })

test("U3: a new credit model shows the chat cost until the member switches to a subscription", async ({ page }) => {
  await createOrganization(page.request, { name: "Mary Jackson" })
  const org = (await (await client(page.request)).me.get()).organization?.id
  const access = async (credits: number) => {
    const data = { org, credits, providers: ["OpenAI"] }
    expect((await page.request.post(`${mailboxURL}/access`, { data })).status()).toBe(204)
  }
  await access(1_000_000)
  const data = [
    ...defaults,
    entry("ren", "stub-added", "Stub Added"),
    entry("ren", "second", "Second Model"),
    entry("seat", "openai/stub", "Stub Seat"),
    entry("seat", "anthropic/other", "Disconnected"),
  ]
  expect((await page.request.post(controlURL, { data })).status()).toBe(204)
  try {
    await page.goto("/")
    await expect(async () => {
      await page.reload()
      await page.getByRole("button", { name: /^Choose model,/ }).click({ timeout: 2_000 })
      await page.getByText("Stub Added", { exact: true }).click({ timeout: 2_000 })
    }).toPass({ timeout: listRead })
    const picker = page.getByRole("dialog", { name: "Choose model" })
    await page.getByRole("button", { name: "Choose model, Stub Added" }).click()
    await expect(picker.getByRole("heading", { level: 3 }).first()).toHaveText("OpenAI subscription")
    await expect(picker.getByText("Disconnected")).toHaveCount(0)
    await expect(picker.getByText("Stub Free", { exact: true })).toBeVisible()
    await page.keyboard.press("Escape")
    const message = page.getByRole("textbox", { name: "Message" })
    const send = page.getByRole("button", { name: "Send", exact: true })
    const warning = page.getByRole("dialog", { name: "Use Ren credits?" })
    await message.fill("Use the new model")
    await message.press("Enter")
    await expect(warning).toHaveAccessibleDescription(
      /Stub Added.*Ren credits at API\s+rates.*subscription won’t be used/,
    )
    await warning.getByRole("checkbox").check()
    await warning.getByRole("button", { name: "Cancel" }).click()
    await expect(message).toHaveValue("Use the new model")
    await send.click()
    await expect(warning.getByRole("checkbox")).not.toBeChecked()
    await warning.getByRole("button", { name: "Send with credits" }).click()
    await expect(page).toHaveURL(/\/sessions\/ses_\w+$/, { timeout: brainStart })
    await expect(page.getByText("stub reply")).toBeVisible({ timeout: brainStart })
    const context = page.getByRole("button", { name: /^Context .* used$/ })
    await expect(context).toContainText("$0.00")
    await context.click()
    await expect(page.getByText("Cost", { exact: true })).toBeVisible()
    await page.keyboard.press("Escape")
    await message.fill("Second message")
    await message.press("Enter")
    await warning.getByRole("checkbox").check()
    await warning.getByRole("button", { name: "Send with credits" }).click()
    await expect(page.getByText("stub reply", { exact: true })).toHaveCount(2, { timeout: brainStart })
    await page.reload()
    await message.fill("Third message")
    await send.click()
    await expect(page.getByText("stub reply", { exact: true })).toHaveCount(3, { timeout: brainStart })
    await access(0)
    await page.reload()
    await message.fill("Keep this draft")
    await send.click()
    const hint = page.getByRole("tooltip")
    for (const name of ["Stub Added", "Second Model"]) {
      const unavailable = picker.getByRole("button", { name, exact: true })
      await expect(unavailable).toBeDisabled()
      await unavailable.hover()
      await expect(hint).toHaveText(`Add Ren credits to use ${name}.`)
    }
    await picker.getByRole("heading", { name: "Ren credits" }).hover()
    await expect(hint).toBeHidden()
    await picker.getByText("Stub Seat", { exact: true }).click()
    await expect(message).toHaveValue("Keep this draft")
    await expect(page.getByRole("button", { name: "Choose model, Stub Seat" })).toBeVisible()
    await expect(context).toBeVisible()
    await expect(context).toHaveText("")
    await context.click()
    await expect(page.getByText("Context", { exact: true })).toBeVisible()
    await expect(page.getByText("Cost", { exact: true })).toHaveCount(0)
  } finally {
    await page.request.post(controlURL, { data: defaults })
  }
})

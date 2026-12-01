import { expect, test } from "@playwright/test"
import { createOrganization, serverURL } from "../lib/servers.js"

test.describe.configure({ timeout: 120_000 })

test("an owner imports memory through a draft, finishes it by sending, and hides onboarding", async ({ page }) => {
  await createOrganization(page.request, { name: "Grace Hopper" })
  await page.goto("/")
  const row = page.getByRole("link", { name: "Onboarding, 0 of 12 steps done" })
  await expect(row).toBeVisible()
  await row.click()

  await expect(page.getByRole("heading", { level: 1, name: "Onboarding" })).toBeVisible()
  await expect(page.getByText("Run an agent from a webhook")).toBeVisible()
  await expect(page.getByRole("button", { name: "Connect 3 apps" })).toHaveAccessibleDescription(/0 of 3/)
  await page.getByRole("button", { name: "Import memory" }).click()
  const dialog = page.getByRole("dialog", { name: "Import memory" })
  await dialog.getByRole("button", { name: "Add to memory" }).click()
  await expect(dialog.getByRole("textbox", { name: /Paste the results/ })).toHaveAccessibleDescription(
    /Paste the results from your other AI assistant first\./,
  )
  await dialog.getByRole("textbox", { name: /Paste the results/ }).fill("[2025-03-14] - Prefers short answers.")
  await dialog.getByRole("button", { name: "Add to memory" }).click()
  await expect(page).toHaveURL(/[?&]draft=memory\./)
  const draft = page.url()
  expect(draft).not.toContain("Prefers")
  const message = page.getByRole("main").getByRole("textbox", { name: "Message" })
  await expect(message).toHaveValue(/Prefers short answers\./)

  await page.goto("/settings/onboarding")
  await expect(page.getByRole("button", { name: "Import memory" })).toBeVisible()

  await page.goto(draft)
  await expect(message).toHaveValue(/Prefers short answers\./)
  const completed = page.waitForResponse((response) => response.url().endsWith("/onboarding/complete") && response.ok())
  await page.getByRole("button", { name: "Send", exact: true }).click()
  await completed
  await page.goto("/settings/onboarding")
  await expect(page.getByRole("button", { name: "Import memory" })).toBeHidden()
  await expect(page.getByRole("button", { name: /Completed/ })).toContainText("1")

  await page.goto("/")
  await expect(page.getByRole("link", { name: "Onboarding, 1 of 12 steps done" })).toBeVisible()
  expect(
    (await page.request.post(`${serverURL}/onboarding/dismiss`, { data: { checklist: "organization" } })).ok(),
  ).toBe(true)
  await page.reload()
  const progress = page.getByRole("link", { name: "Onboarding, 1 of 3 steps done" })
  await progress.hover()
  await page.getByRole("button", { name: "Hide onboarding" }).click()
  await expect(page.getByText("Onboarding hidden")).toBeVisible()
  await expect(progress).toBeHidden()
})

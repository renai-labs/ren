import { expect, test } from "@playwright/test"
import { Session } from "@ren/schema/session"
import { appOrigin, client, createOrganization, createSpace, createUser, hold, uniqueEmail } from "../lib/servers.js"

test("searches actions and settings from the sidebar and the keyboard", async ({ page }) => {
  await createUser(page.request, { name: "Ada Lovelace", email: uniqueEmail("search") })
  await page.goto("/")
  await expect(page.getByRole("combobox", { name: /Switch organization/ })).toContainText("Ada Lovelace")

  await page.keyboard.press("ControlOrMeta+k")
  const dialog = page.getByRole("dialog", { name: "Search" })
  const search = dialog.getByRole("combobox", { name: "Search" })
  await expect(search).toBeFocused()
  await expect(dialog.getByRole("option", { name: /Use Light Theme/ })).toBeVisible()
  await expect(dialog.getByRole("option", { name: /Members/ })).toBeVisible()

  await search.fill("zzz")
  await expect(dialog.getByText("No results.")).toBeVisible()
  await search.fill("appearance")
  await dialog.getByRole("option", { name: /Use Light Theme/ }).click()
  await expect(dialog).toBeHidden()
  await expect(page.locator("html")).toHaveClass(/light/)

  await page.getByRole("button", { name: "Search" }).click()
  await page.getByRole("combobox", { name: "Search" }).fill("prefer")
  await page.keyboard.press("Enter")
  await expect(page).toHaveURL(`${appOrigin}/settings/preferences`)

  await page.keyboard.press("ControlOrMeta+k")
  await expect(page.getByRole("dialog", { name: "Search" })).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(page.getByRole("dialog", { name: "Search" })).toBeHidden()
})

test("recent chats stay usable during a remote search", async ({ page }) => {
  await createOrganization(page.request, { name: "Ada Lovelace" })
  const spaceId = await createSpace(page.request, "Observatory")
  const ren = await client(page.request)
  await ren.session.create({ id: Session.ID.create(), spaceId })
  await page.goto("/")
  await page.getByRole("button", { name: "Search", exact: true }).click()
  const dialog = page.getByRole("dialog", { name: "Search" })
  const recent = dialog.getByRole("option").filter({ hasText: "Observatory" })
  await expect(recent).toContainText("New chat")
  const release = await hold(page, (url) => url.pathname === "/sessions" && url.searchParams.has("search"))
  const action = dialog.getByRole("option", { name: "Open tasks" })
  const search = dialog.getByRole("combobox", { name: "Search" })
  try {
    await expect(search).toBeFocused()
    await search.fill("absent")
    await expect(recent).toHaveCount(0)
    await search.fill("new chat")
    await expect(recent).toBeVisible()
    const sent = page.waitForRequest((request) => new URL(request.url()).searchParams.get("search") === "tasks")
    await search.fill("tasks")
    await sent
    const pending = await action.boundingBox()
    release()
    await expect(dialog.getByRole("status", { name: "Searching chats" })).toBeHidden()
    expect(await action.boundingBox()).toEqual(pending)
  } finally {
    release()
  }
})

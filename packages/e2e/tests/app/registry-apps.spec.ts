import { expect, test } from "@playwright/test"
import { client, createOrganization, hold } from "../lib/servers.js"

test.describe.configure({ timeout: 90_000 })

test("create an app without losing the draft or moving the dialog between Form and Spec", async ({ page }) => {
  await createOrganization(page.request, { name: "Ada Lovelace" })
  await page.goto("/apps?tab=organization")
  await page.getByRole("button", { name: "Create app", exact: true }).first().click()
  const editor = page.getByRole("dialog", { name: "Create app" })
  const server = editor.getByRole("textbox", { name: "MCP server URL or command" })
  await server.fill("echo calendar")
  const frame = await editor.boundingBox()
  const footer = editor.getByRole("combobox", { name: "Add to" })
  const position = await footer.boundingBox()
  await editor.getByRole("tab", { name: "Spec" }).click()
  await expect(editor.getByRole("textbox", { name: "App spec" })).toHaveValue(/calendar/)
  expect(await editor.boundingBox()).toEqual(frame)
  expect(await footer.boundingBox()).toEqual(position)
  await editor.getByRole("tab", { name: "Form" }).click()
  await expect(server).toHaveValue("echo calendar")
  await editor.getByRole("button", { name: "Continue" }).click()
  const name = editor.getByRole("textbox", { name: "Name", exact: true })
  const title = `Launch calendar ${crypto.randomUUID().slice(0, 8)}`
  await name.fill(title)
  await editor.getByRole("textbox", { name: "Description", exact: true }).fill("Read launch dates")
  await editor.getByRole("button", { name: "Back", exact: true }).click()
  await expect(server).toHaveValue("echo calendar")
  await editor.getByRole("button", { name: "Continue" }).click()
  await expect(name).toHaveValue(title)
  expect(await editor.boundingBox()).toEqual(frame)
  await editor.getByRole("button", { name: "Create app", exact: true }).click()
  await expect(editor).toBeHidden()
  await expect(page).toHaveURL(/\/apps\/[^/?]+/)
})

test("an app past the first 100 registry apps opens from Add apps, and its mention survives a reload and sends by slug", async ({
  page,
}) => {
  await createOrganization(page.request, { name: "Ada Lovelace" })
  await page.goto("/")
  const start = page.getByRole("main")

  await start.getByRole("button", { name: "Add apps" }).click()
  const adding = page.getByRole("dialog", { name: /^Add apps to / })
  await adding.getByLabel("Search apps").fill("Zeta")
  await adding.getByRole("button", { name: "Zeta Notes" }).click()
  const setup = page.getByRole("dialog", { name: /^Add Zeta Notes to / })
  await expect(setup.getByRole("textbox", { name: "Account name" })).toBeVisible()
  await page.keyboard.press("Escape")
  await page.keyboard.press("Escape")
  await expect(adding).toBeHidden()

  const message = start.getByRole("textbox", { name: "Message" })
  await message.pressSequentially("Ask @Zeta")
  await expect(page.getByRole("option", { name: /^Zeta Notes/ })).toBeVisible()
  await message.press("Enter")
  await expect(message).toHaveValue("Ask @  Zeta Notes ")

  await page.reload()
  await expect(message).toHaveValue("Ask @  Zeta Notes ")
  await start.getByRole("button", { name: "Send", exact: true }).click()
  await expect(page).toHaveURL(/\/sessions\/ses_\w+$/, { timeout: 30_000 })
  const sessionId = new URL(page.url()).pathname.split("/").at(-1) ?? ""
  const ren = await client(page.request)
  await expect.poll(async () => JSON.stringify(await ren.chat.messages({ id: sessionId }))).toContain("Ask @zz-notes")
})

test("Installed in Apps loads connected apps past the first 100 on scroll", async ({ page }) => {
  await createOrganization(page.request, { name: "Ada Lovelace" })
  const ren = await client(page.request)
  const pages = await Promise.all(
    [1, 2].map((page) => ren["app-registry"].list({ search: "Filler", page, pageSize: 100 })),
  )
  for (const app of pages.flatMap((page) => page.items).slice(0, 101))
    await ren["app-profile"].create({ appId: app.id, name: "Mine", slug: "mine", kind: "private" })

  await page.goto("/apps")
  await page.getByRole("tab", { name: "Installed" }).click()
  const installed = page.getByRole("list", { name: "Installed" })
  await expect(page.getByRole("heading", { name: /^Installed\s*101$/ })).toBeVisible()
  await installed.getByRole("listitem").last().scrollIntoViewIfNeeded()
  await expect(installed.getByRole("button", { name: "Filler 101", exact: true })).toBeVisible()
})

test("an app example offers setup, then opens an editable draft for a connected account", async ({ page }) => {
  await createOrganization(page.request, { name: "Ada Lovelace" })
  const ren = await client(page.request)
  const docs = await ren["app-registry"].get({ idOrSlug: "e2e-docs" })
  await page.goto(`/apps/${docs.id}`)
  const example = page.getByRole("button", { name: /stream a response/ })
  await example.click()
  await expect(page.getByRole("dialog", { name: "Add Docs to a space" })).toBeVisible()
  await page
    .getByRole("dialog")
    .getByRole("button", { name: /General Space/ })
    .click()
  await page.getByRole("button", { name: "Connect", exact: true }).click()
  await page.getByRole("button", { name: "Done", exact: true }).click()
  await expect(page.getByRole("textbox", { name: "Message" })).toHaveValue(/Docs Show me how to stream a response/)
})

test("Add to space offers an existing account even when the accounts load after the click", async ({ page }) => {
  await createOrganization(page.request, { name: "Ada Lovelace" })
  const ren = await client(page.request)
  const general = (await ren.space.list({ page: 1, pageSize: 50 })).items.at(0)?.id ?? ""
  await ren.space.create({ name: "Design" })
  const zeta = await ren["app-registry"].get({ idOrSlug: "zz-notes" })
  await ren["app-profile"].create({
    appId: zeta.id,
    name: "Team notes",
    slug: "team",
    kind: "shared",
    spaceIds: [general],
  })

  const release = await hold(page, (url) => url.pathname === "/app-profiles")
  await page.goto("/apps")
  await page.getByLabel("Search apps").fill("Zeta")
  await page.getByRole("button", { name: "Zeta Notes", exact: true }).click()
  await expect(page.getByRole("heading", { name: "Zeta Notes" })).toBeVisible()
  await page.getByRole("button", { name: "Add to space", exact: true }).click()
  await page.getByRole("menuitem", { name: "Design" }).click()
  release()
  const choose = page.getByRole("dialog", { name: "Add Zeta Notes to Design" })
  await expect(choose.getByText("Team notes")).toBeVisible()
  await expect(page.getByRole("dialog", { name: "New Zeta Notes account" })).toBeHidden()
})

for (const area of ["catalog", "Add apps"]) {
  test(`${area} search narrows loaded apps while the rest of the registry loads`, async ({ page }) => {
    await createOrganization(page.request, { name: "Ada Lovelace" })
    const catalog = area === "catalog"
    await page.goto(catalog ? "/apps" : "/")
    if (!catalog) await page.getByRole("button", { name: "Add apps" }).click()
    const target = page.getByRole(catalog ? "main" : "dialog")
    const search = target.getByLabel("Search apps")
    await expect(target.getByText("Filler 001", { exact: true })).toBeVisible()
    await search.fill("Zeta")
    const zeta = target.getByText("Zeta Notes", { exact: true })
    await expect(zeta).toBeVisible()
    const release = await hold(page, (url) => url.pathname === "/app-registry" && url.searchParams.has("search"))
    try {
      await search.fill("docs")
      await expect(zeta).toHaveCount(0)
      await expect(target.getByText("Docs", { exact: true })).toBeVisible()
    } finally {
      release()
    }
  })
}

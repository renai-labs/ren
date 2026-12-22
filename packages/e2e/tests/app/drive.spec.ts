import { expect, test } from "@playwright/test"
import { createOrganization, createSpace, hold, spaceNames } from "../lib/servers.js"

test("bulk delete only affects selected files and requires confirmation", async ({ page }) => {
  await createOrganization(page.request, { name: "Grace Hopper" })
  await page.goto("/drive")
  const files = page.getByRole("main")
  await expect(files.getByRole("button", { name: "Upload" })).toBeEnabled()
  for (const name of ["plan.md", "notes.md", "keep.md"]) {
    await files
      .locator("input[type=file]")
      .setInputFiles({ name, mimeType: "text/markdown", buffer: Buffer.from(name) })
    await expect(files.getByRole("link", { name })).toBeVisible()
  }
  await files.getByRole("checkbox", { name: "Select plan.md" }).check()
  await files.getByRole("checkbox", { name: "Select notes.md" }).check()
  const bar = page.getByRole("region", { name: "Selected files" })
  await bar.getByRole("button", { name: "Actions" }).click()
  await page.getByRole("menuitem", { name: "Delete" }).click()
  await page.getByRole("button", { name: "Cancel" }).click()
  await expect(bar).toContainText("2 selected")
  await bar.getByRole("button", { name: "Actions" }).click()
  await page.getByRole("menuitem", { name: "Delete" }).click()
  await page.getByRole("dialog").getByRole("button", { name: "Delete" }).click()
  await expect(files.getByRole("link", { name: /plan\.md|notes\.md/ })).toHaveCount(0)
  await expect(files.getByRole("link", { name: "keep.md" })).toBeVisible()
})

test("a member browses spaces and artifacts in Drive and opens a file full screen", async ({ page }) => {
  await createOrganization(page.request, { name: "Grace Hopper" })
  const space = (await spaceNames(page.request)).at(0) ?? ""
  await page.goto("/drive")
  const main = page.getByRole("main")
  await expect(main.getByRole("tab", { name: "Artifacts", exact: true })).toBeVisible()
  await expect(main.getByRole("link", { name: space, exact: true })).toBeVisible()
  await expect(main.getByText("No files yet.")).toHaveCount(0)
  const folder = main.getByRole("link", { name: space, exact: true })
  const position = await folder.boundingBox()

  await main
    .locator("input[type=file]")
    .setInputFiles({ name: "plan.md", mimeType: "text/markdown", buffer: Buffer.from("# Ship on friday") })
  const plan = main.getByRole("link", { name: "plan.md", exact: true })
  await expect(plan).toBeVisible()
  expect(await folder.boundingBox()).toEqual(position)
  await page.screenshot({ path: test.info().outputPath("drive.png") })

  await plan.click()
  const viewer = page.getByRole("dialog", { name: "plan.md" })
  await expect(viewer.getByText("# Ship on friday")).toBeVisible()
  await expect(page).toHaveURL(/file=plan\.md/u)
  await page.screenshot({ path: test.info().outputPath("viewer.png") })
  await page.keyboard.press("Escape")
  await expect(viewer).toHaveCount(0)
  await expect(page).not.toHaveURL(/file=/u)

  await main.getByRole("link", { name: space, exact: true }).click()
  await expect(main.getByRole("navigation", { name: "breadcrumb" })).toContainText(`Drive${space}`)
  await expect(main.getByRole("button", { name: "Upload" })).toBeEnabled()
  await main.getByRole("tab", { name: "Artifacts", exact: true }).click()
  await expect(page).toHaveURL(/\/drive\/artifacts\?space=/u)
  await expect(main.getByRole("tab", { name: "Artifacts", selected: true })).toBeVisible()
  await expect(main.getByRole("navigation", { name: "breadcrumb" })).toContainText(`Drive${space}`)
  await expect(main.getByText("No artifacts yet")).toBeVisible()
  await main.getByRole("link", { name: "Drive", exact: true }).click()

  await main.getByRole("tab", { name: "Artifacts", exact: true }).click()
  await expect(page).toHaveURL(/\/drive\/artifacts$/u)
  await expect(main.getByText("No artifacts yet")).toBeVisible()
  await main.getByRole("tab", { name: "Files", exact: true }).click()

  await main.getByRole("button", { name: "plan.md actions" }).click()
  await page.getByRole("menuitem", { name: "Delete" }).click()
  await page.getByRole("dialog").getByRole("button", { name: "Delete" }).click()
  await expect(plan).toHaveCount(0)
})

test("a space’s Drive switches between artifacts and files and opens a file full screen", async ({ page }) => {
  await createOrganization(page.request, { name: "Grace Hopper" })
  const spaceId = await createSpace(page.request, "Launch")
  await page.goto(`/spaces/${spaceId}/drive`)
  const main = page.getByRole("main")
  await expect(main.getByRole("tab", { name: "Artifacts", exact: true })).toBeVisible()
  await expect(main.getByRole("button", { name: "Upload" })).toBeEnabled()

  await main
    .locator("input[type=file]")
    .setInputFiles({ name: "brief.md", mimeType: "text/markdown", buffer: Buffer.from("# Launch brief") })
  await main.getByRole("link", { name: "brief.md", exact: true }).click()
  await expect(page).toHaveURL(new RegExp(`/spaces/${spaceId}/drive\\?file=brief\\.md`, "u"))
  await expect(page.getByRole("dialog", { name: "brief.md" }).getByText("# Launch brief")).toBeVisible()
  await page.keyboard.press("Escape")

  await main.getByRole("tab", { name: "Artifacts", exact: true }).click()
  await expect(page).toHaveURL(new RegExp(`/spaces/${spaceId}/drive/artifacts$`, "u"))
  await expect(main.getByText("No artifacts yet")).toBeVisible()
  await main.getByRole("tab", { name: "Files", exact: true }).click()
  await expect(main.getByRole("link", { name: "brief.md", exact: true })).toBeVisible()
  await page.screenshot({ path: test.info().outputPath("space-drive.png") })
})

test("Drive search stays put as the folder grants upload access", async ({ page }) => {
  await createOrganization(page.request, { name: "Grace Hopper" })
  const release = await hold(page, (url) => url.pathname === "/files")
  try {
    await page.goto("/drive")
    const search = page.getByRole("searchbox", { name: "Search Drive" })
    const upload = page.getByRole("button", { name: "Upload", exact: true })
    await expect(search).toBeEditable()
    await expect(upload).toBeDisabled()
    const position = await search.boundingBox()
    release()
    await expect(upload).toBeEnabled()
    expect(await search.boundingBox()).toEqual(position)
    await search.fill("unlisted")
    await expect(page.getByText("Nothing matches “unlisted”")).toBeVisible()
    await search.fill("general")
    await expect(page.getByRole("main").getByRole("link", { name: "General Space" })).toBeVisible()
    await expect(page.getByText(/^Nothing matches/)).toBeHidden()
  } finally {
    release()
  }
})

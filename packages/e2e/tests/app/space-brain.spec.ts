import { expect, test } from "@playwright/test"
import { Session } from "@ren/schema/session"
import { createOrganization } from "../lib/servers.js"

test.describe.configure({ timeout: 120_000 })

test("a change of the brain names the chats it stops, asks for a machine, and shows its step until it ends", async ({
  page,
}) => {
  await createOrganization(page.request, { name: "Grace Hopper" })
  const withFiles = [Session.ID.create(), Session.ID.create()]
  const ren = { sent: undefined as unknown, step: "none" as "none" | "running" | "done" }
  await page.route("**/brain-providers", async (route) => {
    const response = await route.fetch()
    const own = await response.json()
    await route.fulfill({
      response,
      json: [...own, { ...own[0], id: "cloudflare", title: "Cloudflare", canColocate: false, brain: "NeedsHand" }],
    })
  })
  await page.route("**/spaces/*/hands", async (route) => {
    const response = await route.fetch()
    const standard = {
      hand: { placement: "standard" },
      group: "cloud",
      name: "Ren cloud device",
      ownerName: null,
      isDefault: false,
      isOnline: true,
      offlineSince: null,
      sessionsPerMachine: null,
    }
    await route.fulfill({ response, json: [...(await response.json()), standard] })
  })
  await page.route("**/spaces/*/brain/preview", (route) =>
    route.fulfill({
      json: {
        working: 2,
        keepHand: 20,
        onOwnHand: 10,
        withoutHand: 0,
        archivedOnOwnHand: 1,
        withFiles,
        archivedWithFiles: 1,
      },
    }),
  )
  const changed = (space: { compute: object }) => {
    if (ren.step === "none") return space
    const isDone = ren.step === "done"
    return {
      ...space,
      ...(isDone && { brain: { provider: "cloudflare", machineTemplateId: null, environmentTemplateId: null } }),
      compute: {
        ...space.compute,
        brainChange: isDone ? null : { to: "cloudflare", step: "stop", startedAt: new Date().toISOString() },
      },
    }
  }
  await page.route(/\/spaces\/[^/?]+$/u, async (route) => {
    const response = await route.fetch()
    await route.fulfill({ response, json: changed(await response.json()) })
  })
  await page.route(/\/spaces\/[^/]+\/brain$/u, async (route) => {
    ren.sent = route.request().postDataJSON()
    ren.step = "running"
    const current = await route.fetch({
      method: "GET",
      url: route
        .request()
        .url()
        .replace(/\/brain$/u, ""),
      postData: "",
    })
    await route.fulfill({ json: changed(await current.json()) })
  })
  await page.goto("/")
  await page.getByRole("link", { name: "General Space" }).first().click()
  await expect(page).toHaveURL(/\/spaces\//)
  await page.goto(`${new URL(page.url()).pathname.replace(/\/$/, "")}/compute`)
  await page.getByRole("combobox", { name: "Runs on" }).click()
  await page.getByRole("option", { name: "Cloudflare" }).click()
  const dialog = page.getByRole("dialog", { name: "Run General Space on Cloudflare?" })
  await expect(dialog).toContainText("2 chats are working. They stop for a moment and go on.")
  await expect(dialog).toContainText("20 chats keep their machine and their files.")
  await expect(dialog).toContainText(
    "2 chats, 1 of them archived, have files on the brain’s machine. The switch deletes them.",
  )
  await expect(dialog.getByRole("combobox", { name: "Run commands on" })).toHaveText("Ren cloud device")
  await page.screenshot({ path: test.info().outputPath("change-brain.png"), animations: "disabled" })
  await dialog.getByRole("button", { name: "Delete files and switch" }).click()
  await expect(dialog).toBeHidden()
  await expect(page.getByText("Switching to Cloudflare")).toBeVisible()
  await expect(page.getByRole("combobox", { name: "Runs on" })).toBeDisabled()
  await page.screenshot({ path: test.info().outputPath("changing-brain.png"), animations: "disabled" })
  expect(ren.sent).toMatchObject({
    brain: { provider: "cloudflare", machineTemplateId: null },
    ownHandTo: { placement: "standard" },
    leaveFilesOf: withFiles,
  })
  ren.step = "done"
  await expect(page.getByText("Switching to Cloudflare")).toBeHidden({ timeout: 10_000 })
  await expect(page.getByRole("combobox", { name: "Runs on" })).toHaveText(/Cloudflare/u)
})

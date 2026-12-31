import { expect, test } from "@playwright/test"
import type { PreviewPlatform } from "@ren/schema/preview-platform"
import { createOrganization } from "../lib/servers.js"

const brainStart = 30_000

test.describe.configure({ timeout: 120_000 })
test.use({ contextOptions: { reducedMotion: "reduce" } })

const web: PreviewPlatform.Readiness = { platform: "web", state: "ready", detail: null, missing: [] }

const ios: PreviewPlatform.Readiness = {
  platform: "ios",
  state: "unsupported",
  detail: "The iOS Simulator runs only on a Mac.",
  missing: [],
}

const android = (
  state: PreviewPlatform.State,
  detail: string | null = null,
  missing: PreviewPlatform.Readiness["missing"] = [],
): PreviewPlatform.Readiness => ({ platform: "android", state, detail, missing })

test("a person sees what the device can preview, and asks Ren for the app on a platform", async ({ page }) => {
  // oxlint-disable-next-line ren/no-comments -- What a computer has differs on each one that runs this. The brain and the executor have their own tests.
  const device = { android: android("checking"), afterCheck: android("ready") }
  const headers = { "access-control-allow-origin": "*" }
  await page.route(/\/preview-platform$/u, (route) => route.fulfill({ headers, json: [web, ios, device.android] }))
  await page.route(/\/preview-platform\/check$/u, (route) => {
    device.android = device.afterCheck
    return route.fulfill({ headers, json: [web, ios, device.android] })
  })

  await createOrganization(page.request, { name: "Grace Hopper" })
  await page.goto("/")
  const main = page.getByRole("main")
  const message = main.getByRole("textbox", { name: "Message" })
  await message.fill("Build a shop")
  await message.press("Enter")
  await expect(page.getByText("stub reply")).toBeVisible({ timeout: brainStart })

  await page.getByRole("button", { name: "Open panel", exact: true }).click()
  const panel = page.getByRole("complementary", { name: "Workspace" })
  const group = panel.getByRole("group", { name: /^Previews on / })
  await expect(group.getByRole("option", { name: "Web Ready" })).toBeVisible()
  await expect(group.getByRole("option", { name: /^Android.*Checking…/u })).toBeVisible()

  await group.getByRole("option", { name: /^iOS/u }).click()
  await expect(group.getByText("The iOS Simulator runs only on a Mac.")).toBeVisible()
  await group.getByRole("button", { name: "Ask for another device" }).click()
  await expect(main.getByText(/^Show me the app on iOS\..*Which other device could\?/u)).toBeVisible()
  await expect(panel.getByRole("tab", { name: "iOS" })).toHaveAttribute("aria-selected", "true")
  await expect(panel.getByText("No app on iOS yet")).toBeVisible({ timeout: brainStart })

  await panel.getByRole("button", { name: "New tab" }).click()

  device.android = android("setupRequired", "Android Emulator is missing.", [
    { name: "Android Emulator", howTo: "Install the package `emulator` with sdkmanager." },
  ])
  await expect(group.getByText("Android Emulator is missing")).toBeVisible()
  await group.getByRole("button", { name: "Set up: Android" }).click()
  await expect(main.getByText(/^Show me the app on Android\..*wait for my yes\.$/u)).toBeVisible()

  device.android = android("unableToVerify", "The check timed out.")
  await page.reload()
  await panel.getByRole("button", { name: "New tab" }).click()
  await expect(group.getByText("The check timed out")).toBeVisible({ timeout: brainStart })
  await group.getByRole("button", { name: "Check again: Android" }).focus()
  await page.keyboard.press("Enter")
  await group.getByRole("option", { name: "Android Ready" }).click()
  await expect(main.getByText("Show me the app on Android.", { exact: true })).toBeVisible()

  await panel.getByRole("button", { name: "New tab" }).click()
  const search = panel.getByRole("combobox", { name: "Search workspace" })
  const sent = main.getByText(/^Show me the app /u)
  const before = await sent.count()
  for (const word of ["phone", "simulator", "emulator", "iOS", "Android"]) {
    await search.fill(word)
    const isBoth = word !== "iOS" && word !== "Android"
    await expect(group.getByRole("option", { name: /^New iOS simulator.*Unsupported/u })).toBeVisible({
      visible: isBoth || word === "iOS",
    })
    await expect(group.getByRole("option", { name: "New Android emulator Ready" })).toBeVisible({
      visible: isBoth || word === "Android",
    })
    await expect(group.getByRole("option", { name: /^Web/u })).toBeHidden()
  }
  await expect(sent).toHaveCount(before)
  await group.getByRole("option", { name: "New Android emulator Ready" }).click()
  await expect(main.getByText("Show me the app in a new Android emulator.", { exact: true })).toBeVisible()
})

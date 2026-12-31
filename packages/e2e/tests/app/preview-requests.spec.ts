import { expect, test, type Page } from "@playwright/test"
import type { PreviewRequest } from "@ren/schema/preview-request"
import { createOrganization, script } from "../lib/servers.js"

test.describe.configure({ timeout: 180_000 })
test.use({ contextOptions: { reducedMotion: "reduce" } })

const start = { timeout: 60_000 }

const messageBox = (page: Page) => page.getByRole("main").getByRole("textbox", { name: "Message" })

const askFor = async (page: Page, words: string, request: PreviewRequest.Input) => {
  const marker = await script(page.request, {
    tools: [
      {
        name: "execute",
        input: { code: `return await tools.ren.preview_request(${JSON.stringify({ request })})` },
      },
    ],
    reply: "I need you first.",
  })
  await messageBox(page).fill(`${marker} ${words}`)
  await messageBox(page).press("Enter")
}

test("a person answers what a platform needs, from the waiting tab and the hidden chat", async ({ page }) => {
  await createOrganization(page.request, { name: "Grace Hopper" })
  await page.goto("/")
  await askFor(page, "Open the shop on Android", {
    platform: "android",
    ask: "install",
    detail: "The Android SDK is already installed.",
    steps: [
      { name: "Android Emulator", detail: "Runs the phone on this device", by: "ren", sizeBytes: 350_000_000 },
      { name: "Android system image", detail: "The version of Android to run", by: "ren" },
      { name: "Android SDK license", detail: "You accept it when you install", by: "person" },
    ],
  })
  const install = page.getByRole("group", { name: /^Install Android tools on .+\?$/u })
  await expect(install.getByRole("listitem")).toHaveCount(3, start)
  await expect(install.getByText(/^About 3\d\d/u)).toHaveCount(1)
  await expect(page.getByText("I need you first.")).toBeVisible(start)

  const panel = page.getByRole("complementary", { name: "Workspace" })
  await expect(panel.getByRole("tab", { name: "Android" })).toHaveAttribute("aria-selected", "true")
  await expect(panel.getByText("Answer in chat to continue")).toBeVisible()

  await panel.getByRole("button", { name: "Expand workspace" }).click()
  await expect(messageBox(page)).toBeHidden()
  const chatButton = panel.getByRole("button", { name: /^Chat/u })
  await expect(chatButton).toHaveAccessibleName(/Ren is waiting for you/u)
  await panel.getByRole("button", { name: "Show in chat" }).click()
  await expect(install).toBeFocused()
  await expect(chatButton).toHaveAttribute("aria-pressed", "true")

  await install.getByRole("button", { name: "Use another device" }).click()
  await expect(page.getByText("Use another device for Android. Which ones could do it?")).toBeVisible()
  await expect(page.getByRole("group", { name: "Install Android tools?" }).getByText("Answered")).toBeVisible()
  await expect(panel.getByText("Answer in chat to continue")).toHaveCount(0)
  await expect(panel.getByText("No app on Android yet")).toBeVisible(start)

  await askFor(page, "List them", {
    platform: "android",
    ask: "device",
    devices: [
      { name: "Office PC", detail: "Shared by Sam", isOnline: true },
      { name: "Travel laptop", detail: "Yours", isOnline: false },
    ],
  })
  const devices = page.getByRole("group", { name: "Where should Android run?" })
  await expect(devices.getByText("Offline")).toBeVisible(start)
  await expect(panel.getByText("Choose a device in chat")).toBeVisible()
  await expect(devices.getByRole("button")).toHaveCount(1)
  await devices.getByRole("button", { name: "Review move to Office PC" }).click()
  await expect(page.getByText(/^I want to use Office PC for Android\..*wait for my yes\.$/u)).toBeVisible()
})

test("steps at the device keep waiting while the person goes on with other work", async ({ page }) => {
  await createOrganization(page.request, { name: "Grace Hopper" })
  await page.goto("/")
  await askFor(page, "Open it on an iPhone", {
    platform: "ios",
    ask: "manual",
    steps: [
      { name: "Install Xcode", detail: "Get it from the App Store. Open it once.", by: "person" },
      { name: "iOS simulator", detail: "Ren installs this after Xcode", by: "ren" },
    ],
  })
  const manual = page.getByRole("group", { name: /^Your steps for iOS/u })
  await expect(manual.getByRole("button", { name: "Check again" })).toBeVisible(start)
  await expect(page.getByText("I need you first.")).toBeVisible(start)

  await messageBox(page).fill("Also make the total bold")
  await messageBox(page).press("Enter")
  await expect(page.getByText("stub reply")).toBeVisible(start)
  await expect(manual.getByRole("button", { name: "Check again" })).toBeVisible()

  await page.reload()
  const panel = page.getByRole("complementary", { name: "Workspace" })
  await expect(panel.getByText("Finish the steps for iOS to continue")).toBeVisible(start)
  await manual.getByRole("button", { name: "Check again" }).click()
  await expect(page.getByText("I did the steps for iOS. Check it again and go on.")).toBeVisible()
  await expect(manual.getByText("Answered")).toBeVisible()
})

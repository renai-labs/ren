import { expect, test } from "@playwright/test"
import { createOrganization } from "../lib/servers.js"

const brainStart = 30_000

test.describe.configure({ timeout: 120_000 })

const device = (state: object) => ({
  hand: { placement: "colocated" },
  name: "Space device",
  folder: null,
  state,
  move: null,
  failedMove: null,
  checkpoint: null,
})

test("a failed device shows one line above the message box, also after a failed refresh, and Retry ends it", async ({
  page,
}) => {
  await createOrganization(page.request, { name: "Grace Hopper" })
  const ren = { retried: false, unreachable: false }
  await page.route("**/sessions/*/state", (route) =>
    ren.unreachable
      ? route.abort("connectionreset")
      : route.fulfill({
          json: device(
            ren.retried
              ? { status: "ready" }
              : {
                  status: "failed",
                  reason: "it failed 3 times in a row",
                  retryAt: new Date(Date.now() + 600_000).toISOString(),
                },
          ),
        }),
  )
  await page.route("**/sessions/*/hand/retry", (route) => {
    ren.retried = true
    return route.fulfill({ status: 204 })
  })
  await page.goto("/")
  const message = page.getByRole("main").getByRole("textbox", { name: "Message" })
  await message.fill("Plot the sales")
  await message.press("Enter")
  await expect(page.getByText("stub reply").first()).toBeVisible({ timeout: brainStart })
  const line = page.getByRole("alert").filter({ hasText: "The device didn’t start: it failed 3 times in a row." })
  await expect(line).toHaveCount(1)
  await expect(line).toContainText("The next command after")
  ren.unreachable = true
  await page.waitForEvent("requestfailed", { predicate: (request) => request.url().endsWith("/state") })
  await page.waitForEvent("requestfailed", { predicate: (request) => request.url().endsWith("/state") })
  await expect(line).toHaveCount(1)
  ren.unreachable = false
  await page.screenshot({ path: test.info().outputPath("device-failed.png") })
  await line.getByRole("button", { name: "Retry" }).click()
  await expect(line).toBeHidden()
  await expect(message).toBeEditable()
})

test("a chat whose space was shut down says so, and Retry starts it again", async ({ page }) => {
  await createOrganization(page.request, { name: "Grace Hopper" })
  await page.goto("/")
  const message = page.getByRole("main").getByRole("textbox", { name: "Message" })
  await message.fill("Plot the sales")
  await message.press("Enter")
  await expect(page.getByText("stub reply").first()).toBeVisible({ timeout: brainStart })
  const ren = { stopped: true }
  await page.route(/\/sessions\/[^/]+\/chat(\?.*)?$/u, (route) =>
    ren.stopped ? route.fulfill({ json: { status: "stopped" } }) : route.fallback(),
  )
  await page.route("**/sessions/*/chat/retry", (route) => {
    ren.stopped = false
    return route.fallback()
  })
  await page.reload()
  const line = page.getByRole("status").filter({ hasText: "This space was shut down." })
  await expect(line).toBeVisible({ timeout: brainStart })
  await page.screenshot({ path: test.info().outputPath("space-stopped.png") })
  await line.getByRole("button", { name: "Retry" }).click()
  await expect(line).toBeHidden({ timeout: brainStart })
})

test("a chat whose Claude did not start says when Ren tries again, changes the model of the turn, and Retry ends the line", async ({
  page,
}) => {
  await createOrganization(page.request, { name: "Grace Hopper" })
  const live = (claude: object | null) => ({ unsavedSince: null, claude, files: [] })
  const failed = { reason: "The container for Claude did not start", retryAt: "2099-01-01T12:00:00.000Z" }
  const brain = { retried: false }
  await page.route("**/chat/session/*/live", (route) =>
    route.fulfill({ json: live(brain.retried ? null : failed), headers: { "access-control-allow-origin": "*" } }),
  )
  await page.route("**/chat/session/*/live/retry", (route) => {
    if (route.request().method() === "OPTIONS") return route.fallback()
    brain.retried = true
    return route.fulfill({ json: live(null), headers: { "access-control-allow-origin": "*" } })
  })
  await page.goto("/")
  const message = page.getByRole("main").getByRole("textbox", { name: "Message" })
  await message.fill("Plot the sales")
  await message.press("Enter")
  await expect(page.getByText("stub reply").first()).toBeVisible({ timeout: brainStart })
  const line = page.getByRole("alert").filter({ hasText: "Claude couldn’t start. Trying again at" })
  await expect(line).toBeVisible()
  await page.screenshot({ path: test.info().outputPath("claude-failed.png") })
  await line.getByRole("button", { name: "Change model" }).click()
  const switched = page.waitForRequest((request) => /\/chat\/session\/[^/]+\/model$/u.test(request.url()))
  await page.getByRole("dialog").locator("[data-row]").last().click()
  expect((await switched).method()).toBe("POST")
  await line.getByRole("button", { name: "Retry" }).click()
  await expect(line).toBeHidden()
})

import { expect, test } from "@playwright/test"
import { Schema } from "effect"
import { appOrigin, client, createOrganization, createSpace, serverURL } from "../lib/servers.js"

test("move selected board cards together without opening either task", async ({ page }) => {
  await createOrganization(page.request, { name: "Margaret Hamilton" })
  const spaceId = await createSpace(page.request, "Flight")
  const ren = await client(page.request)
  await ren.task.create({ spaceId, title: "Check thrust" })
  await ren.task.create({ spaceId, title: "Test engines" })
  await page.goto("/tasks")
  await page.getByRole("button", { name: "Display options" }).click()
  await page.getByRole("tab", { name: "Board", exact: true }).click()
  await page.keyboard.press("Escape")
  await page.getByRole("checkbox", { name: "Select Check thrust" }).check()
  await page.getByRole("checkbox", { name: "Select Test engines" }).check()
  const bar = page.getByRole("region", { name: "Selected tasks" })
  await bar.getByRole("button", { name: "Move" }).click()
  await page.getByRole("menuitem", { name: "In progress", exact: true }).click()
  await expect(bar).toBeHidden()
  const moved = page.getByRole("region", { name: "In progress", exact: true })
  await expect(moved.getByRole("link", { name: "Check thrust" })).toBeVisible()
  await expect(moved.getByRole("link", { name: "Test engines" })).toBeVisible()
})

test("a member writes the factory spec, moves a card and moves a task to an agent on the space board", async ({
  page,
}) => {
  await createOrganization(page.request, { name: "Margaret Hamilton" })
  const response = await page.request.post(`${serverURL}/spaces`, {
    headers: { origin: appOrigin },
    data: { name: "Flight" },
  })
  expect(response.ok()).toBe(true)
  const space = Schema.decodeUnknownSync(Schema.Struct({ id: Schema.String }))(await response.json())
  await Promise.all(
    ["plan", "build"].map(async (name) => {
      const created = await page.request.post(`${serverURL}/agents`, {
        headers: { origin: appOrigin },
        data: { ownerSpaceId: space.id, name },
      })
      expect(created.ok()).toBe(true)
    }),
  )
  const created = await page.request.post(`${serverURL}/tasks`, {
    headers: { origin: appOrigin },
    data: { spaceId: space.id, title: "Check the guidance system" },
  })
  expect(created.ok()).toBe(true)
  const task = Schema.decodeUnknownSync(Schema.Struct({ id: Schema.String }))(await created.json())
  const newer = await page.request.post(`${serverURL}/tasks`, {
    headers: { origin: appOrigin },
    data: { spaceId: space.id, title: "Check the landing sequence", status: "in_progress" },
  })
  expect(newer.ok()).toBe(true)

  await page.goto(`/spaces/${space.id}/factory?view=spec`)
  const spec = page.getByRole("textbox", { name: "Factory spec", exact: true })
  await spec.fill("agents:\n  - agent: plan\n    to: [{ agent: nobody }]\n")
  await expect(page.getByText("agents.0.to.0.agent: nobody is not in the factory.", { exact: true })).toBeVisible()
  await expect(page.getByRole("button", { name: "Save", exact: true })).toBeDisabled()
  await spec.fill("agents:\n  - agent: plan\n    to: [{ agent: build, max: 2 }]\n  - agent: build\n")
  await page.getByRole("button", { name: "Save", exact: true }).click()
  await expect(page.getByRole("button", { name: "Save", exact: true })).toBeDisabled()
  await page.reload()
  await expect(spec).toHaveValue(
    "maxHandoffs: 20\nagents:\n  - agent: plan\n    to:\n      - agent: build\n        max: 2\n  - agent: build\n",
  )
  await page.getByRole("tab", { name: "Flow", exact: true }).click()
  const diagram = page.getByRole("application", { name: /^How tasks move between the agents/ })
  await diagram.getByRole("button", { name: "plan", exact: true }).hover()
  const preview = page.getByRole("tooltip")
  await expect(preview).toContainText("build")
  await expect(preview).toContainText("2× max")
  await page.getByRole("button", { name: "Zoom in", exact: true }).click()
  await expect(preview).toBeHidden()
  await expect(page.getByRole("button", { name: "Reset zoom" })).toHaveText("125%")
  await page.getByRole("button", { name: "Fit to view" }).click()
  await expect(page.getByRole("button", { name: "Reset zoom" })).toHaveText("100%")
  await page.getByRole("button", { name: "Display", exact: true }).click()
  await page.getByRole("menuitem", { name: "Simulate", exact: true }).click()
  await page.getByRole("button", { name: "Next step" }).click()
  await expect(page.getByRole("status").filter({ hasText: "build" })).toContainText("2 of 2")
  await page.getByRole("button", { name: "End simulation" }).click()

  await page.goto(`/spaces/${space.id}/tasks`)
  await page.getByRole("button", { name: "Display options" }).click()
  await page.getByRole("combobox", { name: "Group by" }).click()
  await page.getByRole("option", { name: "Agent", exact: true }).click()
  await page.keyboard.press("Escape")
  await page.getByRole("checkbox", { name: "Select Check the guidance system", exact: true }).check()
  const selection = page.getByRole("region", { name: "Selected tasks", exact: true })
  await selection.getByRole("button", { name: "Move", exact: true }).click()
  await page.getByRole("menuitem", { name: "build", exact: true }).click()
  await page.getByRole("button", { name: "Display options" }).click()
  await page.getByRole("tab", { name: "Board", exact: true }).click()
  await page.keyboard.press("Escape")
  const build = page.getByRole("region", { name: "build", exact: true })
  await expect(build.getByRole("link", { name: "Check the guidance system", exact: true })).toBeVisible()
  await expect(
    page
      .getByRole("region", { name: "No agent", exact: true })
      .getByRole("link", { name: "Check the landing sequence" }),
  ).toBeVisible()
  await page.reload()
  await expect(build.getByRole("link", { name: "Check the guidance system", exact: true })).toBeVisible()
  await build.getByRole("link", { name: "Check the guidance system", exact: true }).click()
  await expect(page).toHaveURL(new RegExp(`/tasks/${task.id}`))
})

test("a dropped task moves before the write finishes and returns after a failed write", async ({ page }) => {
  await createOrganization(page.request, { name: "Margaret Hamilton" })
  const spaceId = await createSpace(page.request, "Flight")
  const ren = await client(page.request)
  const task = await ren.task.create({ spaceId, title: "Test engines" })
  await ren.task.create({ spaceId, title: "Check thrust", status: "in_progress" })
  await page.goto("/tasks")
  await page.getByRole("button", { name: "Display options" }).click()
  await page.getByRole("tab", { name: "Board", exact: true }).click()
  await page.keyboard.press("Escape")
  const todo = page.getByRole("region", { name: "Todo", exact: true })
  const target = page.getByRole("region", { name: "In progress", exact: true })
  const link = page.getByRole("link", { name: task.title, exact: true })
  const order = ["Check thrust", task.title]
  const card = todo.locator('[data-slot="board-card"]').filter({ has: link })
  const reject = Promise.withResolvers<void>()
  const path = (url: URL) => url.pathname === `/tasks/${task.id}`
  await page.route(path, async (route) => {
    if (route.request().method() !== "PATCH") return route.continue()
    await reject.promise
    await route.abort()
  })
  try {
    const existing = target.getByRole("link", { name: "Check thrust" })
    const before = await existing.boundingBox()
    await card.hover()
    await page.mouse.down()
    await target.hover()
    await expect(target).toHaveAttribute("data-over", "true")
    expect(await existing.boundingBox()).toEqual(before)
    await page.mouse.up()
    await expect(target.getByRole("link")).toHaveText(order)
  } finally {
    reject.resolve()
  }
  await expect(card).toBeVisible()
  await page.unroute(path)
  const saved = page.waitForResponse(
    (response) => path(new URL(response.url())) && response.request().method() === "PATCH" && response.ok(),
  )
  await card.dragTo(target)
  await saved
  await page.reload()
  await expect(target.getByRole("link")).toHaveText(order)
})

test("scrolling to cards with links and labels keeps the column height", async ({ page }) => {
  await createOrganization(page.request, { name: "Margaret Hamilton" })
  const spaceId = await createSpace(page.request, "Lunar flight systems")
  const ren = await client(page.request)
  const card = (number: number) =>
    ren.task.create({
      spaceId,
      title: `Review cockpit configuration ${number}`,
      links: ["https://github.com/ren/demo/pull/121314"],
      labels: ["operations", "devices"],
    })
  const oldest = await card(0)
  await Promise.all(Array.from({ length: 16 }, (_, i) => card(i + 1)))
  await page.goto("/tasks")
  await page.getByRole("button", { name: "Display options" }).click()
  await page.getByRole("tab", { name: "Board", exact: true }).click()
  await page.keyboard.press("Escape")
  const column = page.getByRole("region", { name: "Todo", exact: true })
  await expect(column.getByRole("link").first()).toBeVisible()
  const height = () => column.evaluate((node) => node.scrollHeight)
  const before = await height()
  await column.getByText(oldest.title, { exact: true }).scrollIntoViewIfNeeded()
  await expect(column.getByRole("link", { name: oldest.title })).toBeVisible()
  expect(await height()).toBe(before)
})

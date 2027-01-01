import { expect, test } from "@playwright/test"
import { Session } from "@ren/schema/session"
import { Schema } from "effect"
import { appOrigin, createOrganization, createSpace, serverURL } from "../lib/servers.js"

test("a person picks the device of a new chat, and a new default of the space changes only new chats", async ({
  page,
}) => {
  await createOrganization(page.request, { name: "Grace Hopper" })
  const spaceId = await createSpace(page.request, "Research")
  const template = async (name: string) => {
    const made = await page.request.post(`${serverURL}/machine-templates`, {
      headers: { origin: appOrigin },
      data: { name, provider: "docker", config: { image: "ren-executor:latest" } },
    })
    return Schema.decodeUnknownSync(Schema.Struct({ id: Schema.String }))(await made.json()).id
  }
  const node = await template("Node 24")
  await template("Python")

  await page.goto(`/?spaceId=${spaceId}`)
  await page.getByRole("button", { name: "Device: Space device" }).click()
  await expect(page.getByRole("menuitem", { name: /Python/ })).toContainText("Up to 8 chats share one")
  await page.getByRole("menuitem", { name: /Node 24/ }).click()
  await expect(page.getByRole("button", { name: "Device: Node 24" })).toBeVisible()
  await page.getByRole("textbox", { name: "Message", exact: true }).fill("Hello")
  // oxlint-disable-next-line ren/no-comments -- The chat opens before Ren has it. A page that leaves earlier keeps the draft and its device.
  const saved = page.waitForResponse(
    (response) => response.request().method() === "POST" && new URL(response.url()).pathname === "/sessions",
  )
  await page.keyboard.press("Enter")
  await expect(page).toHaveURL(/\/sessions\/ses_\w+$/)
  expect((await saved).status()).toBe(200)
  const sessionId = new URL(page.url()).pathname.split("/").at(-1)

  await page.goto(`/spaces/${spaceId}/compute`)
  await page.getByRole("combobox", { name: "Default for new chats" }).click()
  await page.getByRole("option", { name: "Python" }).click()
  await expect(page.getByText("Chats per machine")).toBeVisible()
  await page.goto(`/?spaceId=${spaceId}`)
  await expect(page.getByRole("button", { name: "Device: Python" })).toBeVisible()

  const kept = await page.request.post(`${serverURL}/sessions/${sessionId}/hand`, {
    headers: { origin: appOrigin },
    data: { hand: { placement: "remote", machineTemplateId: node } },
  })
  expect(await kept.json()).toMatchObject({ name: "Node 24" })
})

test("a pick is for one new chat, and one that the space can no longer use starts nothing", async ({ page }) => {
  await createOrganization(page.request, { name: "Ada Lovelace" })
  const spaceId = await createSpace(page.request, "Research")
  const made = await page.request.post(`${serverURL}/machine-templates`, {
    headers: { origin: appOrigin },
    data: { name: "Node 24", provider: "docker", config: { image: "ren-executor:latest" } },
  })
  const node = Schema.decodeUnknownSync(Schema.Struct({ id: Schema.String }))(await made.json()).id
  const created: Array<unknown> = []
  page.on("request", (request) => {
    if (request.method() === "POST" && new URL(request.url()).pathname.endsWith("/sessions"))
      created.push(request.postDataJSON().hand)
  })
  const message = page.getByRole("textbox", { name: "Message", exact: true })
  const device = (name: string) => page.getByRole("button", { name: `Device: ${name}` })
  const pick = async () => {
    await device("Space device").click()
    await page.getByRole("menuitem", { name: /Node 24/ }).click()
    await expect(device("Node 24")).toBeVisible()
  }

  await page.goto(`/?spaceId=${spaceId}`)
  await pick()
  await message.fill("First")
  await page.getByRole("button", { name: "Send options" }).click()
  await page.getByRole("menuitem", { name: /in the background/ }).click()
  await expect(device("Space device")).toBeVisible()
  await expect.poll(() => created).toEqual([{ placement: "remote", machineTemplateId: node }])

  await pick()
  const archived = await page.request.delete(`${serverURL}/machine-templates/${node}`, {
    headers: { origin: appOrigin },
  })
  expect(archived.status()).toBe(200)
  await device("Node 24").click()
  await expect(page.getByRole("button", { name: "Choose device" })).toBeAttached()
  await page.keyboard.press("Escape")
  await message.fill("Second")
  await page.keyboard.press("Enter")
  await expect(page.getByText("This space can no longer use the device that you picked.")).toBeVisible()
  await page.getByRole("button", { name: "Choose device" }).click()
  await page.getByRole("menuitem", { name: /Space device/ }).click()
  await message.press("Enter")
  await expect(page).toHaveURL(/\/sessions\/ses_\w+$/)
  expect(created.at(-1)).toEqual({ placement: "colocated" })
})

test("a chat whose laptop was removed from Ren goes on with a device that the person picks", async ({ page }) => {
  test.setTimeout(120_000)
  const headers = { origin: appOrigin }
  const idOf = async (answer: { json: () => Promise<unknown> }) =>
    Schema.decodeUnknownSync(Schema.Struct({ id: Schema.String }))(await answer.json()).id
  await createOrganization(page.request, { name: "Ada Lovelace" })
  const spaceId = await createSpace(page.request, "Research")
  const me = await page.request.get(`${serverURL}/me`)
  const organizationId = Schema.decodeUnknownSync(
    Schema.Struct({ organization: Schema.Struct({ id: Schema.String }) }),
  )(await me.json()).organization.id
  const pairing = await idOf(
    await page.request.post(`${serverURL}/device-pairings`, {
      headers,
      data: { name: "Lab laptop", os: "linux", arch: "x64" },
    }),
  )
  const deviceId = await idOf(
    await page.request.post(`${serverURL}/device-pairings/${pairing}/approve`, {
      headers,
      data: { isOwnComputer: true, organizationId, keepsCheckpoints: true, letsAgentsMove: true },
    }),
  )
  const device = `${serverURL}/devices/${deviceId}`
  const hand = { placement: "device", deviceId }
  expect((await page.request.patch(device, { headers, data: { spaceIds: [spaceId] } })).status()).toBe(200)
  expect((await page.request.patch(`${serverURL}/spaces/${spaceId}`, { headers, data: { hand } })).status()).toBe(200)
  const sessionId = Session.ID.create()
  const made = await page.request.post(`${serverURL}/sessions`, {
    headers,
    data: { id: sessionId, spaceId, model: { providerID: "ren", id: "stub/stub-model" } },
  })
  expect(made.status()).toBe(200)

  await page.goto(`/sessions/${sessionId}`)
  const message = page.getByRole("main").getByRole("textbox", { name: "Message" })
  await message.fill("Hello")
  await message.press("Enter")
  await expect(page.getByText("stub reply").first()).toBeVisible({ timeout: 60_000 })
  expect((await page.request.delete(device, { headers })).ok()).toBe(true)

  const line = page.getByRole("alert").filter({ hasText: "This chat can no longer use Lab laptop." })
  await expect(line).toBeVisible({ timeout: 30_000 })
  await line.getByRole("button", { name: "Move chat" }).click()
  await page.getByRole("menuitem", { name: /Space device/ }).click()
  const dialog = page.getByRole("dialog", { name: "Move this chat to Space device?" })
  await expect(dialog).toContainText("They stay there, and this chat goes on without them on Space device.")
  await dialog.getByRole("button", { name: "Move without files" }).click()
  await expect(dialog).toBeHidden()
  await expect(line).toBeHidden({ timeout: 60_000 })
  await expect
    .poll(async () => (await page.request.get(`${serverURL}/sessions/${sessionId}/state`)).json(), { timeout: 60_000 })
    .toMatchObject({ hand: { placement: "colocated" }, move: null, failedMove: null })
  await message.fill("Are you there?")
  await message.press("Enter")
  await expect(page.getByText("stub reply")).toHaveCount(2, { timeout: 60_000 })
})

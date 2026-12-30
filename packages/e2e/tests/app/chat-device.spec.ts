import { expect, test } from "@playwright/test"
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
  await page.keyboard.press("Enter")
  await expect(page).toHaveURL(/\/sessions\/ses_\w+$/)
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

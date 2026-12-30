import { expect, test } from "@playwright/test"
import { spawn } from "node:child_process"
import { mkdtemp, readFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { Schema } from "effect"
import { createOrganization, createSpace, password, serverURL } from "../lib/servers.js"

const shots = process.env.E2E_SCREENSHOTS

const cli = fileURLToPath(new URL("../../../cli/src/index.ts", import.meta.url))
const terminal = fileURLToPath(new URL("../../script/terminal.ts", import.meta.url))

const command = [terminal, "bun", cli, "device", "connect", "--no-browser"]

const Stored = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Struct({ deviceToken: Schema.String })))

const connectInTerminal = async () => {
  const home = await mkdtemp(join(tmpdir(), "ren-e2e-device-"))
  const child = spawn("bun", command, {
    env: { ...process.env, REN_URL: serverURL, HOME: home, XDG_CONFIG_HOME: join(home, ".config") },
  })
  let screen = ""
  child.stdout.on("data", (data) => {
    screen += String(data)
  })
  const url = () => /http\S+\/device#[A-Z]{4}-[2-9]{4}/u.exec(screen)?.[0] ?? ""
  await expect.poll(url).not.toBe("")
  return {
    url: url(),
    code: url().split("#")[1] ?? "",
    screen: () => screen,
    type: (keys: string) => child.stdin.write(keys),
    token: async () => Stored(await readFile(join(home, ".ren", "device.json"), "utf8")).deviceToken,
  }
}

test("a person signs in to approve the code of their terminal, shares the device with a space and removes it", async ({
  page,
}) => {
  const owner = await createOrganization(page.request, { name: "Grace Hopper" })
  await createSpace(page.request, "Engineering")
  await page.goto("/settings/machines")
  await expect(page.getByText("ren device connect")).toBeVisible()
  if (shots) await page.screenshot({ path: `${shots}/devices-1-start.png` })
  await page.context().clearCookies()

  const connecting = await connectInTerminal()
  const visited: Array<string> = []
  page.on("request", (request) => visited.push(request.url()))
  page.on("framenavigated", (frame) => visited.push(frame.url()))
  await page.goto(connecting.url)
  await expect(page).toHaveURL(/\/login/u)
  expect(page.url()).not.toContain(connecting.code)
  await page.getByRole("textbox", { name: "Email" }).fill(owner.email)
  await page.getByRole("button", { name: "Continue", exact: true }).click()
  await page.getByLabel("Password", { exact: true }).fill(password)
  await page.getByRole("button", { name: "Sign in" }).click()

  await expect(page).toHaveURL(/\/devices\/approve$/u)
  await expect(page.getByText(connecting.code)).toBeVisible()
  await expect(page.getByText(`for ${owner.organization}`)).toBeVisible()
  await expect(page.getByText("network address 127.0.0.1")).toBeVisible()
  const approve = page.getByRole("button", { name: "Approve" })
  await expect(approve).toBeDisabled()
  await expect(page.getByText("but not keys in other files of the repository")).toBeVisible()
  const copies = page.getByRole("switch", { name: "Keep a copy of unpushed work" })
  const moves = page.getByRole("switch", { name: "Let agents move chats" })
  await expect(copies).toBeChecked()
  await expect(moves).toBeChecked()
  if (shots) await page.screenshot({ path: `${shots}/devices-2-approve.png`, fullPage: true })
  await moves.click()
  await page.getByRole("checkbox", { name: "This code is on a computer that I am setting up right now" }).click()
  await approve.click()
  await expect(page.getByText("Go back to its terminal to finish.")).toBeVisible()
  expect(visited.filter((url) => url.includes(connecting.code) && url !== connecting.url)).toEqual([])

  await expect.poll(connecting.screen).toContain("Is this right?")
  expect(connecting.screen()).toContain(owner.organization)
  connecting.type("y\r")
  await expect.poll(connecting.screen).toContain(`was added to ${owner.organization}`)

  await page.getByRole("link", { name: "Choose spaces" }).click()
  const engineering = page.getByRole("switch", { name: "Engineering" })
  await expect(page.getByRole("switch", { name: /Personal/u })).toBeChecked()
  await expect(engineering).not.toBeChecked()
  await engineering.click()
  const allow = page.getByRole("dialog", { name: /^Allow Engineering on/u })
  if (shots) await page.screenshot({ path: `${shots}/devices-3-allow.png` })
  await allow.getByRole("button", { name: "Cancel" }).click()
  await expect(engineering).not.toBeChecked()
  await engineering.click()
  await expect(allow).toContainText("People in Engineering can use sites you’re signed in to in your browser.")
  await allow.getByRole("button", { name: "Allow Engineering" }).click()
  await expect(engineering).toBeChecked()

  await expect(copies).toBeChecked()
  await expect(moves).not.toBeChecked()
  await moves.click()
  await expect(moves).toBeChecked()

  await page.getByRole("button", { name: "Edit device name" }).click()
  await page.getByRole("textbox", { name: "device name" }).fill("Grace’s laptop")
  await page.keyboard.press("Enter")
  await expect(page.getByRole("heading", { level: 1, name: "Grace’s laptop" })).toBeVisible()
  if (shots) await page.screenshot({ path: `${shots}/devices-4-device.png` })
  await page.getByRole("link", { name: "Back to machines" }).click()
  await expect(page.getByRole("button", { name: "Actions for Grace’s laptop" })).toBeVisible()
  if (shots) await page.screenshot({ path: `${shots}/devices-5-list.png` })

  await page.getByRole("button", { name: "Actions for Grace’s laptop" }).click()
  await page.getByRole("menuitem", { name: "Remove" }).click()
  await page
    .getByRole("dialog", { name: "Remove Grace’s laptop?" })
    .getByRole("button", { name: "Remove device" })
    .click()
  await expect(page.getByText("ren device connect")).toBeVisible()
  const headers = { authorization: `Bearer ${await connecting.token()}` }
  expect((await page.request.post(`${serverURL}/device/leave`, { headers })).status()).toBe(401)
})

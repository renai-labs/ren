import { createServer } from "node:net"
import { TestDeviceHub } from "@ren/executor/testing/device-hub"
import { expect, test, type Page } from "@playwright/test"
import { createOrganization, script } from "../lib/servers.js"

test.describe.configure({ timeout: 180_000 })
test.use({ contextOptions: { reducedMotion: "reduce" } })

const start = { timeout: 60_000 }

const freePort = () =>
  new Promise<number>((resolve) => {
    const server = createServer().listen(0, "127.0.0.1", () => {
      const address = server.address()
      server.close(() => resolve(typeof address === "object" && address ? address.port : 0))
    })
  })

// oxlint-disable-next-line ren/no-comments -- Playwright's Chromium has no H.264 decoder, and the fake Hub sends no real video: each frame becomes a white screen.
const whiteScreenDecoder = `globalThis.VideoDecoder = class extends EventTarget {
  decodeQueueSize = 0
  state = "unconfigured"
  constructor(init) {
    super()
    this.output = init.output
  }
  configure() {
    this.state = "configured"
  }
  decode(chunk) {
    const canvas = new OffscreenCanvas(360, 800)
    const context = canvas.getContext("2d")
    context.fillStyle = "white"
    context.fillRect(0, 0, canvas.width, canvas.height)
    this.output(new VideoFrame(canvas, { timestamp: chunk.timestamp }))
  }
  close() {
    this.state = "closed"
  }
}`

interface Shown {
  readonly name: string
  readonly device: { readonly platform: "android" | "ios"; readonly id: string; readonly app: string }
  readonly mayUseRunningDevice?: boolean
}

const run = (port: number, variables: string, shown: Shown) => {
  return [
    { name: "write", input: { path: "expo-device-hub.js", content: TestDeviceHub.source } },
    {
      name: "shell",
      input: {
        command: `HUB_PORT=${port} ${variables} bun expo-device-hub.js`,
        description: "Start Expo Device Hub",
        background: true,
      },
    },
    { name: "execute", input: { code: `return await tools.ren.preview_show(${JSON.stringify({ port, ...shown })})` } },
  ]
}

const partsOf = (page: Page, name = "Pixel 9") => {
  const panel = page.getByRole("complementary", { name: "Workspace" })
  return {
    panel,
    toolbar: panel.getByRole("toolbar", { name: `${name} preview` }),
    screen: panel.getByRole("application", { name: `${name} screen` }),
  }
}

test("a person uses the emulator that Ren runs, comments on its screen and takes control from another view", async ({
  page,
  context,
}) => {
  await context.addInitScript({ content: whiteScreenDecoder })
  await createOrganization(page.request, { name: "Grace Hopper" })
  const port = await freePort()
  const emulator = await freePort()
  const marker = await script(page.request, {
    tools: run(port, `HUB_CONSOLE_PORT=${emulator}`, {
      name: "Pixel 9",
      device: { platform: "android", id: `emulator-${emulator}`, app: "com.shop" },
    }),
    reply: "Pixel 9 is running.",
  })
  await page.goto("/")
  const message = page.getByRole("main").getByRole("textbox", { name: "Message" })
  await message.fill(`${marker} Open the shop on Android`)
  await message.press("Enter")
  await expect(page.getByRole("button", { name: "Open Pixel 9" })).toBeVisible(start)

  const first = partsOf(page)
  await expect(first.toolbar.getByText("Ready for input")).toBeVisible(start)
  await first.screen.click()
  await expect(first.toolbar.getByText("You have control")).toBeVisible()

  await first.toolbar.getByRole("button", { name: "Comment" }).click()
  await expect(first.toolbar.getByText("Ren’s input is paused.")).toBeVisible()
  await first.screen.getByRole("button", { name: "Text, Cart" }).click()
  const note = page.getByRole("dialog", { name: "Comment on the element" })
  await note.getByRole("textbox", { name: "Note" }).fill("Show the total here")
  await note.getByRole("button", { name: "Save" }).click()
  await expect(page.getByText("Pixel 9 · Text, Cart")).toBeVisible()
  await expect(first.screen.getByRole("button", { name: "Comment 1, Text, Cart" })).toBeVisible()
  await first.toolbar.getByRole("button", { name: "Comment" }).click()

  const other = await context.newPage()
  await other.goto(page.url())
  await other.getByRole("button", { name: "Open Pixel 9" }).click(start)
  const second = partsOf(other)
  await expect(second.toolbar.getByText("You have control in another view")).toBeVisible(start)
  await expect(second.toolbar.getByRole("button", { name: "Home" })).toBeDisabled()
  await second.toolbar.getByRole("button", { name: "Take control" }).click()
  await expect(second.toolbar.getByRole("button", { name: "Home" })).toBeEnabled()
  await expect(first.toolbar.getByText("You have control in another view")).toBeVisible()

  await second.toolbar.getByRole("button", { name: "Give control back" }).click()
  await expect(first.toolbar.getByText("Ready for input")).toBeVisible()

  await first.toolbar.getByRole("button", { name: "More preview actions" }).click()
  await page.getByRole("menuitem", { name: "Appearance" }).click()
  await page.getByRole("menuitemradio", { name: "Dark" }).click()
  await expect(first.toolbar.getByText("You have control")).toBeVisible()
  await first.toolbar.getByRole("button", { name: "More preview actions" }).click()
  await page.getByRole("menuitem", { name: /^Restart emulator/u }).click()
  const restart = page.getByRole("dialog", { name: "Restart Pixel 9?" })
  await expect(restart.getByRole("button", { name: "Restart emulator" })).toBeVisible()
  await restart.getByRole("button", { name: "Restart app" }).click()
  await expect(restart).toBeHidden()

  await page.request.post(`http://127.0.0.1:${port}/test/title`, { data: { title: "Basket" } })
  await message.press("Enter")
  await expect(page.getByText("The app now says “Basket”.")).toBeVisible()
  await expect(page.getByRole("alert").getByText("Not sent")).toBeVisible()

  await first.panel.getByRole("button", { name: "New tab", exact: true }).click()
  await first.panel.getByRole("combobox", { name: "Search workspace" }).fill("phone")
  await expect(first.panel.getByRole("option", { name: /^Pixel 9.*Live/u })).toBeVisible()
  await page.keyboard.press("Enter")
  await expect(first.screen).toBeVisible()
})

test("a person sees the simulator that Ren shows, with the actions of an iPhone", async ({ page, context }) => {
  await context.addInitScript({ content: whiteScreenDecoder })
  await createOrganization(page.request, { name: "Grace Hopper" })
  const id = "0A1B2C3D-0000-4000-8000-0123456789AB"
  const marker = await script(page.request, {
    tools: run(await freePort(), `HUB_SIMULATOR=${id} HUB_IS_BOOTED=1`, {
      name: "iPhone 17",
      device: { platform: "ios", id, app: "com.example.shop" },
      mayUseRunningDevice: true,
    }),
    reply: "iPhone 17 is running.",
  })
  await page.goto("/")
  const message = page.getByRole("main").getByRole("textbox", { name: "Message" })
  await message.fill(`${marker} Open the shop on iOS`)
  await message.press("Enter")
  const card = page.getByRole("listitem", { name: "iPhone 17" })
  await expect(card.getByText("iOS simulator")).toBeVisible(start)

  const { screen, toolbar } = partsOf(page, "iPhone 17")
  await expect(toolbar.getByText("Ready for input")).toBeVisible(start)
  await expect(toolbar.getByRole("button", { name: "Back" })).toBeHidden()
  await screen.click()
  await expect(toolbar.getByText("You have control")).toBeVisible()
})

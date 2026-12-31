import { createRequire } from "node:module"
import { createServer } from "node:net"
import path from "node:path"
import { expect, test, type Page } from "@playwright/test"
import { createOrganization, script } from "../lib/servers.js"

test.describe.configure({ timeout: 180_000 })
test.use({ contextOptions: { reducedMotion: "reduce" } })

const start = { timeout: 60_000 }

// oxlint-disable-next-line ren/no-comments -- While a person comments, a layer over the app takes the click, so the app does not act on it.
const onOverlay = { force: true }

const freePort = () =>
  new Promise<number>((resolve) => {
    const server = createServer().listen(0, "127.0.0.1", () => {
      const address = server.address()
      server.close(() => resolve(typeof address === "object" && address ? address.port : 0))
    })
  })

const app = (removeButton: string) => `import { createServer } from "node:http"
const page = (title, body) => \`<!doctype html><html><head><title>\${title}</title></head><body>
<nav><a href="/">Shop</a> <a href="/cart">Cart</a></nav>\${body}</body></html>\`
createServer((request, response) => {
  response.setHeader("content-type", "text/html")
  response.end(
    request.url.startsWith("/cart")
      ? page("Cart", \`<h1>Your cart</h1><ul><li>Canvas tote ${removeButton}</li></ul>
         <button onclick="document.querySelector('li').remove()">Empty cart</button><p id="count">0 clicks</p><script>let n = 0; document.body.onclick = () => { count.textContent = ++n + " clicks" }</script>\`)
      : page("Shop", "<h1>Welcome to the shop</h1>"),
  )
}).listen(Number(process.env.PORT), "127.0.0.1")
`

const send = async (page: Page, text: string) => {
  const message = page.getByRole("main").getByRole("textbox", { name: "Message" })
  await message.fill(text)
  await message.press("Enter")
}

const source = app(`<button data-testid="remove">Remove</button>`)

const run = (port: number) => [
  { name: "write", input: { path: "shop.mjs", content: source } },
  {
    name: "shell",
    input: { command: `PORT=${port} node shop.mjs`, description: "Start the shop", background: true },
  },
  {
    name: "execute",
    input: { code: `return await tools.ren.preview_show(${JSON.stringify({ port, name: "Shop", path: "/cart" })})` },
  },
]

const openShop = async (page: Page) => {
  await createOrganization(page.request, { name: "Grace Hopper" })
  const port = await freePort()
  const marker = await script(page.request, { tools: run(port), reply: "The shop is running." })
  await page.goto("/")
  await send(page, `${marker} Build a shop`)
  await expect(page.getByRole("button", { name: "Open Shop" })).toBeVisible(start)
  const panel = page.getByRole("complementary", { name: "Workspace" })
  const shop = panel.locator("iframe").contentFrame()
  await expect(shop.getByRole("heading", { name: "Your cart" })).toBeVisible(start)
  await expect(panel.getByRole("button", { name: "Comment" })).toBeEnabled()
  return { panel, shop }
}

const comment = async (page: Page, words: string) => {
  const note = page.getByRole("dialog", { name: "Comment on the element" })
  await note.getByRole("textbox", { name: "Note" }).fill(words)
  await note.getByRole("button", { name: "Save" }).click()
}

test("a person uses the app that Ren runs, leaves notes on its elements and sees which are done", async ({ page }) => {
  const { panel, shop } = await openShop(page)
  await shop.getByRole("button", { name: "Remove" }).click()
  await expect(shop.getByText("1 clicks")).toBeVisible()

  await panel.getByRole("button", { name: "Comment" }).click()
  await shop.getByRole("button", { name: "Remove" }).click(onOverlay)
  await comment(page, "Make this button red")
  await expect(shop.getByText("1 clicks")).toBeVisible()
  await expect(page.getByRole("button", { name: "Remove note 1" })).toBeVisible()

  await panel.getByRole("button", { name: "Text" }).click()
  await shop.getByRole("heading", { name: "Your cart" }).click(onOverlay)
  await page.keyboard.press("ControlOrMeta+a")
  await page.keyboard.type("Your bag")
  await page.keyboard.press("Enter")
  await expect(page.getByRole("button", { name: "Remove note 2" })).toBeVisible()
  await expect(shop.getByRole("heading", { name: "Your bag" })).toBeVisible()

  const ids = await page.evaluate(() => [
    ...new Set(Object.values(localStorage).flatMap((value: string) => value.match(/note_[0-9a-z]{8}/gu) ?? [])),
  ])
  expect(ids).toHaveLength(2)
  const done = await script(page.request, {
    tools: [
      {
        name: "execute",
        input: {
          code: `return await tools.ren.preview_addressed({ notes: [{ id: "${ids[0]}", change: "Remove is red now." }] })`,
        },
      },
    ],
    reply: "One note is done.",
  })
  await send(page, `${done} Please`)
  await expect(page.getByText("One note is done.")).toBeVisible(start)
  await expect(page.getByText("Remove is red now.")).toBeVisible()
  await expect(page.getByRole("button", { name: "Remove note 1" })).toHaveCount(0)
  await expect(shop.getByRole("heading", { name: "Your cart" })).toBeVisible()

  await page.getByRole("button", { name: "Reopen note 1" }).click()
  await expect(page.getByRole("button", { name: "Remove note 1" })).toBeVisible()
  await expect(page.getByRole("button", { name: "Remove note 2" })).toHaveCount(0)
})

test("an app that stops ends in a message with a way on, and shows again once it runs", async ({ page }) => {
  await createOrganization(page.request, { name: "Grace Hopper" })
  const port = await freePort()
  const shown = await script(page.request, { tools: run(port), reply: "The shop is running." })
  await page.goto("/")
  await send(page, `${shown} Build a shop`)
  const panel = page.getByRole("complementary", { name: "Workspace" })
  await expect(panel.locator("iframe").contentFrame().getByRole("heading", { name: "Your cart" })).toBeVisible(start)
  await expect(page.getByText("The shop is running.")).toBeVisible(start)
  const ended = await script(page.request, {
    tools: [{ name: "shell", input: { command: "pkill -f '[s]hop.mjs'", description: "Stop the shop" } }],
    reply: "The shop has ended.",
  })
  await send(page, `${ended} Stop it`)
  await expect(panel.getByText("Shop isn’t running")).toBeVisible({ timeout: 90_000 })
  await expect(panel.getByRole("button", { name: "Ask Ren to recover" })).toBeVisible()
  const again = await script(page.request, {
    tools: [
      { name: "shell", input: { command: `PORT=${port} node shop.mjs`, description: "Start", background: true } },
    ],
    reply: "It runs again.",
  })
  await send(page, `${again} Start it`)
  await expect(page.getByText("It runs again.")).toBeVisible(start)
  await panel.getByRole("button", { name: "Try again" }).click()
  await expect(panel.locator("iframe").contentFrame().getByRole("heading", { name: "Your cart" })).toBeVisible(start)
})

test("notes survive a failed send and an element that is gone", async ({ page }) => {
  const { panel, shop } = await openShop(page)
  await panel.getByRole("button", { name: "Comment" }).click()
  await shop.getByRole("button", { name: "Remove" }).click(onOverlay)
  await comment(page, "Make this button red")

  await page.route(/\/prompt$/u, (route) =>
    route.fulfill({
      status: 400,
      headers: { "access-control-allow-origin": "*" },
      json: { _tag: "InvalidRequestError", message: "Ren refused the message." },
    }),
  )
  await page.getByRole("main").getByRole("button", { name: "Send" }).click()
  await expect(page.getByRole("alert").getByText("Your note is saved.")).toBeVisible(start)
  await expect(page.getByRole("button", { name: "Remove note 1" })).toBeVisible()
  await page.unroute(/\/prompt$/u)

  await panel.getByRole("button", { name: "Use the app" }).click()
  await shop.getByRole("button", { name: "Empty cart" }).click()
  await page.getByRole("button", { name: "Reattach" }).click()
  await expect(panel.getByText("Select the element for note 1")).toBeVisible()
  await shop.getByRole("button", { name: "Empty cart" }).click(onOverlay)
  await expect(page.getByText("Shop · Button, Empty cart")).toBeVisible()
  await expect(page.getByRole("button", { name: "Reattach" })).toHaveCount(0)

  await page.getByRole("button", { name: "Try again" }).click()
  await expect(page.getByRole("button", { name: "Remove note 1" })).toHaveCount(0)
  await expect(page.getByRole("region", { name: "Messages" }).getByText("Make this button red")).toBeVisible()
})

// oxlint-disable-next-line ren/no-comments -- The runtime that artifact_preview names, from the packages of the brain, so the test downloads nothing.
const brain = createRequire(new URL("../../../brain/package.json", import.meta.url))

const lunch = (title: string) => `<!doctype html><html><head><title>Votes</title></head><body><h1>${title}</h1>
<button onclick="fetch('/api/votes', { method: 'POST' }).then((r) => r.text()).then((n) => (count.textContent = n + ' votes'))">Vote</button>
<p id="count">No votes</p></body></html>`

const votes = `import { DurableObject } from "cloudflare:workers"
export class Votes extends DurableObject {
  async add() {
    const count = ((await this.ctx.storage.get("count")) ?? 0) + 1
    await this.ctx.storage.put("count", count)
    return count
  }
}
export default {
  async fetch(request, env) {
    if (new URL(request.url).pathname !== "/api/votes") return env.ASSETS.fetch(request)
    return new Response(String(await env.VOTES.getByName("all").add()))
  },
}`

test("a person tries an artifact with its own data and sees an edit, before Ren publishes it", async ({ page }) => {
  await createOrganization(page.request, { name: "Grace Hopper" })
  const port = await freePort()
  const wrangler = path.join(path.dirname(brain.resolve("wrangler/package.json")), "bin/wrangler.js")
  const marker = await script(page.request, {
    tools: [
      { name: "write", input: { path: "votes/index.html", content: lunch("Lunch") } },
      { name: "write", input: { path: "votes/_worker.js", content: votes } },
      {
        name: "write",
        input: { path: "votes/ren-artifact.json", content: JSON.stringify({ durableObjects: { VOTES: "Votes" } }) },
      },
      {
        name: "execute",
        input: { code: `return await tools.ren.artifact_preview(${JSON.stringify({ directory: "votes", port })})` },
      },
      {
        name: "shell",
        input: {
          command: `CI=1 node '${wrangler}' dev --config .ren/artifacts/votes/wrangler.json --ip 127.0.0.1 --port ${port} --inspector-port 0 --live-reload --persist-to .ren/artifacts/votes/data`,
          description: "Start the artifact",
          background: true,
        },
      },
      {
        name: "execute",
        input: {
          code: `return await tools.ren.preview_show(${JSON.stringify({ port, name: "Votes", kind: "artifact" })})`,
        },
      },
    ],
    reply: "Try it before I publish.",
  })
  await page.goto("/")
  await send(page, `${marker} Build a vote for lunch`)
  const panel = page.getByRole("complementary", { name: "Workspace" })
  const artifact = panel.locator("iframe").contentFrame()
  await expect(artifact.getByRole("heading", { name: "Lunch" })).toBeVisible(start)
  await artifact.getByRole("button", { name: "Vote" }).click()
  await expect(artifact.getByText("1 votes")).toBeVisible()

  await expect(page.getByText("Try it before I publish.")).toBeVisible(start)
  const edit = await script(page.request, {
    tools: [{ name: "write", input: { path: "votes/index.html", content: lunch("Lunch on Friday") } }],
    reply: "The title is new.",
  })
  await send(page, `${edit} Say which day`)
  await expect(artifact.getByRole("heading", { name: "Lunch on Friday" })).toBeVisible(start)
  await artifact.getByRole("button", { name: "Vote" }).click()
  await expect(artifact.getByText("2 votes")).toBeVisible()
})

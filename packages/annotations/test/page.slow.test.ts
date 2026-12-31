import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test"
import type { BrowserContext, Page } from "@playwright/test"
import { Schema } from "effect"
import { Protocol } from "../src/protocol.js"
import { Target } from "../src/target.js"
import { Browser } from "./lib/browser.js"
import type {} from "./lib/host-page.js"

setDefaultTimeout(60_000)

let browser: Awaited<ReturnType<typeof Browser.make>>
let context: BrowserContext
let page: Page
const pageErrors: Array<string> = []

beforeAll(async () => {
  browser = await Browser.make()
})
afterAll(() => browser.close())
beforeEach(async () => {
  context = await browser.browser.newContext()
  page = await context.newPage()
  page.setDefaultTimeout(20_000)
  pageErrors.length = 0
  page.on("pageerror", (error) => pageErrors.push(error.message))
})
afterEach(async () => {
  await context.close()
  expect(pageErrors).toEqual([])
})

const embed = async (path: string, options: { readonly readyTimeoutMs?: number; readonly from?: string } = {}) => {
  await page.goto(options.from ?? browser.hostOrigin)
  await page.waitForFunction(() => "hostPage" in window)
  await page.evaluate(
    (input) => {
      window.hostPage.host = window.hostPage.open(input.url, input.options)
    },
    { url: browser.appOrigin + path, options: { readyTimeoutMs: options.readyTimeoutMs ?? 20_000 } },
  )
}
const nth = async (name: string, count = 1) => {
  const handle = await page.waitForFunction(
    (input) => window.hostPage.recorded.filter((each) => each.name === input.name)[input.count - 1],
    { name, count },
  )
  return handle.evaluate((each) => each?.value)
}
const count = (name: string) =>
  page.evaluate((wanted) => window.hostPage.recorded.filter((each) => each.name === wanted).length, name)
const next = async (name: string, act: () => Promise<unknown>) => {
  const before = await count(name)
  await act()
  return nth(name, before + 1)
}
const app = () => page.frameLocator("iframe")
const shopFrame = () => {
  const frame = page.frames()[1]
  if (!frame) throw new Error("The app is not embedded")
  return frame
}
const setNames = (names: ReadonlyArray<string>) => shopFrame().evaluate((next) => window.shop.setNames(next), names)
const replaceElements = () => shopFrame().evaluate(() => window.shop.replace())
const activations = () => shopFrame().evaluate(() => window.shop.activations.splice(0))
const center = async (selector: string, index = 0) => {
  const box = await app().locator(selector).nth(index).boundingBox()
  if (!box) throw new Error(`${selector} is not visible`)
  return [box.x + box.width / 2, box.y + box.height / 2] as const
}
const click = async (selector: string, index = 0) => page.mouse.click(...(await center(selector, index)))
const toApp = async (point: { readonly x: number; readonly y: number }) => {
  const frame = await page.locator("iframe").boundingBox()
  if (!frame) throw new Error("The app is not embedded")
  return { x: point.x - frame.x, y: point.y - frame.y }
}
const pressPinOn = async (selector: string) => {
  const box = await app().locator(selector).first().boundingBox()
  if (!box) throw new Error(`${selector} is not visible`)
  const corner = { x: box.x + box.width, y: box.y }
  await shopFrame().waitForFunction(
    (point) => {
      return document.elementFromPoint(point.x, point.y)?.matches("[data-annotations]")
    },
    await toApp(corner),
  )
  await page.mouse.click(corner.x, corner.y)
}
const setMode = (mode: Protocol.Mode) => page.evaluate((next) => window.hostPage.host?.setMode(next), mode)
const select = async (selector: string, index = 0) =>
  Schema.decodeUnknownSync(Protocol.Selection)(await next("selected", () => click(selector, index)))
const pin = (id: string, target: Target.Info) =>
  page.evaluate((input) => window.hostPage.host?.setPins([window.hostPage.pin(input.id, input.target)]), { id, target })

describe.each([
  ["plain HTML", "/cart"],
  ["React", "/react"],
])("on a %s page", (_, path) => {
  beforeEach(async () => {
    await embed(path)
    await nth("ready")
  })

  test("comment mode selects a control and never activates it", async () => {
    await setMode("comment")
    const remove = await select("li button", 1)
    const checkout = await select("[data-testid=checkout]")
    await page.keyboard.press("Enter")
    await page.keyboard.press("Space")

    expect(Target.describe(remove.target)).toBe("Button, Remove · Blue mug")
    expect(checkout.target).toMatchObject({ role: "button", label: "Check out", stableId: "checkout" })
    expect(await activations()).toEqual([])

    await setMode("cursor")
    await page.waitForFunction(() => window.hostPage.host?.isReady())
    await app().locator("html:not([data-annotations]):not(:has([data-annotations]))").waitFor()
    await click("[data-testid=checkout]")
    expect(await activations()).toContain("submit")
  })

  test("a pin follows its row, reports when the row is gone and can be attached again", async () => {
    await setMode("comment")
    const selection = await select("li button", 1)
    expect(await next("resolved", () => pin("note", selection.target))).toMatchObject({ id: "note", status: "found" })
    await setMode("cursor")

    await setNames(["Blue mug", "Desk lamp", "Canvas tote"])
    expect(await next("pinPressed", () => pressPinOn("li button"))).toBe("note")
    expect(await activations()).toEqual([])

    expect(await next("resolved", () => setNames(["Desk lamp", "Canvas tote"]))).toEqual({
      id: "note",
      status: "missing",
      rect: null,
    })

    await setMode("comment")
    const again = await select("li button", 0)
    expect(await next("resolved", () => pin("note", again.target))).toMatchObject({ status: "found" })
    expect(Target.describe(again.target)).toBe("Button, Remove · Desk lamp")
  })

  test("a text edit shows in the page, is undone and gives way to newer text", async () => {
    const heading = app().locator("h1")
    const write = async (text: string) => {
      await click("h1")
      await page.keyboard.type(text)
      await page.keyboard.press("Enter")
    }
    const setEdits = (edits: ReadonlyArray<Protocol.Edit>) =>
      page.evaluate((next) => window.hostPage.host?.setEdits(next), edits)
    await setMode("text")
    await click("h1")
    await page.keyboard.type("Discarded")
    await page.keyboard.press("Escape")
    const edit = Schema.decodeUnknownSync(Protocol.TextEdit)(await next("textEdited", () => write("Your bag")))

    expect(await count("textEdited")).toBe(1)
    expect(edit).toMatchObject({
      before: "Your cart",
      after: "Your bag",
      target: { role: "heading", label: "Your cart" },
    })
    expect(await next("resolved", () => setEdits([{ ...edit, id: "edit" }]))).toMatchObject({ status: "found" })
    expect(await heading.textContent()).toBe("Your bag")

    await replaceElements()
    await app().getByRole("heading", { name: "Your bag" }).waitFor()
    await setEdits([])
    await app().getByRole("heading", { name: "Your cart" }).waitFor()

    await next("resolved", () => setEdits([{ ...edit, id: "edit" }]))
    expect(await next("resolved", () => shopFrame().evaluate(() => window.shop.rename("Your order")))).toMatchObject({
      id: "edit",
      status: "changed",
      current: "Your order",
    })
    await setEdits([])
    await next("escape", () => page.keyboard.press("Escape"))
    expect(await heading.textContent()).toBe("Your order")
    expect(await activations()).toEqual([])
  })

  test("a pin stays attached when hot reload replaces the elements", async () => {
    await setMode("comment")
    const selection = await select("[data-testid=checkout]")
    await next("resolved", () => pin("note", selection.target))
    await setMode("cursor")
    await replaceElements()

    expect(await next("pinPressed", () => pressPinOn("[data-testid=checkout]"))).toBe("note")
    expect(await count("resolved")).toBe(1)
  })

  test("the keyboard moves through elements, selects and leaves", async () => {
    await setMode("comment")
    await app()
      .locator("body")
      .evaluate(() => window.focus())
    await next("hover", () => page.keyboard.press("ArrowDown"))
    await next("hover", () => page.keyboard.press("Tab"))
    const selected = await next("selected", () => page.keyboard.press("Enter"))

    expect(selected).toMatchObject({ target: { label: "Cart", role: "list" } })
    await next("escape", () => page.keyboard.press("Escape"))
    expect(await activations()).toEqual([])
  })

  test("no message holds the value of a field, a query or a fragment", async () => {
    await setMode("comment")
    for (const selector of ["[name=card]", "[type=password]", "textarea", "[contenteditable] p", "form", "a"]) {
      await select(selector)
      await next("selected", () => page.evaluate(() => window.hostPage.host?.selectParent())).catch(() => undefined)
    }
    const wire = await page.evaluate(() => JSON.stringify(window.hostPage.wire))

    expect(wire).toContain("Card number")
    expect(wire).not.toContain("SECRET")
  })
})

test("an icon is selected on its own and its button is one step up", async () => {
  await embed("/cart")
  await setMode("comment")
  await nth("ready")
  const icon = await select("li svg", 1)
  const button = await next("selected", () => page.evaluate(() => window.hostPage.host?.selectParent()))

  expect(icon).toMatchObject({ target: { role: "img" }, canSelectParent: true })
  expect(button).toMatchObject({ target: { role: "button", label: "Remove" } })
})

test("the wheel scrolls a panel inside the page while inspecting", async () => {
  await embed("/cart")
  await setMode("comment")
  await nth("ready")
  await page.mouse.move(...(await center(".panel p")))
  await nth("hover")
  await page.mouse.wheel(0, 120)

  await app()
    .locator(".panel")
    .evaluate(
      (panel) =>
        new Promise<void>((resolve) => {
          if (panel.scrollTop > 0) resolve()
          panel.addEventListener("scroll", () => resolve(), { once: true, passive: true })
        }),
    )
})

test("a page whose security rules stop the script is reported and still works", async () => {
  await embed("/strict", { readyTimeoutMs: 300 })

  expect(await nth("unavailable")).toBe("blocked")
  await click("[data-testid=checkout]")
  expect(await activations()).toContain("submit")
})

test("a page answers only the origin that its script names", async () => {
  await embed("/cart", { readyTimeoutMs: 300, from: browser.hostOrigin.replace("127.0.0.1", "localhost") })
  expect(await nth("unavailable")).toBe("blocked")
  await page.evaluate(() => window.frames[0]?.postMessage({ annotations: 1, type: "mode", mode: "comment" }, "*"))
  await click("[data-testid=checkout]")

  expect(await activations()).toContain("submit")
  expect(await page.evaluate(() => window.hostPage.wire)).toEqual([])
})

test("the host drops messages of other frames and malformed messages", async () => {
  await embed("/cart")
  await nth("ready")
  await page.evaluate(async (url) => {
    const other = document.createElement("iframe")
    other.src = url
    document.body.append(other)
    await new Promise((resolve) => other.addEventListener("load", resolve))
  }, `${browser.appOrigin}/orders`)
  const [, embedded, other] = page.frames()
  const received = await page.evaluate(() => window.hostPage.wire.length)
  await other?.evaluate(() => window.parent.postMessage({ annotations: 1, type: "escape" }, "*"))
  await embedded?.evaluate(() => {
    window.parent.postMessage({ annotations: 1, type: "hover", label: "x".repeat(1000) }, "*")
    window.parent.postMessage({ annotations: 2, type: "escape" }, "*")
    window.parent.postMessage({ annotations: 1, type: "pinPressed", id: "valid" }, "*")
  })

  await page.waitForFunction((before) => window.hostPage.wire.length >= before + 4, received)
  expect(await nth("pinPressed")).toBe("valid")
  expect(await count("escape")).toBe(0)
  expect(await count("hover")).toBe(0)
})

test("a page in its own tab stays untouched", async () => {
  await page.goto(`${browser.appOrigin}/cart`)
  await page.locator("[data-testid=checkout]").click()

  expect(await page.evaluate(() => window.shop.activations)).toContain("submit")
  expect(await page.evaluate(() => window.requestAnimationFrame.toString())).toContain("[native code]")
})

test("navigation reports the route, goes back and stays on the app's origin", async () => {
  await embed("/cart")
  await nth("ready")
  const goTo = (path: string) => page.evaluate((next) => window.hostPage.host?.goTo(next), path)
  await goTo("https://example.com/")
  await goTo("//example.com/")

  expect(await next("ready", () => goTo("/orders?token=url-SECRET"))).toMatchObject({
    path: "/orders?token",
    canGoBack: true,
  })
  expect(
    await next("route", () => shopFrame().evaluate(() => window.history.pushState(null, "", "/orders/1"))),
  ).toMatchObject({ path: "/orders/1" })
  expect(await next("route", () => page.evaluate(() => window.hostPage.host?.back()))).toMatchObject({
    path: "/orders?token",
  })
})

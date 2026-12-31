import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test"
import type { Page } from "@playwright/test"
import type { Target } from "../src/target.js"
import { Browser } from "./lib/browser.js"

setDefaultTimeout(60_000)

let browser: Awaited<ReturnType<typeof Browser.make>>
let page: Page

beforeAll(async () => {
  browser = await Browser.make()
  page = await browser.browser.newPage()
  await page.goto(`${browser.appOrigin}/resolver`)
})
afterAll(() => browser.close())

const capture = (html: string, selector = "[data-mark=target]") =>
  page.evaluate((input) => window.capture(input.html, input.selector), { html, selector })
const resolve = (html: string, target: Target.Info, route = "/cart") =>
  page.evaluate((input) => window.resolve(input.html, input.target, input.route), { html, target, route })

const remove = (name: string, attributes = "") =>
  `<button data-mark="${name === "Blue mug" ? "target" : name}" ${attributes}>Remove</button>`
const shapes = {
  "list items": (name: string) => `<li><h3>${name}</h3><p>$34</p>${remove(name)}</li>`,
  "table rows": (name: string) => `<tr><td>1</td><td>${name}</td><td>${remove(name)}</td></tr>`,
  "generic boxes": (name: string) =>
    `<div class="row"><img alt=""><div><p>${name}</p></div><div><p>$34</p>${remove(name)}</div></div>`,
  "boxes without classes": (name: string) => `<div><b>${name}</b><i>$34</i>${remove(name)}</div>`,
  "rows with one repeated test ID": (name: string) => `<li><b>${name}</b>${remove(name, `data-testid="remove"`)}</li>`,
}
const wrap = (rows: string) => (rows.startsWith("<tr") ? `<table>${rows}</table>` : `<div><h1>Cart</h1>${rows}</div>`)

describe.each(Object.entries(shapes))("Remove in %s", (_, row) => {
  const list = (...names: ReadonlyArray<string>) => wrap(names.map(row).join(""))

  test("follows its row and is missing when the row is gone", async () => {
    const target = await capture(list("Canvas tote", "Blue mug", "Desk lamp"))

    expect(target).toMatchObject({ role: "button", label: "Remove", parent: { label: "Blue mug" } })
    expect(await resolve(list("Desk lamp", "Canvas tote", "Blue mug"), target)).toMatchObject({ mark: "target" })
    expect(await resolve(list("Canvas tote", "Desk lamp"), target)).toEqual({ status: "missing" })
    expect(await resolve(list("Desk lamp"), target)).toEqual({ status: "missing" })
    expect(await resolve(list("Blue mug", "Desk lamp", "Blue mug"), target)).toEqual({ status: "ambiguous" })
  })
})

test("a row that lost its button does not lend its comment to the next row", async () => {
  const target = await capture(wrap(["Blue mug", "Desk lamp"].map(shapes["generic boxes"]).join("")))
  const withoutButton = `<div class="row"><p>Blue mug</p></div>${shapes["generic boxes"]("Desk lamp")}`

  expect(await resolve(wrap(withoutButton), target)).toEqual({ status: "missing" })
})

test("buttons that nothing tells apart are ambiguous, also when one is left", async () => {
  const target = await capture(`<p><button data-mark="target">Edit</button><button>Edit</button></p>`)

  expect(target.isRepeated).toBe(true)
  expect(await resolve(`<p><button>Edit</button></p>`, target)).toEqual({ status: "ambiguous" })
})

test("a stable ID keeps its element when the label changes", async () => {
  const target = await capture(`<button data-testid="checkout" data-mark="target">Check out</button>`)

  expect(await resolve(`<button data-testid="checkout" data-mark="target">Pay</button>`, target)).toMatchObject({
    status: "changed",
    current: "Pay",
    mark: "target",
  })
  expect(await resolve(`<button data-testid="pay">Check out</button>`, target)).toEqual({ status: "missing" })
})

test("an element of another page or a hidden element is missing with the reason", async () => {
  const html = `<button data-mark="target">Check out</button>`
  const target = await capture(html)

  expect(await resolve(html, target, "/orders")).toEqual({ status: "missing", reason: "route" })
  expect(await resolve(html, target, "/cart?coupon")).toMatchObject({ status: "found" })
  expect(await resolve(`<div style="display:none">${html}</div>`, target)).toEqual({
    status: "missing",
    reason: "hidden",
  })
  expect(await resolve(`<div style="display:none"><button>Check out</button></div>${html}`, target)).toMatchObject({
    mark: "target",
  })
})

test.each([
  [`<label>Card <input value="SECRET" data-mark="target"></label>`, "textbox", "Card"],
  [`<input type="password" placeholder="Password" value="SECRET" data-mark="target">`, "textbox", "Password"],
  [`<label>Note <textarea data-mark="target">SECRET</textarea></label>`, "textbox", "Note"],
  [`<select aria-label="Size" data-mark="target"><option selected>SECRET</option></select>`, "combobox", "Size"],
  [`<div contenteditable data-mark="target">SECRET</div>`, "textbox", ""],
  [`<button role="combobox" aria-label="Plan" data-mark="target">SECRET</button>`, "combobox", "Plan"],
  [`<p data-mark="target">Total <input value="SECRET"> left</p>`, "text", "Total left"],
])("%s is named without its value", async (html, role, label) => {
  const target = await capture(html)

  expect(target).toMatchObject({ role, label })
  expect(JSON.stringify(target)).not.toContain("SECRET")
})

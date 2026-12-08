import path from "path"
import vm from "vm"
import { describe, expect, test } from "bun:test"

const context: Record<string, unknown> = {}
vm.runInNewContext(await Bun.file(path.join(import.meta.dir, "../../../infra/aws/app-function.js")).text(), context)
const handler = context["handler"]
if (typeof handler !== "function") throw new Error("infra/aws/app-function.js defines no handler")

const responseContext: Record<string, unknown> = {}
vm.runInNewContext(
  await Bun.file(path.join(import.meta.dir, "../../../infra/aws/app-response-function.js")).text(),
  responseContext,
)
const responseHandler = responseContext["handler"]
if (typeof responseHandler !== "function") throw new Error("infra/aws/app-response-function.js defines no handler")

const request = (
  uri: string,
  options: { query?: Record<string, Array<string>>; signedIn?: boolean; accept?: string } = {},
) =>
  handler({
    request: {
      uri,
      querystring: Object.fromEntries(
        Object.entries(options.query ?? {}).map((entry) => [
          entry[0],
          { value: entry[1][0], multiValue: entry[1].map((value) => ({ value })) },
        ]),
      ),
      cookies: options.signedIn ? { ren_signed_in: { value: "1" } } : {},
      headers: options.accept ? { accept: { value: options.accept } } : {},
    },
  })

describe("an old /app link", () => {
  test.each([
    ["/app", {}, "/"],
    ["/app/", {}, "/"],
    ["/app/settings/preferences", {}, "/settings/preferences"],
    ["/app/signup", { invitationId: ["inv_1"] }, "/signup?invitationId=inv_1"],
    [
      "/app/",
      { prompt: ["Plan%20the%20launch"], tag: ["a", "b"], open: [""] },
      "/?prompt=Plan%20the%20launch&tag=a&tag=b&open",
    ],
  ])("%s %o redirects to %s and marks the browser signed in", (uri, query, location) =>
    expect(request(uri, { query })).toMatchObject({
      statusCode: 302,
      headers: { location: { value: location } },
      cookies: { ren_signed_in: { value: "1" } },
    }),
  )
})

describe("a page", () => {
  test.each([
    ["/", { signedIn: false }, "/index.html"],
    ["/", { signedIn: true }, "/app/index.html"],
    ["/home", { signedIn: true }, "/index.html"],
    ["/docs", {}, "/docs/index.html"],
    ["/docs/quickstart/", {}, "/docs/quickstart/index.html"],
    ["/support", {}, "/support/index.html"],
    ["/support/", { signedIn: true }, "/support/index.html"],
    ["/use-cases/pr-reviews/", { signedIn: true }, "/use-cases/pr-reviews/index.html"],
    ["/blog", { signedIn: true }, "/blog/index.html"],
    ["/blog/own-your-intelligence/", { signedIn: true }, "/blog/own-your-intelligence/index.html"],
    ["/vs/grok-bot/", { signedIn: true }, "/vs/grok-bot/index.html"],
    ["/settings/preferences", {}, "/app/index.html"],
    ["/apps", {}, "/app/index.html"],
    ["/templates", {}, "/templates/index.html"],
    ["/templates/pr-review", { signedIn: true }, "/templates/index.html"],
    ["/templates/No_Such/", {}, "/templates/index.html"],
    ["/add-template/code-review", {}, "/app/index.html"],
    ["/docsearch", {}, "/app/index.html"],
  ])("%s %o is served from %s", (uri, options, file) => expect(request(uri, options)).toMatchObject({ uri: file }))
})

describe("a page for an agent", () => {
  const markdown = "text/markdown, text/plain;q=0.8"
  test.each([
    ["/", { signedIn: true, accept: markdown }, "/index.md"],
    ["/home", { accept: markdown }, "/index.md"],
    ["/vs/grok-bot/", { accept: markdown }, "/vs/grok-bot/index.md"],
    ["/docs/quickstart", { accept: markdown }, "/docs/quickstart/index.md"],
    ["/vs/grok-bot/", { accept: "text/html,application/xhtml+xml,text/markdown;q=0.5" }, "/vs/grok-bot/index.html"],
    ["/vs/grok-bot/", { accept: "*/*" }, "/vs/grok-bot/index.html"],
  ])("%s %o is served from %s", (uri, options, file) => expect(request(uri, options)).toMatchObject({ uri: file }))
})

test.each(["/__ora-404-probe-x", "/no-such-page", "/settings/preferences"])(
  "%s answers an agent that asks for Markdown with a 404 in Markdown",
  (uri) => {
    const response = request(uri, { accept: "text/markdown" })
    expect(response).toMatchObject({
      statusCode: 404,
      headers: { "content-type": { value: "text/markdown; charset=utf-8" } },
    })
    expect(response.body.data).toContain("/llms.txt")
  },
)

test("the Markdown 404 tells caches that it depends on the Accept header", () =>
  expect(request("/no-such-page", { accept: "text/markdown" })).toMatchObject({
    headers: { vary: { value: "Accept, Accept-Encoding" } },
  }))

test.each([
  ["text/html", "Accept, Accept-Encoding"],
  ["text/html; charset=utf-8", "Accept, Accept-Encoding"],
  ["text/markdown", "Accept, Accept-Encoding"],
  ["text/javascript", undefined],
  ["image/svg+xml", undefined],
])("a %s response gets Vary %s", (type, vary) => {
  const response = responseHandler({ response: { statusCode: 200, headers: { "content-type": { value: type } } } })
  expect(response.headers.vary?.value).toBe(vary)
})

test("a browser still gets the app for a path outside the site", () =>
  expect(request("/no-such-page", { accept: "text/html,*/*;q=0.8" })).toMatchObject({ uri: "/app/index.html" }))

test("/.well-known/api-catalog is served from the site, not the app", () =>
  expect(request("/.well-known/api-catalog", { signedIn: true })).toMatchObject({ uri: "/.well-known/api-catalog" }))

test.each(["/app/assets/index-abc.js", "/ren/install.sh", "/ren/releases/1.0.0/ren-darwin-arm64", "/og-image.png"])(
  "the file %s is served as is",
  (uri) => expect(request(uri)).toMatchObject({ uri }),
)

test("/install serves the CLI installer, even to a signed-in browser", () =>
  expect(request("/install", { signedIn: true })).toMatchObject({ uri: "/ren/install.sh" }))

test("/onboard serves the coding agent's onboarding script, even to a signed-in browser", () =>
  expect(request("/onboard", { signedIn: true })).toMatchObject({ uri: "/onboard.md" }))

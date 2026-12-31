export * as Browser from "./browser.js"

import { chromium } from "@playwright/test"
import { fileURLToPath } from "node:url"
import { pageScript } from "../../src/generated/page-script.js"

const file = (path: string) => fileURLToPath(new URL(path, import.meta.url))

const bundle = async (path: string) => {
  const result = await Bun.build({
    entrypoints: [file(path)],
    target: "browser",
    format: "iife",
    define: { "process.env.NODE_ENV": JSON.stringify("development") },
  })
  return result.outputs[0]?.text() ?? ""
}

const systemChromium = "/usr/bin/chromium"

const html = (body: string, headers: Record<string, string> = {}) =>
  new Response(body, { headers: { "content-type": "text/html", ...headers } })
const javascript = (body: string) => new Response(body, { headers: { "content-type": "text/javascript" } })

export const make = async () => {
  const [hostPage, plainShop, reactShop, resolver] = await Promise.all([
    bundle("./host-page.ts"),
    bundle("../fixtures/plain-shop.ts"),
    bundle("../fixtures/react-shop.tsx"),
    bundle("./resolver-page.ts"),
  ])
  const plainPage = await Bun.file(file("../fixtures/plain-shop.html")).text()

  const host = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: (request) =>
      new URL(request.url).pathname === "/host.js"
        ? javascript(hostPage)
        : html(`<!doctype html><html lang="en"><body><script type="module" src="/host.js"></script></body></html>`),
  })
  const hostOrigin = `http://127.0.0.1:${host.port}`
  const annotated = (page: string) =>
    page.replace("<head>", () => `<head><script data-host-origin="${hostOrigin}">${pageScript}</script>`)

  const app = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: (request) => {
      const path = new URL(request.url).pathname
      if (path === "/plain-shop.js") return javascript(plainShop)
      if (path === "/react-shop.js") return javascript(reactShop)
      if (path === "/resolver.js") return javascript(resolver)
      if (path === "/resolver")
        return html(`<html><body><script src="/resolver.js" type="module"></script></body></html>`)
      if (path === "/react") return html(annotated(plainPage.replace("/plain-shop.js", "/react-shop.js")))
      if (path === "/strict") return html(annotated(plainPage), { "content-security-policy": "script-src 'self'" })
      return html(annotated(plainPage))
    },
  })
  const hasSystemChromium = await Bun.file(systemChromium).exists()
  const browser = await chromium.launch({
    ...(hasSystemChromium && { executablePath: systemChromium }),
    args: ["--no-sandbox"],
  })
  return {
    browser,
    hostOrigin,
    appOrigin: `http://127.0.0.1:${app.port}`,
    close: async () => {
      await browser.close()
      await Promise.all([host.stop(true), app.stop(true)])
    },
  }
}

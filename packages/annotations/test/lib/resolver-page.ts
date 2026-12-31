import { Identity } from "../../src/identity.js"
import { Resolve } from "../../src/resolve.js"
import type { Target } from "../../src/target.js"

const view = (route: string): Identity.View => ({
  route,
  readText: (text) => text.data,
  isVisible: (element) => element.checkVisibility(),
})

declare global {
  interface Window {
    capture: (html: string, selector: string, route?: string) => Target.Info
    resolve: (
      html: string,
      target: Target.Info,
      route?: string,
    ) => {
      readonly status: string
      readonly reason?: string
      readonly current?: string
      readonly mark?: string
    }
  }
}

window.capture = (html, selector, route = "/cart") => {
  document.body.innerHTML = html
  const element = document.querySelector(selector)
  if (!element) throw new Error(`No element matches ${selector}`)
  return Identity.capture(element, view(route))
}

window.resolve = (html, target, route = "/cart") => {
  document.body.innerHTML = html
  const result = Resolve.resolve(document, target, view(route))
  if (!("element" in result)) return result
  const mark = result.element.getAttribute("data-mark")
  return {
    status: result.status,
    ...(result.status === "changed" && { current: result.current }),
    ...(mark && { mark }),
  }
}

import { Page } from "./page.js"

const hostOrigin = document.currentScript?.getAttribute("data-host-origin")
if (hostOrigin && URL.parse(hostOrigin)?.origin === hostOrigin) {
  try {
    Page.start(hostOrigin)
  } catch {
    window.parent.postMessage({ annotations: 1, type: "unavailable", reason: "failed" }, hostOrigin)
  }
}

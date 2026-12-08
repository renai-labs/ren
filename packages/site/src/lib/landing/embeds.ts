const root = document.documentElement
const theme = () => (root.dataset.theme === "light" ? "light" : "dark")
const frames = () => [...document.querySelectorAll<HTMLIFrameElement>("[data-embed] iframe")]

function fit(host: HTMLElement) {
  const frame = host.querySelector("iframe")
  if (!frame || !host.dataset.width) return
  const width = Number(host.dataset.width)
  const height = Number(host.dataset.height)
  const box = host.getBoundingClientRect()
  const scale = Math.max(box.width / width, box.height / height)
  const focus = Number(host.dataset.focusX ?? 0.5)
  const x = Math.min(0, Math.max(box.width - width * scale, box.width / 2 - focus * width * scale))
  frame.style.transform = `translate(${x}px, ${(box.height - height * scale) / 2}px) scale(${scale})`
}

const resized = new ResizeObserver((entries) => {
  for (const entry of entries) if (entry.target instanceof HTMLElement) fit(entry.target)
})
function load(host: HTMLElement) {
  const frame = document.createElement("iframe")
  const query = new URLSearchParams(host.dataset.query)
  query.set("theme", theme())
  frame.title = host.dataset.label ?? ""
  frame.src = `${host.dataset.src}?${query}`
  if (host.dataset.width) {
    frame.tabIndex = -1
    frame.width = "1200"
    frame.height = host.dataset.height ?? ""
  } else frame.className = "size-full"
  host.append(frame)
  fit(host)
}

const hosts = [...document.querySelectorAll<HTMLElement>("[data-embed]")]
for (const host of hosts) resized.observe(host)

const start = () => {
  for (const host of hosts) load(host)
}
const idle = () => ("requestIdleCallback" in window ? requestIdleCallback(start, { timeout: 1000 }) : setTimeout(start))
if (document.readyState === "complete") idle()
else addEventListener("load", idle, { once: true })

addEventListener("message", (event: MessageEvent<unknown>) => {
  if (event.origin !== location.origin) return
  const frame = frames().find((item) => item.contentWindow === event.source)
  const data = event.data
  if (!frame?.parentElement || typeof data !== "object" || !data) return
  if ("rackHeight" in data && typeof data.rackHeight === "number")
    frame.parentElement.style.height = `${data.rackHeight}px`
  if (!("embedReady" in data) || data.embedReady !== true) return
  frame.parentElement.dataset.ready = ""
  frame.contentWindow?.postMessage({ theme: theme() }, location.origin)
})

document.addEventListener("ren-theme", () => {
  for (const frame of frames()) frame.contentWindow?.postMessage({ theme: theme() }, location.origin)
})

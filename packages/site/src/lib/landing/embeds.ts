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
  frame.style.transform = `translate(${(box.width - width * scale) / 2}px, ${(box.height - height * scale) / 2}px) scale(${scale})`
}

const resized = new ResizeObserver((entries) => {
  for (const entry of entries) if (entry.target instanceof HTMLElement) fit(entry.target)
})
const near = new IntersectionObserver(
  (entries) => {
    for (const entry of entries) {
      const host = entry.target
      if (!(host instanceof HTMLElement) || entry.isIntersecting === Boolean(host.firstElementChild)) continue
      if (!entry.isIntersecting) {
        host.replaceChildren()
        delete host.dataset.ready
        continue
      }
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
  },
  { rootMargin: "600px 0px" },
)
for (const host of document.querySelectorAll("[data-embed]")) {
  near.observe(host)
  resized.observe(host)
}

addEventListener("message", (event: MessageEvent<unknown>) => {
  const frame = frames().find((item) => item.contentWindow === event.source)
  const data = event.data
  if (!frame?.parentElement || typeof data !== "object" || !data) return
  if ("rackHeight" in data && typeof data.rackHeight === "number")
    frame.parentElement.style.height = `${data.rackHeight}px`
  if (!("rackHeight" in data || "embedReady" in data)) return
  frame.parentElement.dataset.ready = ""
  frame.contentWindow?.postMessage({ theme: theme() }, "*")
})

document.addEventListener("ren-theme", () => {
  for (const frame of frames()) frame.contentWindow?.postMessage({ theme: theme() }, "*")
})

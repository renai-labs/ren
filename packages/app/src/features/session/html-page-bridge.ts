export * as HtmlPageBridge from "./html-page-bridge.js"

export const maxPageBytes = 5 * 1024 * 1024

export const policy = [
  "default-src 'none'",
  "script-src 'unsafe-inline' https://cdn.jsdelivr.net https://unpkg.com https://cdnjs.cloudflare.com",
  "style-src 'unsafe-inline' https://fonts.googleapis.com https://cdn.jsdelivr.net",
  "font-src data: https://fonts.gstatic.com",
  "img-src data: blob:",
  "media-src data: blob:",
  "connect-src 'none'",
  "form-action 'none'",
  "frame-src 'none'",
  "base-uri 'none'",
].join("; ")

export const script = `(() => {
  const root = document.documentElement
  const defaults = document.createElement("style")
  defaults.textContent = ":where(html){box-sizing:border-box;padding:8px;background:var(--background);color:var(--foreground);font-family:var(--font-sans,system-ui,sans-serif);font-size:14px;line-height:1.5;-webkit-font-smoothing:antialiased;-webkit-text-size-adjust:100%;scrollbar-width:none}html::-webkit-scrollbar{display:none}:where(body){margin:0}:where(code,kbd,pre,samp){font-family:var(--font-mono,ui-monospace,monospace)}:where(:focus-visible){outline:2px solid var(--ring);outline-offset:-2px}:where(img:not(a[href] img,button img)){cursor:zoom-in}"
  document.head.append(defaults)
  const luminance = color => {
    if (!color.startsWith("rgb(")) return
    const [r, g, b] = color.slice(4, -1).split(",").map(channel => {
      const c = Number(channel) / 255
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
    })
    return 0.2126 * r + 0.7152 * g + 0.0722 * b
  }
  const canvas = defaults.sheet.cssRules[0].style
  const send = (message) => parent.postMessage(message, "*")
  let last = -1
  let themed = false
  const measure = () => {
    if (!themed) return
    const height = Math.ceil(root.scrollHeight > root.clientHeight ? root.scrollHeight : root.getBoundingClientRect().height)
    if (height === last) return
    last = height
    send({ type: "size", height })
  }
  addEventListener("message", (event) => {
    if (event.source !== parent) return
    const message = event.data
    if (message?.type === "theme") {
      Object.entries(message.vars).forEach(([name, value]) => root.style.setProperty(name, String(value)))
      root.style.colorScheme = message.scheme
      canvas.backgroundColor = "var(--background)"
      const body = getComputedStyle(document.body)
      if (body.backgroundColor === "rgba(0, 0, 0, 0)" && body.backgroundImage === "none") {
        const ink = luminance(body.color)
        const paper = luminance(getComputedStyle(root).backgroundColor)
        if ((Math.max(ink, paper) + 0.05) / (Math.min(ink, paper) + 0.05) < 4.5)
          canvas.backgroundColor = ink < 0.179 ? "white" : "black"
      }
      themed = true
    }
    if (message?.type === "zoom") root.style.zoom = String(message.level)
    requestAnimationFrame(measure)
  })
  addEventListener("click", (event) => {
    const target = event.target instanceof Element ? event.target : null
    const link = target?.closest("a[href]")
    const href = link?.getAttribute("href")
    if (link && href && !href.startsWith("#")) {
      event.preventDefault()
      send({ type: "open-link", href })
      return
    }
    const image = target?.closest("img")
    if (image) send({ type: "open-image", src: image.currentSrc || image.src, alt: image.alt })
  }, true)
  addEventListener("DOMContentLoaded", () => {
    const observer = new ResizeObserver(measure)
    observer.observe(root)
    observer.observe(document.body)
    send({ type: "ready" })
  })
  addEventListener("load", measure)
})()`

export function trackHeaderSolid(element: Element | null) {
  const root = document.documentElement
  const edge = Number.parseFloat(getComputedStyle(root).getPropertyValue("--header-height"))
  const sync = () => {
    const box = element?.getBoundingClientRect()
    root.toggleAttribute("data-header-solid", Boolean(box && box.top < edge && box.bottom > edge))
  }
  addEventListener("scroll", sync, { passive: true })
  sync()
}

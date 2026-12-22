import { bodyRanges, findPattern } from "@ren/ui/find-bar"
import { useEffect, useEffectEvent, useRef, useState } from "react"
import { renderAsync } from "docx-preview"
import { Platform } from "../../platform/platform.js"
import { PagedView, usePages } from "./page-field.js"
import { useRead } from "./worker-call.js"
import { pageScale, type PreviewProps } from "./preview.js"

const hitName = "ren-file-hit"
const activeName = "ren-file-active"

const makeSafe = (root: Element) => {
  for (const link of root.querySelectorAll("a[href]")) {
    const href = link.getAttribute("href") ?? ""
    if (!href.startsWith("#") && URL.parse(href)?.protocol !== "https:") link.removeAttribute("href")
  }
  for (const image of root.querySelectorAll("img"))
    if (!/^(?:blob|data):/u.test(image.getAttribute("src") ?? "")) image.removeAttribute("src")
}

export function DocxView(props: PreviewProps) {
  const platform = Platform.usePlatform()
  const pages = useRef<HTMLDivElement>(null)
  const rendered = useRead(
    [props.bytes],
    async (bytes, _, cleanup) => {
      const host = pages.current
      if (!host) return
      const page = document.createElement("div")
      page.className = "contents"
      host.append(page)
      cleanup(() => page.remove())
      await renderAsync(bytes, page, undefined, { inWrapper: false, renderComments: false })
      if (!page.isConnected) return
      makeSafe(page)
      const sections = page.querySelectorAll<HTMLElement>(":scope > section")
      if (!sections[0]) throw new Error("No pages")
      for (const [index, section] of sections.entries()) section.dataset["page"] = String(index + 1)
      return { sections, width: sections[0].offsetWidth }
    },
    props,
  )
  const view = usePages(rendered?.sections ?? 0)
  const [hits, setHits] = useState<ReadonlyArray<Range>>([])
  const count = useEffectEvent(props.onCount)
  useEffect(() => {
    const found =
      rendered && props.query && pages.current
        ? bodyRanges(pages.current, findPattern(props.query, "giu"), "style")
        : []
    setHits(found)
    count(found.length)
  }, [rendered, props.query])
  useEffect(() => {
    const active = hits[props.active]
    CSS.highlights.set(hitName, new Highlight(...hits.filter((range) => range !== active)))
    CSS.highlights.set(activeName, new Highlight(...(active ? [active] : [])))
    active?.startContainer.parentElement?.scrollIntoView({ block: "center" })
    return () => {
      CSS.highlights.delete(hitName)
      CSS.highlights.delete(activeName)
    }
  }, [hits, props.active])
  const zoom =
    rendered && (view.box.width > 0 || props.zoom !== "fit") ? pageScale(props.zoom, rendered.width, view.box.width) : 1
  return (
    <PagedView {...view}>
      <div
        ref={pages}
        onClickCapture={(event) => {
          const link = event.target instanceof Element ? event.target.closest("a[href]") : null
          const href = link?.getAttribute("href")
          if (!href) return
          event.preventDefault()
          if (href.startsWith("#"))
            event.currentTarget.querySelector(`[id="${CSS.escape(href.slice(1))}"]`)?.scrollIntoView()
          else platform.openExternal(href)
        }}
        className="mx-auto flex w-max flex-col gap-3 [&_section]:bg-white [&_section]:shadow-sm"
        // oxlint-disable-next-line react/forbid-dom-props -- the zoom level is a number the user picks
        style={{ zoom, visibility: rendered ? "visible" : "hidden" }}
      />
    </PagedView>
  )
}

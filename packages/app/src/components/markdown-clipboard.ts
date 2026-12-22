import { fromDom } from "hast-util-from-dom"
import { toMdast } from "hast-util-to-mdast"
import { gfmToMarkdown } from "mdast-util-gfm"
import { toMarkdown } from "mdast-util-to-markdown"

const removed =
  'button, textarea, select, script, style, template, svg, [hidden], [aria-hidden="true"], .sr-only, [data-slot="code-block-header"], input:not([type="checkbox"])'
const boldSelector = '[data-streamdown="strong"]'
const wrappers = `a, b, blockquote, del, em, h1, h2, h3, h4, h5, h6, i, kbd, ol, s, strong, table, tbody, td, th, thead, tr, ul, ${boldSelector}`

const keptAttributes = new Set(["alt", "colspan", "rowspan", "start"])
const markdownOptions = { bullet: "-" as const, extensions: [gfmToMarkdown()] }

const allowedUrls = new Map([
  ["A:href", new Set(["http:", "https:", "mailto:"])],
  ["IMG:src", new Set(["http:", "https:"])],
])

const sanitizeAttributes = (element: Element) => {
  for (const name of element.getAttributeNames()) {
    if (keptAttributes.has(name)) continue
    const protocols = allowedUrls.get(`${element.tagName}:${name}`)
    if (!protocols?.has(URL.parse(element.getAttribute(name) ?? "")?.protocol ?? "")) element.removeAttribute(name)
  }
}

function wrap(tag: keyof HTMLElementTagNameMap, ...children: (Node | string)[]) {
  const element = document.createElement(tag)
  element.append(...children)
  return element
}

function codeBlock(scope: ParentNode, language?: string) {
  const lines = scope.querySelectorAll('[data-slot="code-block-line"]')
  const text = lines.length
    ? Array.from(lines, (line) => line.textContent.replace(/\n$/u, "")).join("\n")
    : scope.textContent
  const code = wrap("code", (text ?? "").replace(/\n$/u, ""))
  if (language) code.className = `language-${language}`
  return wrap("pre", code)
}

export function markdownClipboard(root: Element, range: Range) {
  const ancestor = range.commonAncestorContainer
  if (range.collapsed || !root.contains(ancestor)) return null
  const start = ancestor instanceof Element ? ancestor : ancestor.parentElement

  const code = start?.closest("pre") ?? start?.closest("code")
  if (code && root.contains(code)) {
    const copy = code.tagName === "PRE" ? codeBlock(range.cloneContents()) : wrap("code", range.toString())
    return copy.textContent ? { text: copy.textContent, html: copy.outerHTML } : null
  }
  return richClipboard(root, range, start)
}

function richClipboard(root: Element, range: Range, start: Element | null) {
  let content: Node = range.cloneContents()
  for (let element = start; element && element !== root; element = element.parentElement) {
    if (!element.matches(wrappers)) continue
    const wrapper = element.cloneNode(false)
    wrapper.appendChild(content)
    content = wrapper
  }
  const container = wrap("div", content)
  for (const bold of container.querySelectorAll(boldSelector)) bold.replaceWith(wrap("strong", ...bold.childNodes))
  for (const mention of container.querySelectorAll<HTMLElement>("[data-app-mention], [data-mention-text]")) {
    mention.replaceWith(mention.dataset.mentionText ?? `@${mention.dataset.appMention}`)
  }
  for (const block of container.querySelectorAll<HTMLElement>('[data-slot="code-block"]')) {
    block.replaceWith(codeBlock(block, block.dataset.language))
  }
  for (const element of container.querySelectorAll(removed)) element.remove()
  const boxes = container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')
  for (const box of boxes) box.toggleAttribute("checked", box.checked)
  const text = toMarkdown(toMdast(fromDom(container)), markdownOptions).trim()
  for (const box of boxes) box.remove()
  for (const element of container.querySelectorAll("*")) sanitizeAttributes(element)
  return { text, html: container.innerHTML }
}

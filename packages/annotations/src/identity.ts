export * as Identity from "./identity.js"

import { getRole } from "dom-accessibility-api"
import type { Target } from "./target.js"

export interface View {
  readonly route: string
  readonly readText: (text: Text) => string
  readonly isVisible: (element: Element) => boolean
}

interface Name {
  readonly label: string
  readonly source?: Element
}

const maximumLabelLength = 120
const stableAttributes = ["data-testid", "data-test-id", "data-test", "data-cy", "id"]
const buttonInputs = "input[type='submit' i], input[type='button' i], input[type='reset' i], input[type='image' i]"
const fields =
  "input, textarea, select, [contenteditable]:not([contenteditable='false' i]), [role='textbox'], [role='searchbox'], [role='combobox'], [role='spinbutton'], [role='slider']"
const controls =
  "a[href], button, summary, [role='button'], [role='link'], [role='tab'], [role='menuitem'], [role='option'], [role='checkbox'], [role='radio'], [role='switch']"
const silent = "script, style, noscript, template, datalist, iframe, object, [aria-hidden='true' i]"
const inline =
  "a, abbr, b, bdi, bdo, cite, code, data, del, dfn, em, font, i, ins, kbd, mark, q, s, samp, small, span, strong, sub, sup, time, tspan, u, var, wbr"
const headings = "h1, h2, h3, h4, h5, h6, [role='heading'], legend, caption"

const textRoles = new Set(["paragraph", "strong", "emphasis", "code", "term", "definition", "time", "legend", "status"])
const rowRoles = new Set(["listitem", "row", "article", "option", "treeitem"])
const regionRoles = new Set([
  "alertdialog",
  "complementary",
  "dialog",
  "form",
  "grid",
  "group",
  "list",
  "menu",
  "navigation",
  "region",
  "search",
  "table",
  "tablist",
  "tabpanel",
  "toolbar",
])
const pageRoles = new Set(["banner", "contentinfo", "document", "figure", "main", "rowgroup"])

const isElement = (node: Node): node is Element => node.nodeType === Node.ELEMENT_NODE
const isText = (node: Node): node is Text => node.nodeType === Node.TEXT_NODE

export const clean = (text: string) => text.replaceAll(/\s+/g, " ").trim()

const shorten = (text: string) =>
  text.length > maximumLabelLength ? `${text.slice(0, maximumLabelLength - 1).trimEnd()}…` : text

const parentOf = (element: Element) => {
  const root = element.getRootNode()
  return element.parentElement ?? (root instanceof ShadowRoot ? root.host : null)
}

export const ancestorsOf = (element: Element): ReadonlyArray<Element> => {
  const parent = parentOf(element)
  return parent && !parent.matches("html, body") ? [parent, ...ancestorsOf(parent)] : []
}

const closest = (element: Element, selector: string) =>
  [element, ...ancestorsOf(element)].find((ancestor) => ancestor.matches(selector))

export const elementsIn = (root: ParentNode): ReadonlyArray<Element> =>
  [...root.querySelectorAll("*")].flatMap((element) =>
    element.shadowRoot ? [element, elementsIn(element.shadowRoot)].flat() : element,
  )

const isField = (element: Element) => element.matches(fields) && !element.matches(buttonInputs)

export const fieldOf = (element: Element) => [element, ...ancestorsOf(element)].findLast(isField)

const isControl = (element: Element) => element.matches(controls)

export const controlOf = (element: Element) => ancestorsOf(element).find(isControl)

const ownTexts = (element: Element) => [...element.childNodes].filter(isText)

const textOf = (node: Node, view: View): string => {
  if (isText(node)) return view.readText(node)
  if (!isElement(node) || node.matches(silent) || isField(node)) return ""
  const label = node.getAttribute("aria-label") || node.getAttribute("alt")
  if (label) return ` ${label} `
  const text = Array.from((node.shadowRoot ?? node).childNodes, (child) => textOf(child, view)).join("")
  return node.matches(inline) ? text : ` ${text} `
}

export const plainText = (element: Element): Text | undefined => {
  if (fieldOf(element) || closest(element, `${silent}, svg, option`)) return undefined
  const texts = ownTexts(element).filter((text) => clean(text.data) !== "")
  const hasOtherText = [...element.children].some((child) => clean(child.textContent) !== "")
  return texts.length === 1 && !hasOtherText ? texts.at(0) : undefined
}

const roleOf = (element: Element, view: View) => {
  const role = getRole(element)
  if (role && textRoles.has(role)) return "text"
  if (role && !["presentation", "none", "generic"].includes(role)) return role.slice(0, 60)
  if (element.matches("svg, img, picture, canvas")) return "img"
  if (element.matches("video, audio")) return "video"
  if (isField(element)) return "textbox"
  return ownTexts(element).some((text) => clean(view.readText(text)) !== "") ? "text" : "group"
}

const givenName = (element: Element, view: View) => {
  const referenced = (element.getAttribute("aria-labelledby") ?? "").split(/\s+/).flatMap((id) => {
    const label = id === "" ? null : element.ownerDocument.querySelector(`#${CSS.escape(id)}`)
    return label ? [textOf(label, view)] : []
  })
  return clean(referenced.join(" ")) || clean(element.getAttribute("aria-label") ?? "")
}

const attributeName = (element: Element, names: ReadonlyArray<string>) =>
  names.map((name) => clean(element.getAttribute(name) ?? "")).find((value) => value !== "") ?? ""

const fieldName = (element: Element, view: View) => {
  const labels =
    element instanceof HTMLInputElement ||
    element instanceof HTMLTextAreaElement ||
    element instanceof HTMLSelectElement
      ? Array.from(element.labels ?? [], (label) => textOf(label, view)).join(" ")
      : ""
  return clean(labels) || attributeName(element, ["placeholder", "aria-placeholder", "title"])
}

const containerName = (element: Element, view: View, options: { readonly isRow: boolean }): Name => {
  const given = givenName(element, view)
  if (given !== "") return { label: given }
  const inside = elementsIn(element)
  const isShown = (each: Element) => view.isVisible(each) && !closest(each, silent)
  const titles = options.isRow ? `${headings}, th` : headings
  const hasWords = (text: Text) => /\p{L}/u.test(view.readText(text))
  const isReadable = (each: Element) =>
    ownTexts(each).some(hasWords) && !fieldOf(each) && !closest(each, "button, [role='button']") && isShown(each)
  const source =
    inside.find((each) => each.matches(titles) && isShown(each)) ?? (options.isRow && inside.find(isReadable))
  if (source) return { label: clean(textOf(source, view)), source }
  if (!options.isRow) return { label: "" }
  const own = ownTexts(element).find(hasWords)
  if (own) return { label: clean(view.readText(own)) }
  const image = inside.find((each) => each.matches("img[alt]:not([alt=''])") && isShown(each))
  return image ? { label: clean(image.getAttribute("alt") ?? ""), source: image } : { label: "" }
}

const isRow = (element: Element, role: string) => {
  if (rowRoles.has(role)) return true
  if (role !== "group" || element.matches("fieldset, details, optgroup") || element.childElementCount === 0)
    return false
  const shape = Array.from(element.children, (child) => child.localName).join()
  const className = element.getAttribute("class") ?? ""
  const next = element.nextElementSibling
  const previous = element.previousElementSibling
  return [next, previous, next?.nextElementSibling, previous?.previousElementSibling].some(
    (neighbour) =>
      neighbour?.localName === element.localName &&
      (neighbour.getAttribute("class") ?? "") === className &&
      (className !== "" || Array.from(neighbour.children, (child) => child.localName).join() === shape),
  )
}

const contentName = (element: Element, view: View) => {
  if (element instanceof HTMLInputElement && element.matches(buttonInputs)) {
    return clean(element.type === "image" ? element.alt : element.value)
  }
  if (fieldOf(element)) return fieldName(element, view)
  return attributeName(element, ["alt"]) || clean(textOf(element, view)) || attributeName(element, ["title"])
}

const labelOf = (element: Element, role: string, view: View) => {
  const isNamedRow = rowRoles.has(role) || role === "group"
  if (isNamedRow || regionRoles.has(role) || pageRoles.has(role)) {
    return containerName(element, view, { isRow: isNamedRow }).label
  }
  return givenName(element, view) || contentName(element, view)
}

export const own = (element: Element, view: View) => {
  const role = roleOf(element, view)
  return { role, label: shorten(labelOf(element, role, view)) }
}

export const isStable = (value: string) =>
  value.length <= maximumLabelLength &&
  !/^\d|\d$/.test(value) &&
  !/:r[\da-z]*:|«|»|_r_|@|\s/i.test(value) &&
  !/^(?:radix|headlessui|mui|react-aria|react-select|downshift|ember|chakra|mantine)\b/i.test(value) &&
  !value.split(/[-_:.]/).some((part) => part.length >= 8 && /\d/.test(part) && /^[\da-f]+$/i.test(part)) &&
  !value.split(/[-_:.]/).some((part) => part.length >= 16 && /\d/.test(part))

const stableIdsOf = (element: Element) =>
  stableAttributes.flatMap((name) => {
    const value = element.getAttribute(name)
    return value && isStable(value) ? [value] : []
  })

export const hasStableId = (element: Element, stableId: string) => stableIdsOf(element).includes(stableId)

const uniqueStableId = (element: Element, scope: ParentNode) => {
  const inside = elementsIn(scope)
  return stableIdsOf(element).find((id) => inside.filter((each) => hasStableId(each, id)).length === 1)
}

export const contextOf = (element: Element, view: View) => {
  for (const ancestor of ancestorsOf(element)) {
    const role = roleOf(ancestor, view)
    const repeats = isRow(ancestor, role)
    if (!repeats && !(regionRoles.has(role) && getRole(ancestor))) continue
    const name = containerName(ancestor, view, { isRow: repeats })
    const isNamedByElement = name.source && [name.source, ...ancestorsOf(name.source)].includes(element)
    if (name.label !== "" && !isNamedByElement) {
      return { element: ancestor, role, label: shorten(name.label), isRow: repeats }
    }
  }
  return null
}

export type Context = ReturnType<typeof contextOf>

export const isSameContext = (parent: Target.Parent | undefined, context: Context) => {
  if (!parent || !context) return !parent && !context
  if (parent.role !== context.role) return false
  if (parent.stableId && stableIdsOf(context.element).length > 0) return hasStableId(context.element, parent.stableId)
  return parent.label === context.label
}

export const isWithinRowNamed = (element: Element, label: string, view: View) =>
  ancestorsOf(element).some((ancestor) => shorten(containerName(ancestor, view, { isRow: true }).label) === label)

export const isInRow = (element: Element, view: View) =>
  [element, ...ancestorsOf(element)].some((each) => isRow(each, roleOf(each, view)))

export const conflicts = (element: Element, target: Target.Info) => {
  const ids = stableIdsOf(element)
  return Boolean(target.stableId) && ids.length > 0 && !ids.includes(target.stableId ?? "")
}

export const isSame = (left: Target.Info, right: Target.Info) =>
  left.route === right.route &&
  left.role === right.role &&
  left.label === right.label &&
  left.stableId === right.stableId &&
  left.parent?.role === right.parent?.role &&
  left.parent?.label === right.parent?.label

export const capture = (element: Element, view: View): Target.Info => {
  const context = contextOf(element, view) ?? undefined
  const document = element.ownerDocument
  const scope = context?.element ?? document
  const stableId = uniqueStableId(element, scope)
  const parentStableId = context && uniqueStableId(context.element, document)
  const name = own(element, view)
  const parent = context && {
    role: context.role,
    label: context.label,
    ...(parentStableId && { stableId: parentStableId }),
  }
  const hasTwin = elementsIn(scope).some((each) => {
    if (each === element || !view.isVisible(each) || roleOf(each, view) !== name.role) return false
    return own(each, view).label === name.label && isSameContext(parent, contextOf(each, view))
  })
  return {
    route: view.route,
    ...name,
    ...(stableId && { stableId }),
    ...(!stableId && hasTwin && { isRepeated: true }),
    ...(parent && { parent }),
  }
}

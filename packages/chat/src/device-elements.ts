export * as DeviceElements from "./device-elements.js"

import type { PreviewDevice } from "@ren/schema/preview-device"
import type { PreviewNote } from "@ren/schema/preview-note"

type Element = PreviewDevice.Element

const almost = 0.002

const wholeScreen = 0.9

const areaOf = (element: Element) => element.frame.width * element.frame.height

const holds = (outer: Element, inner: Element) =>
  areaOf(outer) > areaOf(inner) &&
  outer.frame.x <= inner.frame.x + almost &&
  outer.frame.y <= inner.frame.y + almost &&
  outer.frame.x + outer.frame.width >= inner.frame.x + inner.frame.width - almost &&
  outer.frame.y + outer.frame.height >= inner.frame.y + inner.frame.height - almost

export const isNamed = (element: Element) => element.label !== "" || Boolean(element.stableId)

export const selectable = (tree: PreviewDevice.Tree) =>
  tree.elements
    .filter((element) => isNamed(element) || areaOf(element) < wholeScreen)
    .toSorted((one, other) => areaOf(other) - areaOf(one))

export const around = (tree: PreviewDevice.Tree, element: Element) =>
  tree.elements.reduce<Element | undefined>(
    (closest, each) =>
      isNamed(each) && holds(each, element) && (!closest || areaOf(each) < areaOf(closest)) ? each : closest,
    undefined,
  )

const identityOf = (tree: PreviewDevice.Tree, element: Element) => {
  const stableId = element.stableId
  const isUnique = stableId && tree.elements.filter((each) => each.stableId === stableId).length === 1
  return { role: element.role, label: element.label, ...(isUnique && { stableId }) }
}

const isSame = (
  one: { readonly role: string; readonly label: string; readonly stableId?: string } | undefined,
  other: { readonly role: string; readonly label: string; readonly stableId?: string } | undefined,
) => one?.role === other?.role && one?.label === other?.label && one?.stableId === other?.stableId

const routeOf = (tree: PreviewDevice.Tree, app: string) => tree.screen || app

export const matching = (
  tree: PreviewDevice.Tree,
  target: Pick<PreviewNote.Target, "role" | "label" | "stableId" | "parent">,
): ReadonlyArray<Element> => {
  const stableId = target.stableId
  if (stableId) return tree.elements.filter((each) => each.stableId === stableId)
  return tree.elements.filter((each) => {
    if (each.role !== target.role || each.label !== target.label) return false
    const parent = around(tree, each)
    return isSame(parent && identityOf(tree, parent), target.parent)
  })
}

export const targetOf = (tree: PreviewDevice.Tree, element: Element, app: string): PreviewNote.Target => {
  const parent = around(tree, element)
  const target = { ...identityOf(tree, element), ...(parent && { parent: identityOf(tree, parent) }) }
  return {
    route: routeOf(tree, app),
    ...target,
    ...(matching(tree, target).length > 1 && { isRepeated: true }),
  }
}

// oxlint-disable-next-line ren/no-comments -- Another screen of the app says nothing about an element of this one.
export const issueOf = (
  tree: PreviewDevice.Tree | null,
  target: PreviewNote.Target,
  app: string,
): PreviewNote.Issue | undefined => {
  if (!tree || routeOf(tree, app) !== target.route) return { status: "unchecked" }
  const found = matching(tree, target)
  const element = found.at(0)
  if (!element) return { status: "missing" }
  if (found.length > 1) return target.isRepeated ? undefined : { status: "ambiguous" }
  return element.label === target.label ? undefined : { status: "changed", current: element.label }
}

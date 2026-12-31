export * as Resolve from "./resolve.js"

import { Identity } from "./identity.js"
import { Route } from "./route.js"
import type { Target } from "./target.js"

export type Result =
  | { readonly status: "found" | "moved"; readonly element: Element }
  | { readonly status: "changed"; readonly element: Element; readonly current: string }
  | { readonly status: "missing"; readonly reason?: "route" | "hidden" }
  | { readonly status: "ambiguous" }

const selected = (root: ParentNode, target: Target.Info) => {
  if (!target.selector || target.selector.includes(">>")) return null
  try {
    return root.querySelector(target.selector)
  } catch {
    return null
  }
}

const isSelected = (root: ParentNode, target: Target.Info, element: Element) =>
  selected(root, target)?.contains(element) === true

const isLoneRow = (root: ParentNode, target: Target.Info, element: Element, view: Identity.View) =>
  target.parent?.role === "group" &&
  isSelected(root, target, element) &&
  Identity.isWithinRowNamed(element, target.parent.label, view)

const matched = (root: ParentNode, target: Target.Info, element: Element, view: Identity.View): Result => {
  const own = Identity.own(element, view)
  if (own.role !== target.role || own.label !== target.label) return { status: "changed", element, current: own.label }
  const hasMoved = selected(root, target) && !isSelected(root, target, element)
  return { status: hasMoved ? "moved" : "found", element }
}

const chosen = (
  root: ParentNode,
  target: Target.Info,
  candidates: ReadonlyArray<Element>,
  view: Identity.View,
): Result | undefined => {
  if (candidates.length === 0) return undefined
  const visible = candidates.filter((element) => view.isVisible(element))
  if (visible.length > 1) return { status: "ambiguous" }
  const only = visible.at(0)
  return only ? matched(root, target, only, view) : { status: "missing", reason: "hidden" }
}

export const resolve = (root: ParentNode, target: Target.Info, view: Identity.View): Result => {
  if (!Route.isSamePage(target.route, view.route)) return { status: "missing", reason: "route" }
  const elements = Identity.elementsIn(root)
  const stableId = target.stableId
  const byStableId = stableId
    ? elements.filter(
        (element) =>
          Identity.hasStableId(element, stableId) &&
          Identity.isSameContext(target.parent, Identity.contextOf(element, view)),
      )
    : []
  const identified = chosen(root, target, byStableId, view)
  if (identified) return identified
  if (target.label === "" && !target.parent) return { status: "missing" }
  const named = elements.filter((element) => {
    if (Identity.conflicts(element, target)) return false
    const own = Identity.own(element, view)
    return own.role === target.role && own.label === target.label
  })
  const inContext = named.filter((element) => Identity.isSameContext(target.parent, Identity.contextOf(element, view)))
  const candidates =
    inContext.length > 0 ? inContext : named.filter((element) => isLoneRow(root, target, element, view))
  if (target.isRepeated && candidates.length > 0) return { status: "ambiguous" }
  return chosen(root, target, candidates, view) ?? { status: "missing" }
}

export const holds = (root: ParentNode, target: Target.Info, element: Element, view: Identity.View): Result => {
  if (!Route.isSamePage(target.route, view.route)) return { status: "missing", reason: "route" }
  if (!view.isVisible(element)) return { status: "missing", reason: "hidden" }
  if (Identity.conflicts(element, target)) return { status: "missing" }
  const context = Identity.contextOf(element, view)
  const isInRow = Identity.isInRow(element, view)
  const isSameRegion = !isInRow && target.parent?.role === context?.role
  if (!isSameRegion && !Identity.isSameContext(target.parent, context)) return { status: "missing" }
  const result = matched(root, target, element, view)
  return result.status === "changed" && isInRow && !target.stableId ? { status: "missing" } : result
}

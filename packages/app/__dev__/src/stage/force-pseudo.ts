import type { Force } from "../protocol.js"

/**
 * Shows every element in one interactive state at once, for review. CSS cannot be told that an element is hovered,
 * so each rule with the pseudo-class gets a twin whose selector matches under `html[data-stage-force]` instead.
 */
const pseudo: Record<Exclude<Force, "">, ReadonlyArray<string>> = {
  hover: [":hover"],
  focus: [":focus-visible", ":focus-within", ":focus"],
  active: [":active"],
}

const done = new WeakMap<CSSStyleSheet, Set<string>>()

function twin(selector: string, names: ReadonlyArray<string>, force: string) {
  const always = `:is(html[data-stage-force="${force}"] *)`
  return names.reduce((result, name) => result.replaceAll(new RegExp(`${name}(?![\\w-])`, "gu"), always), selector)
}

function walk(container: CSSStyleSheet | CSSGroupingRule | CSSStyleRule, names: ReadonlyArray<string>, force: string) {
  const rules = container.cssRules
  for (let index = rules.length - 1; index >= 0; index -= 1) {
    const rule = rules[index]
    if (rule instanceof CSSStyleRule) {
      if (names.some((name) => rule.selectorText.includes(name)) && !rule.selectorText.includes("data-stage-force")) {
        const text = rule.cssText
        const brace = text.indexOf("{")
        try {
          container.insertRule(`${twin(rule.selectorText, names, force)} ${text.slice(brace)}`, index + 1)
        } catch {
          continue
        }
      } else if (rule.cssRules.length > 0) walk(rule, names, force)
    } else if ("cssRules" in (rule as CSSGroupingRule)) {
      walk(rule as CSSGroupingRule, names, force)
    }
  }
}

let observing = false

export function applyForce(force: Force) {
  if (!force) {
    document.documentElement.removeAttribute("data-stage-force")
    return
  }
  document.documentElement.setAttribute("data-stage-force", force)
  const run = () => {
    const active = document.documentElement.getAttribute("data-stage-force") as Exclude<Force, ""> | null
    if (!active) return
    for (const sheet of document.styleSheets) {
      const seen = done.get(sheet) ?? new Set<string>()
      if (seen.has(active)) continue
      seen.add(active)
      done.set(sheet, seen)
      try {
        walk(sheet, pseudo[active], active)
      } catch {
        continue
      }
    }
  }
  run()
  if (observing) return
  observing = true
  new MutationObserver(run).observe(document.head, { childList: true })
}

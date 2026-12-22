export * as ChatKeys from "./chat-keys.js"

export type Press = Pick<
  KeyboardEvent,
  "key" | "metaKey" | "ctrlKey" | "shiftKey" | "altKey" | "repeat" | "isComposing"
>

export const apple = /Mac|iPhone|iPad/u.test(navigator.userAgent)

export type Action = "send" | "sendOther" | "stop" | "historyUp" | "historyDown" | "chooseModel"

const arrows = { ArrowUp: "historyUp", ArrowDown: "historyDown" } as const
const plain = new Map(Object.entries({ ...arrows, Enter: "send", Escape: "stop" } as const))
const mod = new Map(Object.entries({ Enter: "sendOther", "'": "chooseModel" } as const))
const modified = (press: Pick<Press, "metaKey" | "ctrlKey">) => press.metaKey || press.ctrlKey

function shortcut(press: React.KeyboardEvent, context: { apple: boolean }): Action | "swallow" | undefined {
  if (press.altKey || press.shiftKey || (press.ctrlKey && press.metaKey)) return
  if (!modified(press)) return plain.get(press.key)
  if (press.ctrlKey && press.key.toLowerCase() === "g") return "stop"
  if (press.metaKey !== context.apple) return
  const action = mod.get(press.key)
  if (!press.repeat) return action
  if (action === "chooseModel") return
  return action === "sendOther" ? "swallow" : action
}

export function intent(
  press: React.KeyboardEvent,
  context: { apple: boolean; running: boolean; shell?: string | undefined },
): Action | "exitShell" | "swallow" | undefined {
  const key = press.key
  if (context.shell !== undefined) {
    if (key === "ArrowUp" || key === "ArrowDown") return arrows[key]
    if ((key === "Escape" && !context.running) || (key === "Backspace" && !context.shell)) return "exitShell"
  }
  const action = shortcut(press, context)
  return action === "stop" && !context.running ? undefined : action
}

export const toggleShell = (event: KeyboardEvent) =>
  event.key.toLowerCase() === "x" && event.shiftKey && modified(event) && !event.altKey

const fields = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])'
const layers = 'dialog, [role="dialog"], [role="alertdialog"], [role^="menu"], [role="listbox"], search'
const controls =
  'button, a[href], summary, [role="button"], [role="link"], [role="tab"], [role="checkbox"], [role="switch"]'

type Capture = "type" | "focus" | "jump" | "pageUp" | "pageDown"

const pages: Readonly<Record<string, Capture>> = { PageUp: "pageUp", PageDown: "pageDown" }
const printable = (key: string, target: Element | null) =>
  key.length === 1 && !(key === " " && target?.closest(controls))

function navigation(
  press: Press,
  target: Element | null,
  context: { readonly composer: boolean },
): Capture | undefined {
  if (press.metaKey ? press.key === "ArrowDown" : press.ctrlKey && press.key === "End") return "jump"
  if (context.composer) return modified(press) || press.shiftKey ? undefined : pages[press.key]
  if (modified(press)) return press.key.toLowerCase() === "v" ? "type" : undefined
  return printable(press.key, target) ? "type" : undefined
}

export function capture(
  press: Press,
  target: Element | null,
  context: { readonly composer: boolean },
): Capture | undefined {
  if (press.isComposing || press.altKey || target?.closest(layers)) return undefined
  if (press.ctrlKey && !press.metaKey && press.key.toLowerCase() === "l") return "focus"
  if (!context.composer && target?.closest(fields)) return undefined
  return navigation(press, target, context)
}

import { useDeferredValue, useEffect, useEffectEvent, useRef, useState } from "react"
import { IconChevronDown, IconChevronUp, IconHistory, IconX } from "@tabler/icons-react"
import { Button } from "#components/button"
import { Size } from "#components/size"
import { InputGroupAddon, InputGroupButton, SearchField } from "#components/input-group"

export type FindBarProps = {
  value: string
  onValueChange: (value: string) => void
  count: number
  active: number
  match?: { row: string; occurrence: number } | undefined
  focus: number
  more?: boolean
  loadingHistory?: boolean
  label?: string
  scope?: () => Element | ShadowRoot | null | undefined
  onStep: (delta: number) => void
  onSearchEarlier?: () => void
  onClose: () => void
}

const hitName = "ren-find-hit"
const activeName = "ren-find-active"
const unsearchable = '.katex-mathml, [data-streamdown="mermaid-block"]'
const seekFrames = 12
const steps: Readonly<Record<string, number>> = { Enter: 1, ShiftEnter: -1, ArrowDown: 1, ArrowUp: -1 }
const special = /[.*+?^${}()|[\]\\]/g

export const findPattern = (query: string, flags = "gi") => new RegExp(query.replaceAll(special, "\\$&"), flags)

export const occurrences = (text: string, needle: string) => {
  if (!needle) return 0
  const lower = text.toLowerCase()
  let count = 0
  for (let at = lower.indexOf(needle); at >= 0; at = lower.indexOf(needle, at + needle.length)) count++
  return count
}

export function* textMatches(parts: readonly string[], pattern: RegExp) {
  let index = 0
  let start = 0
  const at = (offset: number) => {
    while (index + 1 < parts.length && start + (parts[index]?.length ?? 0) <= offset) {
      start += parts[index]?.length ?? 0
      index++
    }
    return { index, offset: offset - start }
  }
  for (const match of parts.join("").matchAll(pattern))
    yield { first: at(match.index), last: at(match.index + match[0].length - 1) }
}

export const bodyRanges = (body: Node, pattern: RegExp, exclude = unsearchable) => {
  const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT, (node) =>
    node.parentElement?.closest(exclude) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT,
  )
  const nodes: Text[] = []
  for (let node = walker.nextNode(); node instanceof Text; node = walker.nextNode()) nodes.push(node)
  const ranges: Range[] = []
  const parts = nodes.map((node) => node.data)
  for (const { first, last } of textMatches(parts, pattern)) {
    const start = nodes[first.index]
    const end = nodes[last.index]
    if (!start || !end) continue
    const range = document.createRange()
    range.setStart(start, first.offset)
    range.setEnd(end, last.offset + 1)
    ranges.push(range)
  }
  return ranges
}

type Search = Pick<FindBarProps, "value" | "onValueChange" | "active" | "count" | "onStep" | "onClose">

export function useFindResults<T>(matches: (query: string) => readonly T[]) {
  const [find, setFind] = useState<Pick<FindBarProps, "value" | "active" | "focus">>()
  const opener = useRef<Element | null>(null)
  const query = useDeferredValue(find?.value.trim().toLowerCase() ?? "")
  const hits = find && query ? matches(query) : []
  const count = hits.length
  const active = find && find.active < count ? find.active : 0
  const open = () => {
    if (!find) opener.current = document.activeElement
    setFind((previous) => ({ value: "", active: 0, ...previous, focus: (previous?.focus ?? 0) + 1 }))
  }
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key.toLowerCase() !== "f" || !(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return
    event.preventDefault()
    event.stopPropagation()
    open()
  }
  const search = find && {
    ...find,
    count,
    active,
    onValueChange: (value: string) => setFind({ ...find, value, active: 0 }),
    onStep: (delta: number) => setFind({ ...find, active: count ? (active + delta + count) % count : 0 }),
    onClose: () => {
      setFind(undefined)
      if (opener.current instanceof HTMLElement) opener.current.focus()
    },
  }
  return { open, onKeyDown, search, match: hits.at(active) }
}

export function useFindInput(focus: number) {
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    input.current?.focus()
    input.current?.select()
  }, [focus])
  return input
}

export function FindControls({
  ref,
  preview,
  ...props
}: Search & { label: string; ref: React.Ref<HTMLInputElement>; preview?: boolean }) {
  const field = preview
    ? { groupClassName: "h-7 w-72", placeholder: "Find" }
    : {
        type: "search",
        groupClassName: "bg-popover shadow-overlay",
        className: "[&::-webkit-search-cancel-button]:appearance-none",
      }
  const total = props.count
  const position = preview ? `${props.active + 1} of ${total}` : `${Math.min(props.active + 1, total)}/${total}`
  const empty = preview ? "No matches" : "No results"
  const query = props.value.trim()
  const button = (name: string, Icon: typeof IconChevronUp, delta?: number) => (
    <InputGroupButton
      size="icon-xs"
      aria-label={name}
      className={preview ? undefined : "text-muted-foreground"}
      disabled={delta !== undefined && !total}
      onMouseDown={!preview && delta === undefined ? (event) => event.preventDefault() : undefined}
      onClick={delta === undefined ? props.onClose : () => props.onStep(delta)}
    >
      <Icon />
    </InputGroupButton>
  )
  const status = total ? position : empty
  const Count = preview ? "span" : "output"
  return (
    <SearchField
      {...field}
      ref={ref}
      label={props.label}
      value={props.value}
      onChange={props.onValueChange}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return
        if (event.key === "Escape") {
          event.preventDefault()
          if (preview) event.stopPropagation()
          return props.onClose()
        }
        if (preview ? event.key !== "Enter" : event.altKey || event.metaKey || event.ctrlKey) return
        const delta = steps[event.shiftKey && event.key === "Enter" ? "ShiftEnter" : event.key]
        if (delta === undefined) return
        event.preventDefault()
        props.onStep(delta)
      }}
    >
      <InputGroupAddon align="inline-end">
        {preview || query ? (
          <Count aria-live="polite" className="text-xs font-normal text-muted-foreground tabular-nums">
            {query && status}
          </Count>
        ) : null}
        {button("Previous match", IconChevronUp, -1)}
        {button("Next match", IconChevronDown, 1)}
        {button(preview ? "Hide find" : "Close find", IconX)}
      </InputGroupAddon>
    </SearchField>
  )
}

export function FindBar(props: FindBarProps) {
  const input = useFindInput(props.focus)
  const query = props.value.trim()
  const row = props.match?.row
  const occurrence = props.match?.occurrence ?? -1

  const rootOf = useEffectEvent(() =>
    props.scope
      ? props.scope()
      : input.current
          ?.closest('[data-slot="message-scroller"]')
          ?.querySelector('[data-slot="message-scroller-viewport"]'),
  )
  const key = props.scope ? "data-line" : "data-row-key"
  const label = props.label ?? "Find in chat"

  useEffect(() => {
    const root = rootOf()
    if (!root || !query) return
    const pattern = findPattern(query)
    const registry = typeof CSS === "undefined" ? undefined : CSS.highlights
    const selector = `[${key}]`
    let cache = new WeakMap<Element, Range[]>()
    let seeking = row === undefined ? 0 : seekFrames + 1
    const paint = (name: string, ranges: Range[]) => registry?.set(name, new Highlight(...ranges))
    const frame = Size.frame(() => {
      const hits: Range[] = []
      const active: Range[] = []
      let selected: Element | undefined
      for (const element of root.querySelectorAll(selector)) {
        let ranges = cache.get(element)
        if (!ranges) {
          ranges =
            key === "data-line"
              ? bodyRanges(element, pattern)
              : [...element.querySelectorAll("[data-searchable]")].flatMap((body) => bodyRanges(body, pattern))
          cache.set(element, ranges)
        }
        const start = hits.length
        hits.push(...ranges)
        if (element.getAttribute(key) !== row) continue
        selected ??= element
        if (occurrence >= 0) active.push(...hits.splice(start + occurrence, 1))
      }
      paint(hitName, hits)
      paint(activeName, active)
      if (!seeking) return
      if (!selected) {
        if (--seeking) frame.schedule()
        return
      }
      seeking = 0
      const target = active[0]?.startContainer.parentElement ?? selected
      target.scrollIntoView({ block: "center" })
    })
    const observer = new MutationObserver((records) => {
      for (const { target } of records) {
        const changed = (target instanceof Element ? target : target.parentElement)?.closest(selector)
        if (changed) cache.delete(changed)
        else {
          cache = new WeakMap<Element, Range[]>()
          break
        }
      }
      frame.schedule()
    })
    observer.observe(root, { childList: true, subtree: true, characterData: true })
    frame.schedule()
    return () => {
      observer.disconnect()
      frame.cancel()
      registry?.delete(hitName)
      registry?.delete(activeName)
    }
  }, [query, row, occurrence, key])

  return (
    <div className="flex w-80 flex-col items-end gap-2">
      <search aria-label={label} className="w-full">
        <FindControls {...props} ref={input} label={label} />
      </search>
      {props.more ? (
        <Button
          variant="outline"
          size="sm"
          className="bg-popover shadow-overlay"
          disabled={props.loadingHistory}
          onClick={props.onSearchEarlier}
        >
          <IconHistory />
          Search earlier messages
        </Button>
      ) : null}
    </div>
  )
}

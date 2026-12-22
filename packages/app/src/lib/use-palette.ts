import { useState, type KeyboardEvent } from "react"

export const cycle = <T>(rows: ReadonlyArray<T>, current: T, delta: number) =>
  rows.length ? rows.at((rows.indexOf(current) + delta + rows.length) % rows.length) : undefined

type Selection<A> = {
  key: (row: A) => string
  selected?: string | undefined
  pick: (row: A) => void
}

export function usePalette<A extends object>(
  label: string,
  rows: ReadonlyArray<A>,
  options: Selection<A> & {
    value: string
    onChange: (value: string) => void
    reveal?: (row: A, anchor: HTMLElement) => void
    onMove?: () => void
    onKey?: (key: string, current: A) => boolean
  },
) {
  const [active, setActive] = useState<string>()
  const byKey = (key?: string) => (key === undefined ? undefined : rows.find((row) => options.key(row) === key))
  const current = byKey(active) ?? byKey(options.selected) ?? rows.at(0)
  const move = (delta: number, input: HTMLInputElement) => {
    if (!current) return
    const next = cycle(rows, current, delta)
    if (!next) return
    const id = options.key(next)
    setActive(id)
    options.onMove?.()
    requestAnimationFrame(() => {
      const element = input
        .closest('[data-dialog="palette"]:not([data-closed])')
        ?.querySelector<HTMLElement>(`[data-row="${CSS.escape(id)}"][data-active]`)
      element?.scrollIntoView({ block: "nearest" })
      if (element) options.reveal?.(next, element)
    })
  }
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return
    if (event.key === "ArrowDown" || event.key === "ArrowUp")
      move(event.key === "ArrowDown" ? 1 : -1, event.currentTarget)
    else if (event.key === "Enter" && current) options.pick(current)
    else if (!current || !options.onKey?.(event.key, current)) return
    event.preventDefault()
  }
  const onChange = (value: string) => {
    options.onChange(value)
    setActive(undefined)
  }
  return {
    setActive,
    row: (row: A) => {
      const id = options.key(row)
      return {
        id,
        active: current === row,
        selected: options.selected === id,
        onPoint: () => setActive(id),
        onPick: () => options.pick(row),
      }
    },
    input: { label, value: options.value, onKeyDown, onChange },
    reset: () => onChange(""),
  }
}

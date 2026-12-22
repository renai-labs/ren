import { createContext, use, useId, useState, type ReactNode } from "react"
import { IconAdjustmentsHorizontal, IconArchive, IconCopy, IconListCheck, IconTrash, IconX } from "@tabler/icons-react"
import { Button, IconButton } from "@ren/ui/button"
import { Checkbox } from "@ren/ui/checkbox"
import { toast } from "@ren/ui/sonner"
import { useCopy } from "../lib/use-copy.js"
import { Keyboard } from "../platform/keyboard.js"
import { createPortal } from "react-dom"
import { PageRoot } from "./page.js"
import { RowMenu, type RowMenuItem } from "./row-menu.js"

type Selection = {
  group: string
  selected: ReadonlySet<string>
  toggle: (id: string, options: { checked: boolean; range: boolean }) => void
}
const Scope = createContext<Selection | null>(null)
const empty = { ids: new Set<string>() }

export function RowCheck(props: { id: string; name: string }) {
  const selection = use(Scope)
  if (!selection) return null
  return (
    <Checkbox
      data-row-check={selection.group}
      aria-label={`Select ${props.name}`}
      aria-keyshortcuts="X"
      checked={selection.selected.has(props.id)}
      onMouseDown={(event) => {
        if (event.shiftKey) event.preventDefault()
      }}
      onClick={(event) => event.stopPropagation()}
      onCheckedChange={(checked, details) =>
        selection.toggle(props.id, { checked, range: details.event instanceof MouseEvent && details.event.shiftKey })
      }
    />
  )
}

export type RowActions<Row> = {
  label: string
  name: (row: Row) => string
  remove?: {
    action: "Archive" | "Delete" | "Remove" | "Revoke"
    allowed?: (row: Row) => boolean
    description: string
    run: (rows: Row[]) => void | Promise<unknown>
  }
  copy?: Record<string, (row: Row) => string | null | undefined>
  actions?: (rows: Row[]) => readonly RowMenuItem[]
  quick?: (rows: Row[], clear: () => void) => ReactNode
  groups?: (rows: Row[], clear: () => void) => ReactNode
}

function SelectionMenu<Row>(props: { options: RowActions<Row>; rows: Row[]; clear: () => void }) {
  const copy = useCopy()
  const options = props.options
  const rows = props.rows
  const copies = copy
    ? Object.entries(options.copy ?? {}).map(([label, value]) => ({
        label,
        icon: IconCopy,
        disabled: rows.some((row) => !value(row)),
        onSelect: () => copy(rows.map(value).join("\n"), "Copied to clipboard"),
      }))
    : []
  const items: RowMenuItem[] = [...copies, ...(options.actions?.(rows) ?? [])]
  const remove = options.remove
  if (remove && (!remove.allowed || rows.every(remove.allowed))) {
    const target = rows.length === 1 && rows[0] ? `“${options.name(rows[0])}”` : `${rows.length} ${options.label}`
    const action = remove.action
    items.push({
      label: action,
      icon: action === "Archive" ? IconArchive : IconTrash,
      confirm: { title: `${action} ${target}?`, description: remove.description, action },
      onSelect: () => remove.run(rows),
    })
  }
  return (
    <RowMenu
      label="Actions"
      side="top"
      trigger={<Button variant="outline" size="sm" />}
      before={options.groups?.(rows, props.clear)}
      items={items}
      onChoose={props.clear}
    >
      <IconAdjustmentsHorizontal data-icon="inline-start" />
      Actions
    </RowMenu>
  )
}

function selectionKey(event: KeyboardEvent) {
  if (event.defaultPrevented || event.isComposing || event.altKey || Keyboard.typing(event.target)) return
  if (event.target instanceof Element && event.target.closest('[role="menu"], [role="dialog"], [role="listbox"]'))
    return
  if (event.key === "Escape") return "clear"
  if (event.ctrlKey || event.metaKey) return event.key.toLowerCase() === "a" ? "all" : undefined
  if (event.key === "x") return "toggle"
  return
}

export function RowSelection<Row>(
  props: RowActions<Row> & {
    rows: readonly Row[]
    id: (row: Row) => string
    children: ReactNode
  },
) {
  const group = useId()
  const page = use(PageRoot)
  const [selection, setSelection] = useState<{ ids: ReadonlySet<string>; anchor?: string }>(empty)
  const selected = selection.ids
  const rows = selected.size
    ? [...new Map(props.rows.filter((row) => selected.has(props.id(row))).map((row) => [props.id(row), row])).values()]
    : []
  if (rows.length < selected.size) setSelection({ ids: new Set(rows.map(props.id)) })
  const clear = () => setSelection(empty)
  const all = () => setSelection({ ids: new Set(props.rows.map(props.id)) })
  const toggle: Selection["toggle"] = (id, options) => {
    const anchor = options.range ? selection.anchor : undefined
    const from = anchor ? props.rows.findIndex((row) => props.id(row) === anchor) : -1
    const to = from < 0 ? -1 : props.rows.findIndex((row) => props.id(row) === id)
    const range = from < 0 ? [id] : props.rows.slice(Math.min(from, to), Math.max(from, to) + 1).map(props.id)
    const ids = new Set(selected)
    for (const key of range) {
      if (options.checked) ids.add(key)
      else ids.delete(key)
    }
    setSelection({ ids, anchor: from < 0 ? id : (anchor ?? id) })
  }
  Keyboard.useKeyDown((event) => {
    if (!page || event.repeat) return
    const key = selectionKey(event)
    if (!key) return
    if (key === "clear") return clear()
    const find = (state: string) =>
      page.querySelector<HTMLElement>(`:is(tr,[data-slot=task-row],[data-slot=board-card]):${state} [data-row-check]`)
    const row = find("hover") ?? find("focus-within")
    const check = row ?? page.querySelector<HTMLElement>("[data-row-check]")
    if (check?.dataset.rowCheck !== group || check.closest("[inert]")) return
    if (key === "all") all()
    else if (row) row.click()
    else return
    event.preventDefault()
  })
  return (
    <Scope value={{ group, selected, toggle }}>
      {props.children}
      {rows.length && page
        ? createPortal(
            <section aria-label={`Selected ${props.label}`} data-slot="selection-bar">
              <output className="ps-3 pe-0.5 font-medium tabular-nums">{rows.length} selected</output>
              {props.quick?.(rows, clear)}
              <SelectionMenu rows={rows} options={props} clear={clear} />
              <IconButton
                icon={IconListCheck}
                aria-label={`Select all ${props.label}`}
                disabled={props.rows.every((row) => selected.has(props.id(row)))}
                onClick={all}
              />
              <IconButton icon={IconX} aria-label="Clear selection" onClick={clear} />
            </section>,
            page,
          )
        : null}
    </Scope>
  )
}

export async function applyToRows<Row>(rows: readonly Row[], change: (row: Row) => Promise<unknown>, success: string) {
  let failed = 0
  for (let i = 0; i < rows.length; i += 6) {
    // oxlint-disable-next-line no-await-in-loop -- keep large selections from starting hundreds of writes at once
    const results = await Promise.allSettled(rows.slice(i, i + 6).map(change))
    failed += results.filter((result) => result.status === "rejected").length
  }
  if (failed) toast.error(`${failed} of ${rows.length} couldn’t be changed`)
  else toast.success(success)
}

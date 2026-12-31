import { describe, expect, test } from "bun:test"
import { Schema } from "effect"
import { WorkspaceTabs } from "../src/workspace-tabs.js"

const file = (path: string) => ({ kind: "files", file: { path } }) as const

const checkout = { kind: "preview", previewID: "prv_checkout", name: "Checkout" } as const

const nameOf = (tab: WorkspaceTabs.Tab) => `${tab.file?.path ?? tab.label}${tab.isTemporary ? "*" : ""}`

const names = (state: WorkspaceTabs.State) => state.tabs.map(nameOf)

const activeName = (state: WorkspaceTabs.State) => {
  const tab = WorkspaceTabs.active(state)
  return tab && nameOf(tab)
}

const idOf = (state: WorkspaceTabs.State, name: string) => state.tabs.find((tab) => nameOf(tab) === name)?.id ?? ""

const openAll = (...resources: ReadonlyArray<WorkspaceTabs.Resource>) =>
  resources.reduce(
    (state, resource) => WorkspaceTabs.open(state, resource, { isKept: true }),
    WorkspaceTabs.restore(undefined),
  )

describe("WorkspaceTabs", () => {
  test("an empty workspace shows New tab, and what opens from it takes its place", () => {
    const empty = WorkspaceTabs.restore(undefined)
    expect(names(empty)).toEqual(["New tab"])
    expect(names(WorkspaceTabs.open(empty, checkout))).toEqual(["Checkout"])
  })

  test("files, changes and activity share one temporary tab beside the running resources", () => {
    const running = WorkspaceTabs.open(WorkspaceTabs.restore(undefined), checkout)
    const read = ["a.ts", "b.ts", "c.ts", "d.ts", "e.ts"].reduce(
      (state, path) => WorkspaceTabs.open(state, file(path)),
      running,
    )
    expect(names(read)).toEqual(["Checkout", "e.ts*"])
    expect(names(WorkspaceTabs.open(read, { kind: "changes" }))).toEqual(["Checkout", "Changes*"])
    expect(names(WorkspaceTabs.open(read, { kind: "terminal" }))).toEqual(["Checkout", "e.ts*", "Terminal"])
  })

  test("a kept tab stays, and the next file opens a new temporary tab", () => {
    const read = WorkspaceTabs.open(openAll(checkout), file("total.ts"))
    const kept = WorkspaceTabs.keep(read, read.active)
    const next = WorkspaceTabs.open(kept, file("cart.ts"))
    expect(names(next)).toEqual(["Checkout", "total.ts", "cart.ts*"])
    expect(names(WorkspaceTabs.open(next, file("cart.ts"), { isKept: true }))).toEqual([
      "Checkout",
      "total.ts",
      "cart.ts",
    ])
  })

  test("opening an open resource focuses its tab and keeps it kept", () => {
    const state = openAll(checkout, file("a.ts"), { kind: "browser" })
    const focused = WorkspaceTabs.open(state, file("a.ts"))
    expect(names(focused)).toEqual(["Checkout", "a.ts", "Browser"])
    expect(activeName(focused)).toBe("a.ts")
    expect(activeName(WorkspaceTabs.open(focused, checkout))).toBe("Checkout")
  })

  test("+ opens one New tab, and choosing an open resource there closes it", () => {
    const state = WorkspaceTabs.open(WorkspaceTabs.open(openAll(checkout), { kind: "new" }), { kind: "new" })
    expect(names(state)).toEqual(["Checkout", "New tab"])
    expect(names(WorkspaceTabs.open(state, checkout))).toEqual(["Checkout"])
  })

  test("another terminal gets the first free name", () => {
    const another = { kind: "terminal", isAnother: true } as const
    const two = openAll(another, another)
    expect(names(two)).toEqual(["Terminal", "Terminal 2"])
    const closed = WorkspaceTabs.close(two, [idOf(two, "Terminal")])
    expect(names(WorkspaceTabs.open(closed, another))).toEqual(["Terminal 2", "Terminal"])
    expect(names(WorkspaceTabs.open(closed, { kind: "terminal" }))).toEqual(["Terminal 2"])
  })

  test("closing the active tab activates its neighbour, and closing the last one shows New tab", () => {
    const state = openAll(checkout, file("a.ts"), file("b.ts"))
    const active = WorkspaceTabs.select(state, idOf(state, "a.ts"))
    const closed = WorkspaceTabs.close(active, [active.active])
    expect(activeName(closed)).toBe("b.ts")
    expect(activeName(WorkspaceTabs.close(closed, [closed.active]))).toBe("Checkout")
    const all = WorkspaceTabs.close(
      closed,
      closed.tabs.map((tab) => tab.id),
    )
    expect(names(all)).toEqual(["New tab"])
    expect(activeName(all)).toBe("New tab")
  })

  test("reopening restores closed tabs at their places, the newest first", () => {
    const state = openAll(checkout, file("a.ts"), file("b.ts"))
    const closed = WorkspaceTabs.close(state, WorkspaceTabs.others(state, idOf(state, "a.ts")))
    expect(names(closed)).toEqual(["a.ts"])
    const once = WorkspaceTabs.reopen(closed)
    expect(names(once)).toEqual(["a.ts", "b.ts"])
    expect(names(WorkspaceTabs.reopen(once))).toEqual(["Checkout", "a.ts", "b.ts"])
    expect(WorkspaceTabs.canReopen(WorkspaceTabs.reopen(once))).toBe(false)
  })

  test("reopening skips a resource that is open again, and never adds a second temporary tab", () => {
    const state = WorkspaceTabs.open(openAll(checkout), file("a.ts"))
    const closed = WorkspaceTabs.close(state, [state.active])
    expect(WorkspaceTabs.canReopen(WorkspaceTabs.open(closed, file("a.ts")))).toBe(false)
    expect(names(WorkspaceTabs.reopen(WorkspaceTabs.open(closed, file("b.ts"))))).toEqual(["Checkout", "a.ts", "b.ts*"])
  })

  test("only the newest closed tabs can come back", () => {
    const paths = Array.from({ length: WorkspaceTabs.closedLimit + 5 }, (_, index) => `${index}.ts`)
    const state = openAll(...paths.map(file))
    const closed = WorkspaceTabs.close(
      state,
      state.tabs.map((tab) => tab.id),
    )
    expect(closed.closed).toHaveLength(WorkspaceTabs.closedLimit)
  })

  test("a tab moves by one step or to the place where it is dropped", () => {
    const state = openAll(checkout, file("a.ts"), file("b.ts"))
    const last = idOf(state, "b.ts")
    expect(names(WorkspaceTabs.moveBy(state, last, -1))).toEqual(["Checkout", "b.ts", "a.ts"])
    expect(names(WorkspaceTabs.moveBy(state, last, 1))).toEqual(["Checkout", "a.ts", "b.ts"])
    expect(names(WorkspaceTabs.move(state, last, 0))).toEqual(["b.ts", "Checkout", "a.ts"])
  })

  test("a preview that a person closed stays closed until they ask for it", () => {
    const state = openAll(checkout)
    const closed = WorkspaceTabs.close(state, [state.active])
    expect(WorkspaceTabs.canShow(closed, checkout.previewID)).toBe(false)
    expect(WorkspaceTabs.canShow(closed, "prv_admin")).toBe(true)
    const asked = WorkspaceTabs.open(closed, checkout)
    expect(asked.closedPreviews).toEqual([])
    expect(WorkspaceTabs.canShow(asked, "prv_admin")).toBe(false)
  })

  test("a saved workspace comes back with its order, its active tab and its closed previews", () => {
    const state = WorkspaceTabs.open(openAll(file("a.ts"), checkout, { kind: "browser" }), file("b.ts"))
    const closed = WorkspaceTabs.close(state, [idOf(state, "Checkout")])
    const saved = Schema.decodeUnknownSync(Schema.fromJsonString(WorkspaceTabs.Saved))(
      JSON.stringify(WorkspaceTabs.save(closed)),
    )
    const restored = WorkspaceTabs.restore(saved)
    expect(names(restored)).toEqual(["a.ts", "Browser", "b.ts*"])
    expect(activeName(restored)).toBe("b.ts*")
    expect(restored.closedPreviews).toEqual([checkout.previewID])
  })

  test("a workspace saved before temporary tabs were shared still opens", () => {
    const saved = Schema.decodeUnknownSync(WorkspaceTabs.Saved)({
      tabs: [
        { id: "1", kind: "changes", label: "Changes" },
        { id: "2", kind: "files", label: "Files", file: { path: "a.ts", preview: false } },
        { id: "3", kind: "files", label: "Files", file: { path: "b.ts", preview: true, line: 4 } },
      ],
      active: "2",
    })
    const restored = WorkspaceTabs.restore(saved)
    expect(names(restored)).toEqual(["Changes", "a.ts", "b.ts*"])
    expect(activeName(restored)).toBe("a.ts")
  })

  test("the tab of a platform waits, once, until the preview of that platform takes its place", () => {
    const empty = WorkspaceTabs.restore(undefined)
    const android = { kind: "platform", platform: "android" } as const
    const asked = WorkspaceTabs.open(WorkspaceTabs.open(empty, android), android)
    expect(asked.tabs.map((tab) => tab.label)).toEqual(["Android"])
    expect(WorkspaceTabs.restore(WorkspaceTabs.save(asked)).tabs.at(0)?.platform).toBe("android")
    const web = WorkspaceTabs.open(asked, { ...checkout, platform: "web" })
    expect(web.tabs.map((tab) => tab.kind)).toEqual(["platform", "preview"])
    const live = WorkspaceTabs.open(asked, {
      kind: "preview",
      previewID: "prv_pixel",
      name: "Pixel 9",
      platform: "android",
    })
    expect(live.tabs.map((tab) => tab.label)).toEqual(["Pixel 9"])
    expect(WorkspaceTabs.active(live)?.kind).toBe("preview")
  })
})

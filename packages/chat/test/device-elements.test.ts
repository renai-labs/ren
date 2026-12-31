import { expect, test } from "bun:test"
import { Preview } from "@ren/schema/preview"
import type { PreviewDevice } from "@ren/schema/preview-device"
import type { PreviewNote } from "@ren/schema/preview-note"
import { Struct } from "effect"
import { DeviceElements, PreviewNotes } from "../src/index.js"

const app = "Pixel 9"

const element = (
  label: string,
  more: Partial<Pick<PreviewDevice.Element, "role" | "stableId">> & { readonly y?: number } = {},
): PreviewDevice.Element => ({
  role: more.role ?? "button",
  label,
  ...(more.stableId && { stableId: more.stableId }),
  frame: { x: 0.1, y: more.y ?? 0.1, width: 0.2, height: 0.05 },
})

const screen = (elements: ReadonlyArray<PreviewDevice.Element>, name = "Cart"): PreviewDevice.Tree => ({
  screen: name,
  elements,
})

const pay = element("Pay")
const total = element("€12", { role: "text", stableId: "total", y: 0.3 })
const cart = screen([pay, total])
const remove = [element("Remove", { y: 0.5 }), element("Remove", { y: 0.7 })]

const issueOf = (tree: PreviewDevice.Tree | null, target: PreviewNote.Target) =>
  DeviceElements.issueOf(tree, target, app)

test("a note on a device fits its element, or says how the screen changed", () => {
  const onPay = DeviceElements.targetOf(cart, pay, app)
  const onTotal = DeviceElements.targetOf(cart, total, app)
  expect(issueOf(cart, onPay)).toBeUndefined()
  expect(issueOf(screen([element("Pay", { y: 0.8 })]), onPay)).toBeUndefined()
  expect(issueOf(screen([total]), onPay)).toEqual({ status: "missing" })
  expect(issueOf(screen([pay, element("Pay", { y: 0.9 })]), onPay)).toEqual({ status: "ambiguous" })
  expect(issueOf(screen([element("€15", { role: "text", stableId: "total" })]), onTotal)).toEqual({
    status: "changed",
    current: "€15",
  })
})

test("a note on one of several equal elements stays, and one on another screen is not judged", () => {
  const list = screen(remove)
  const first = remove[0] ?? pay
  expect(issueOf(list, DeviceElements.targetOf(list, first, app))).toBeUndefined()
  const onPay = DeviceElements.targetOf(cart, pay, app)
  expect(issueOf(screen([], "Home"), onPay)).toEqual({ status: "unchecked" })
  expect(issueOf(null, onPay)).toEqual({ status: "unchecked" })
})

const noteOf = (number: number, target: PreviewNote.Target, previewID = Preview.ID.create()): PreviewNote.Info => ({
  id: PreviewNotes.createID(),
  number,
  previewID,
  preview: app,
  target,
})

test("notes are checked against one fresh look at each device, and each news stops a send once", async () => {
  const previewID = Preview.ID.create()
  const notes = [
    noteOf(1, DeviceElements.targetOf(cart, pay, app), previewID),
    noteOf(2, DeviceElements.targetOf(cart, total, app), previewID),
    noteOf(3, DeviceElements.targetOf(cart, total, app)),
  ]
  const looked: Array<string> = []
  const look = async (id: string) => {
    looked.push(id)
    return id === previewID ? screen([total]) : null
  }
  const checked = await PreviewNotes.checked(notes, look)
  expect(looked).toHaveLength(2)
  expect(checked.map(({ issue }) => issue?.status)).toEqual(["missing", undefined, "unchecked"])
  expect(PreviewNotes.problemOf(checked)).toContain("the element of note 1")
  const known = checked.map(({ issue, note }) => (issue ? Struct.assign(note, { issue }) : note))
  expect(PreviewNotes.problemOf(await PreviewNotes.checked(known, look))).toBeUndefined()
})

test("Ren reads that nobody could check the element", () => {
  const note = noteOf(1, DeviceElements.targetOf(cart, pay, app))
  const unchecked: PreviewNote.Info = Struct.assign(note, { issue: { status: "unchecked" } as const })
  expect(PreviewNotes.format(unchecked, "Make it green")).toContain("Read the screen first")
})

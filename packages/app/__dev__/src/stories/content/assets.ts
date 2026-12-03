import { fail, recorded, type MockRequest } from "../../kit/mock/fetch.js"
import type { Play } from "../../kit/play.js"
import reviewShot from "../../../../../site/src/assets/docs/tasks/review.dark.png?url"
import catalogShot from "../../../../../site/src/assets/docs/apps/catalog.dark.png?url"
import flowShot from "../../../../../site/src/assets/docs/factory/flow.dark.png?url"
import tableShot from "../../../../../site/src/assets/docs/chats/table.dark.png?url"
import reportPdf from "../../../../../e2e/tests/fixtures/report.pdf?url"
import memoDocx from "../../../../../e2e/tests/fixtures/memo.docx?url"
import deckPptx from "../../../../../e2e/tests/fixtures/deck.pptx?url"
import sheetXlsx from "../../../../../e2e/tests/fixtures/sheet.xlsx?url"
import clipWebm from "../../../../../e2e/tests/fixtures/clip.webm?url"

const absolute = (path: string) => new URL(path, window.location.origin).href

export const screenshots = {
  review: () => absolute(reviewShot),
  catalog: () => absolute(catalogShot),
  flow: () => absolute(flowShot),
  table: () => absolute(tableShot),
}

export const documents = {
  pdf: () => absolute(reportPdf),
  docx: () => absolute(memoDocx),
  pptx: () => absolute(deckPptx),
  xlsx: () => absolute(sheetXlsx),
  webm: () => absolute(clipWebm),
}

export const missingImage = () => absolute("/__dev__/missing-image.png")

export function toneWav(seconds = 2) {
  const rate = 8000
  const samples = rate * seconds
  const bytes = new Uint8Array(44 + samples)
  const view = new DataView(bytes.buffer)
  const ascii = (offset: number, value: string) =>
    [...value].forEach((char, index) => view.setUint8(offset + index, char.charCodeAt(0)))
  ascii(0, "RIFF")
  view.setUint32(4, 36 + samples, true)
  ascii(8, "WAVE")
  ascii(12, "fmt ")
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, rate, true)
  view.setUint32(28, rate, true)
  view.setUint16(32, 1, true)
  view.setUint16(34, 8, true)
  ascii(36, "data")
  view.setUint32(40, samples, true)
  for (let index = 0; index < samples; index++)
    bytes[44 + index] = 128 + Math.round(60 * Math.sin((2 * Math.PI * 330 * index) / rate) * Math.exp(-index / rate))
  return URL.createObjectURL(new Blob([bytes], { type: "audio/wav" }))
}

export const textUrl = (mime: string, body: string) => URL.createObjectURL(new Blob([body], { type: mime }))

export const driveLink = (url: string) => ({ url, expiresAt: "2027-01-01T00:00:00.000Z" })

const appIds: Readonly<Record<string, string>> = {
  github: "app_01M8BC2C8JCC6XMGDGC41MSMGV",
  linear: "app_01M8BC2CM4PV33PYPRFFCD6KHD",
  figma: "app_01M8BC2C4YFB2BB4K3KT693CNG",
}

export const appBySlug = async (request: MockRequest) => {
  const id = appIds[request.params["slug"] ?? ""]
  return id ? recorded(`GET /apps/${id}`) : fail("NotFoundError", "No app with that name.")
}

export async function holdToast(play: Play) {
  const toast = await play.find("[data-sonner-toast]", 6000)
  await play.hover(toast)
}

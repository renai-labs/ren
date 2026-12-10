export * as ModelTypes from "./model-types.js"

export const labels: ReadonlyArray<readonly [string, string]> = [
  ["chat", "Chat"],
  ["image", "Image"],
  ["speech", "Voice"],
  ["transcription", "Transcription"],
  ["realtime", "Realtime"],
  ["video", "Video"],
  ["decision", "Decisions"],
]

export const labelOf = (type: string) => labels.find((each) => each[0] === type)?.[1] ?? type

const total = (counts: Readonly<Record<string, number>>) => Object.values(counts).reduce((sum, count) => sum + count, 0)

const countText = (count: number) => (count === 1 ? "1 model" : `${count} models`)

export const summary = (counts: Readonly<Record<string, number>>) => {
  const shown = labels.filter((each) => (counts[each[0]] ?? 0) > 0)
  if (shown.length < 2) return countText(total(counts))
  return shown.map((each) => `${counts[each[0]]} ${each[1].toLowerCase()}`).join(" · ")
}

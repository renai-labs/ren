import { expect, test } from "bun:test"
import { StoredJson } from "../src/session/stored-json.js"

const raw = String.raw

test.each<readonly [string, string]>([
  [`${raw`plain \"text\" \n\u00e9`} 🚀`, `plain "text" \né 🚀`],
  [raw`\ud83d\ude80 \uD83D\uDE80`, "🚀 🚀"],
  [raw`x\ud83dx\uD83Dx\ude80x\uDE80`, "x�x�x�x�"],
  [raw`\ud83d\ud83d\ude80\ude80`, "�🚀�"],
  [raw`\ude80\ud83d`, "��"],
  [raw`\u0000\u0000`, "��"],
  [raw`C:\\u0000 \\ud83d\ude80 \ud83d\\ude80`, "C:\\u0000 \\ud83d� �\\ude80"],
  [raw`\\\u0000 \\\\ud83d`, "\\� \\\\ud83d"],
])("a stored JSON text has only what Postgres refuses replaced by U+FFFD: %s", (json, value) => {
  const cleaned = StoredJson.clean(`{"a":"${json}"}`)
  expect(JSON.parse(cleaned).a).toBe(value)
  expect(cleaned.length).toBe(json.length + 8)
})

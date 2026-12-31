import { expect } from "bun:test"
import { Database } from "@ren/db/database"
import { Testing } from "@ren/db/testing"
import { sql } from "drizzle-orm"
import { Effect } from "effect"
import { StoredJson } from "../src/session/stored-json.js"
import { testEffect } from "./lib/effect.js"

const it = testEffect(Testing.layer)

const raw = String.raw

const read = Effect.fnUntraced(function* (json: string) {
  const database = yield* Database.Service
  const rows = yield* database.db
    .select({ value: sql<string>`${StoredJson.jsonb(sql`stored.json`)} ->> 'a'` })
    .from(sql`(select ${json}::text as json) stored`)
  return rows.at(0)?.value
})

it.live("a stored JSON text is read as jsonb, and only what Postgres refuses becomes U+FFFD", () =>
  Effect.gen(function* () {
    const cases: ReadonlyArray<readonly [string, string]> = [
      [`${raw`plain \"text\" \n\u00e9`} 🚀`, `plain "text" \né 🚀`],
      [raw`\ud83d\ude80 \uD83D\uDE80`, "🚀 🚀"],
      [raw`x\ud83dx\uD83Dx\ude80x\uDE80`, "x�x�x�x�"],
      [raw`\ud83d\ud83d\ude80\ude80`, "�🚀�"],
      [raw`\ude80\ud83d`, "��"],
      [raw`\u0000\u0000`, "��"],
      [raw`C:\\u0000 \\ud83d\ude80 \ud83d\\ude80`, "C:\\u0000 \\ud83d� �\\ude80"],
      [raw`\\\u0000 \\\\ud83d`, "\\� \\\\ud83d"],
    ]
    yield* Effect.forEach(cases, ([json, value]) =>
      read(`{"a":"${json}"}`).pipe(Effect.map((found) => expect(found).toBe(value))),
    )
  }),
)

it.live(
  "a message of a megabyte with many such escapes is read quickly",
  () =>
    Effect.gen(function* () {
      const found = yield* read(`{"a":"${raw`some text \\ \ud83d\ude80 \ude80 `.repeat(40_000)}"}`)
      expect(found === "some text \\ 🚀 � ".repeat(40_000)).toBe(true)
    }),
  5_000,
)

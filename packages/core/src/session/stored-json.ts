export * as StoredJson from "./stored-json.js"

import { sql, type SQLWrapper } from "drizzle-orm"

const lone = String.raw`\\u(?:0000|[dD][89a-fA-F][[:xdigit:]]{2})`
const pair = String.raw`\\u([dD][89abAB][[:xdigit:]]{2})\\u([dD][c-fC-F][[:xdigit:]]{2})`

// oxlint-disable-next-line ren/no-comments -- Reads a stored JSON text as jsonb. Postgres refuses the escapes of a zero byte and of half an emoji there, and one of them fails the whole query, so each is read as U+FFFD. The stored text stays as it is. Escaped backslashes and whole emoji are first replaced by control characters, which JSON text never has, and put back at the end: a lookbehind in the pattern takes minutes for a message of a megabyte. Only a text with such an escape pays for this.
export const jsonb = (text: SQLWrapper) =>
  sql`(case when ${text} ~ ${lone} then
    replace(replace(regexp_replace(regexp_replace(
      replace(${text}, ${"\\\\"}, chr(1)),
      ${pair}, chr(2) || ${String.raw`\1`} || chr(2) || ${String.raw`\2`}, 'g'),
      ${lone}, ${String.raw`\\ufffd`}, 'g'),
      chr(2), ${String.raw`\u`}), chr(1), ${"\\\\"})
    else ${text} end)::jsonb`

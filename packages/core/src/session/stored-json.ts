export * as StoredJson from "./stored-json.js"

// oxlint-disable-next-line ren/no-comments -- Ren saves a message as the JSON text that the brain sends. Postgres refuses the escape of a zero byte and of half an emoji in jsonb, and one such escape fails every query that reads the message as jsonb. Each is saved as U+FFFD, which is as long as the escape. A whole emoji and an escaped backslash stay as they are.
export const clean = (json: string) =>
  json.replaceAll(
    /\\\\|\\u[dD][89abAB][0-9a-fA-F]{2}\\u[dD][c-fC-F][0-9a-fA-F]{2}|\\u(?:0000|[dD][89a-fA-F][0-9a-fA-F]{2})/g,
    (found) => (found === "\\\\" || found.length === 12 ? found : "\\ufffd"),
  )

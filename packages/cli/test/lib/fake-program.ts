import { Schema } from "effect"

// oxlint-disable-next-line ren/no-comments -- Stands in for the program of a device: it says and does what the test asks for, and tells the test what it hears.
const version = process.argv.at(2)

const Asked = Schema.Struct({ send: Schema.optionalKey(Schema.Unknown), exit: Schema.optionalKey(Schema.Int) })

const tell = (event: string) =>
  fetch(`${process.env.CONTROL}/events`, { method: "POST", body: JSON.stringify({ version, event }) })

process.on("message", (message: { readonly type: string }) => {
  if (message.type === "stop") process.exit(0)
  void tell(message.type)
})
process.on("disconnect", () => process.exit(0))

await tell("started")

const next = async (): Promise<never> => {
  const answer = await fetch(`${process.env.CONTROL}/next`, { signal: AbortSignal.timeout(600_000) })
  const asked = Schema.decodeUnknownSync(Asked)(await answer.json())
  if (asked.exit !== undefined) process.exit(asked.exit)
  process.send?.(asked.send)
  return next()
}

await next()

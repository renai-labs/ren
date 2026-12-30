export * as OpenCodeCopies from "./copies.js"

import type { Plugin } from "@opencode/plugin/effect"
import { Tool } from "@opencode/schema/tool"
import type { HandCopies } from "../../hand/copies.js"
import { Effect, Option, Predicate, Semaphore } from "effect"
import { OpenCodeHandTools } from "./hand-tools.js"

export interface Item extends HandCopies.Item {
  // oxlint-disable-next-line ren/no-comments -- The line that the tool result gets when the copy fails.
  readonly note: (message: string) => string
}

type Finished = Parameters<Parameters<Plugin.Context["tool"]["hook"]>[1]>[0]

// oxlint-disable-next-line ren/no-comments -- Puts a line under the result of a tool, or under its error.
export const addNote = (event: Extract<Finished, { readonly status: string }>, note: string) => {
  if (event.status === "error") {
    event.error = new Tool.Error({
      message: `${event.error.message}\n\n${note}`,
      ...(Predicate.isNotUndefined(event.error.error) && { error: event.error.error }),
      ...(event.error.metadata && { metadata: event.error.metadata }),
    })
    return
  }
  const content = event.result.content
  event.result = {
    ...event.result,
    content:
      typeof content === "string"
        ? `${content}\n\n${note}`
        : [
            ...(content ??
              ("output" in event.result ? [{ type: "text" as const, text: JSON.stringify(event.result.output) }] : [])),
            { type: "text" as const, text: note },
          ],
  }
}

// oxlint-disable-next-line ren/no-comments -- Before a hand tool, the references and the loaded skills are copied; a copy that fails does not fail the tool, its cause goes into the result. Each prompt copies again.
export const make = Effect.fnUntraced(function* (input: {
  readonly context: Pick<Plugin.Context, "tool" | "session">
  readonly copies: Option.Option<HandCopies.Interface>
  readonly items: () => ReadonlyArray<Item>
}) {
  if (Option.isNone(input.copies)) return
  const copies = input.copies.value
  const notes = new Map<string, string>()
  const copying = yield* Semaphore.make(1)
  yield* input.context.session.hook("prompt", () => copies.turnStarted)
  yield* input.context.tool.hook("execute.before", (event) => {
    const items = input.items()
    if (!OpenCodeHandTools.names.includes(event.tool) || items.length === 0) return Effect.void
    return copying.withPermit(
      Effect.map(copies.ensure(items), (failures) => {
        if (failures.length > 0)
          notes.set(event.id, failures.map((failure) => failure.item.note(failure.message)).join("\n"))
      }),
    )
  })
  yield* input.context.tool.hook("execute.after", (event) =>
    Effect.sync(() => {
      const note = notes.get(event.id)
      if (!note) return
      notes.delete(event.id)
      addNote(event, note)
    }),
  )
})

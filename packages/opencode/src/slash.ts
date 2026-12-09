export * as Slash from "./slash.js"

import type { Plugin } from "@opencode/plugin/effect"
import { Session } from "@ren/schema/session"
import type { SessionCatalog } from "@ren/schema/session/catalog"
import { Effect, Option, Schema, Stream } from "effect"
import { Binding } from "./binding.js"
import { Link } from "./link.js"
import { Mirror } from "./mirror.js"

class CommandError extends Schema.TaggedError<CommandError>()("Slash.CommandError", { message: Schema.String }) {}

// oxlint-disable-next-line ren/no-comments -- Ren's commands come from a Ren session's brain (its space's settings, its MCP prompts and Ren's own), so they are listed when a watched session's chat connects, and run there.
export const register = Effect.fn("Slash.register")(function* (ctx: Plugin.Context) {
  const bindings = yield* Binding.Service
  const links = yield* Link.Service
  const mirror = yield* Mirror.Service
  const state: { listed: ReadonlyArray<SessionCatalog.Command>; added: ReadonlyArray<SessionCatalog.Command> } = {
    listed: [],
    added: [],
  }

  const run = (name: string) => (input: { readonly sessionID: string; readonly prompt: { readonly text: string } }) =>
    Effect.gen(function* () {
      const sessionId = yield* Schema.decodeUnknownEffect(Session.ID)(input.sessionID).pipe(
        Effect.mapError(() => new CommandError({ message: `/${name} runs only in a Ren session.` })),
      )
      const bound = yield* bindings.get(sessionId).pipe(Effect.orElseSucceed(() => Option.none<Binding.Info>()))
      if (Option.isNone(bound) || bound.value.sessionId !== sessionId || bound.value.rootId)
        return yield* new CommandError({ message: `/${name} runs only in a Ren session that has started.` })
      yield* mirror.watch(sessionId)
      const chat = yield* Effect.flatMap(links.open(sessionId), (link) => link.client)
      yield* chat.session.command({ sessionID: sessionId, name, text: input.prompt.text, delivery: "steer" })
    }).pipe(Effect.scoped)

  yield* ctx.command.transform((editor) => {
    for (const command of state.added)
      editor.add({
        name: command.name,
        description: `${command.description ?? command.name} (Ren)`,
        execute: run(command.name),
      })
  })

  const apply = Effect.gen(function* () {
    const added = new Set(state.added.map((command) => command.name))
    const local = new Set(
      (yield* ctx.command.list()).data.map((command) => command.name).filter((name) => !added.has(name)),
    )
    const next = state.listed.filter((command) => !local.has(command.name))
    if (next.map((command) => command.name).join("\n") === state.added.map((command) => command.name).join("\n")) return
    state.added = next
    yield* ctx.command.reload()
  })

  yield* (yield* mirror.connected).pipe(
    Stream.runForEach((sessionId) =>
      Effect.gen(function* () {
        const chat = yield* Effect.flatMap(links.open(sessionId), (link) => link.client)
        state.listed = yield* chat.command.list({ sessionID: sessionId })
        yield* apply
      }).pipe(
        Effect.scoped,
        Effect.catchCause((cause) => Effect.logWarning("Could not list the commands of a Ren session", cause)),
      ),
    ),
    Effect.forkScoped,
  )
})

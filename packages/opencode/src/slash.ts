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
  const registered: { commands: ReadonlyArray<SessionCatalog.Command> } = { commands: [] }

  const runOnRen =
    (name: string) => (input: { readonly sessionID: string; readonly prompt: { readonly text: string } }) =>
      Effect.gen(function* () {
        const sessionId = yield* Schema.decodeUnknownEffect(Session.ID)(input.sessionID).pipe(
          Effect.mapError(() => new CommandError({ message: `/${name} runs only in a Ren session.` })),
        )
        const bound = yield* bindings.get(sessionId).pipe(Effect.orElseSucceed(() => Option.none<Binding.Info>()))
        if (Option.isNone(bound) || bound.value.sessionId !== sessionId || bound.value.rootId)
          return yield* new CommandError({ message: `/${name} runs only in a Ren session that has started.` })
        yield* mirror.watch(sessionId)
        const link = yield* links.open(sessionId)
        const chat = yield* link.client
        yield* chat.session.command({ sessionID: sessionId, name, text: input.prompt.text, delivery: "steer" })
      }).pipe(Effect.scoped)

  yield* ctx.command.transform((editor) => {
    for (const command of registered.commands)
      editor.add({
        name: command.name,
        description: `${command.description ?? command.name} (Ren)`,
        execute: runOnRen(command.name),
      })
  })

  const sync = Effect.fnUntraced(function* (listed: ReadonlyArray<SessionCatalog.Command>) {
    const ours = new Set(registered.commands.map((command) => command.name))
    const opencodeNames = new Set(
      (yield* ctx.command.list()).data.map((command) => command.name).filter((name) => !ours.has(name)),
    )
    const next = listed.filter((command) => !opencodeNames.has(command.name))
    const key = (commands: ReadonlyArray<SessionCatalog.Command>) =>
      JSON.stringify(commands.map((command) => [command.name, command.description]))
    if (key(next) === key(registered.commands)) return
    registered.commands = next
    yield* ctx.command.reload()
  })

  const connected = yield* mirror.connected
  yield* connected.pipe(
    Stream.runForEach((sessionId) =>
      Effect.gen(function* () {
        const link = yield* links.open(sessionId)
        const chat = yield* link.client
        yield* sync(yield* chat.command.list({ sessionID: sessionId }))
      }).pipe(
        Effect.scoped,
        Effect.catchCause((cause) => Effect.logWarning("Could not list the commands of a Ren session", cause)),
      ),
    ),
    Effect.forkScoped,
  )
})

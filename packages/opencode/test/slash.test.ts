import { expect, test } from "bun:test"
import { fileURLToPath } from "node:url"
import { Model, Provider } from "@opencode/plugin/effect"
import { OpenCodeHost } from "@ren/cell/testing"
import { SessionMessage } from "@ren/schema/session/message"
import { Effect, Option, type Scope, Stream } from "effect"
import { Binding } from "../src/binding.js"
import { RenServer } from "./lib/ren.js"

const plugin = fileURLToPath(new URL("..", import.meta.url))
const model = { providerID: Provider.ID.make("ren"), id: Model.ID.make("stub/stub-model") }

process.env["REN_TOKEN"] = "user-token"

const run = <A, E>(body: Effect.Effect<A, E, Scope.Scope>) => body.pipe(Effect.scoped, Effect.runPromise)

test("a Ren session's commands that OpenCode does not have become OpenCode commands, and one runs on the brain", () =>
  run(
    Effect.gen(function* () {
      const ren = yield* RenServer.make()
      ren.state.commands = [
        { name: "feedback", description: "Send feedback to Ren" },
        { name: "init", description: "Ren’s init" },
      ]
      ren.state.answer = (prompt) => {
        ren.state.delivered.add(prompt.id)
        const step = { sessionID: prompt.sessionID, assistantMessageID: SessionMessage.ID.create() }
        ren.send(RenServer.frame("session.inbox.delivered", { sessionID: prompt.sessionID, inboxID: prompt.id }))
        ren.send(RenServer.frame("session.text.started", { ...step, ordinal: 0 }))
        ren.send(RenServer.frame("session.text.ended", { ...step, ordinal: 0, text: "ok" }))
        ren.send(RenServer.frame("session.execution.succeeded", { sessionID: prompt.sessionID }))
      }
      const host = yield* OpenCodeHost.make({
        plugins: [{ package: plugin, options: { url: ren.url, space: ren.state.spaceId } }],
      })
      const before = (yield* host.client.command.list({ location: host.location }).pipe(Effect.orDie)).data
      const session = yield* host.client.session.create({ location: host.location, model }).pipe(Effect.orDie)
      yield* host.client.session.prompt({ sessionID: session.id, text: "hello" }).pipe(Effect.orDie)
      yield* host.client.experimental.session.wait({ sessionID: session.id }).pipe(Effect.orDie)
      const listed = yield* host.client.event.subscribe({ types: ["command.updated"] }).pipe(
        Stream.mapEffect(() => host.client.command.list({ location: host.location }).pipe(Effect.orDie)),
        Stream.filter((found) => found.data.some((command) => command.name === "feedback")),
        Stream.runHead,
        Effect.map(Option.getOrThrow),
      )
      expect(listed.data.find((command) => command.name === "feedback")?.description).toBe("Send feedback to Ren (Ren)")
      expect(listed.data.filter((command) => command.name === "init")).toEqual(
        before.filter((command) => command.name === "init"),
      )
      yield* host.client.session
        .command({ sessionID: session.id, name: "feedback", text: "the plugin works" })
        .pipe(Effect.orDie)
      expect(ren.state.ran).toEqual([
        { sessionID: Binding.LocalID.make(session.id), name: "feedback", text: "the plugin works" },
      ])
    }),
  ))

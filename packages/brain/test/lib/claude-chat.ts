export * as ClaudeChat from "./claude-chat.js"

import { Session } from "@opencode/client/effect"
import { createEmbeddedRoutes } from "@opencode/server/routes"
import type { Auth } from "@ren/schema/auth"
import type { Models } from "@ren/schema/models"
// ast-grep-ignore: no-import-alias -- OpenCode's Session is imported too, and both are values
import { Session as RenSession } from "@ren/schema/session"
import { Effect, Layer, Option } from "effect"
import { HttpServer } from "effect/http"
import { mkdir, mkdtemp, realpath } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { ClaudeAgent } from "../../src/harness/opencode/claude-agent.js"
import { OpenCodeHarness } from "../../src/harness/opencode/harness.js"
import { OpenCodeServer } from "../../src/harness/opencode/server.js"
import { Shared } from "./shared.js"

export const open = Effect.fnUntraced(function* (input: {
  readonly endpoints: ReadonlyArray<Models.Endpoint>
  readonly endpointId: string
  readonly modelId: string
  readonly ada: typeof Auth.MemberID.Type
  readonly claude?: ClaudeAgent.Host
}) {
  const directory = yield* Effect.promise(async () => realpath(await mkdtemp(join(tmpdir(), "ren-claude-"))))
  const server = yield* OpenCodeServer.make(
    (replacements) =>
      createEmbeddedRoutes(
        {
          database: { path: ":memory:" },
          config: { directory, project: false, content: Shared.vars(Shared.stub().url).OPENCODE_CONFIG },
          models: { fetch: false },
          fs: { filewatcher: false, fff: false },
        },
        replacements,
      ).pipe(Layer.provide(HttpServer.layerServices)),
    input.endpoints,
    () => Effect.succeedNone,
    Option.none(),
    {
      saved: Option.none(),
      directoryOf: (sessionId) => join(directory, sessionId),
      makeDirectory: (path) => Effect.promise(() => mkdir(path, { recursive: true })),
      ...(input.claude && { claude: input.claude }),
    },
  )
  const harness = yield* OpenCodeHarness.make(server, input.endpoints)
  const sessionId = RenSession.ID.create()
  yield* harness.start({ sessionId, harness: "opencode", interactive: true })
  yield* harness.setModel(sessionId, Option.some({ endpointId: input.endpointId, modelId: input.modelId }))
  const send = (marker: string) =>
    harness.send({
      sessionId,
      messageId: RenSession.MessageID.create(),
      prompt: { text: marker },
      delivery: "steer",
      sender: { userId: `usr_${input.ada}`, memberId: input.ada },
    })
  const idle = server.client.experimental.session.wait({ sessionID: Session.ID.make(sessionId) }).pipe(Effect.orDie)
  return { sessionId, send, idle, harness, server }
})

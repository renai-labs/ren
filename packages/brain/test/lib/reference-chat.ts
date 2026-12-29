export * as ReferenceChat from "./reference-chat.js"

import { SessionID } from "@opencode/schema/session-id"
import { createEmbeddedRoutes } from "@opencode/server/routes"
import { HandConnections } from "../../src/hand/connections.js"
import { TestAccess } from "./access.js"
import type { TestGitHub } from "./github.js"
import { TestHand } from "@ren/executor/testing"
import type { PullChat } from "@ren/host-api/ren-host-api"
import { Brain } from "@ren/schema/brain"
import type { Drive } from "@ren/schema/drive"
import type { Hand } from "@ren/schema/hand"
import type { Reference } from "@ren/schema/reference"
import type { Settings } from "@ren/schema/settings"
import { Session } from "@ren/schema/session"
import { SessionMessage } from "@ren/schema/session/message"
import { Context, Effect, Layer, Option } from "effect"
import { mkdir } from "node:fs/promises"
import { FetchHttpClient, HttpServer } from "effect/http"
import { ChatSettings } from "../../src/chat-settings.js"
import { GitSources } from "../../src/git-sources.js"
import type { Harness } from "../../src/harness/harness.js"
import { OpenCodeHarness } from "../../src/harness/opencode/harness.js"
import type { OpenCodeMcp } from "../../src/harness/opencode/mcp.js"
import { OpenCodeServer } from "../../src/harness/opencode/server.js"
import { RenWorkspaceDriver } from "../../src/harness/opencode/workspace-driver.js"
import { ModelsTest } from "./models.js"
import { TestSettings } from "./settings.js"
import { Shared } from "./shared.js"
import type { StubModel } from "./stub-model.js"

export interface Place {
  readonly url: string | URL
  readonly environmentId: Hand.ID
  readonly directoryOf: (sessionId: string) => string
}

export const open = Effect.fnUntraced(function* (
  place: Place,
  github: TestGitHub.Instance,
  ren: Partial<Settings.Info>,
  drives?: Drive.Availability,
  options: {
    readonly hasWorkspace?: boolean
    readonly database?: string
    readonly restore?: Parameters<Harness.Instance["transcript"]["restore"]>[0]
    readonly ren?: OpenCodeMcp.RenAccess
    readonly organization?: Partial<Settings.Info>
  } = {},
) {
  const stub = Shared.stub()
  const sessionId = options.restore ? options.restore.chat.id : Session.ID.create()
  const context = yield* Layer.build(TestAccess.memory(new Map()))
  const memory = Context.get(context, TestAccess.Memory)
  const environments = Context.get(
    yield* Layer.build(
      HandConnections.layer.pipe(Layer.provide(Layer.succeedContext(context)), Layer.provide(FetchHttpClient.layer)),
    ),
    HandConnections.Service,
  )
  const settings = Context.get(
    yield* Layer.build(ChatSettings.layer.pipe(Layer.provide(ModelsTest.storage()))),
    ChatSettings.Service,
  )
  yield* settings.save(
    TestSettings.layers({ ren, ...(options.organization && { organization: options.organization }) }),
    [{ id: sessionId, agent: null, archived: false, ...(drives && { drives }) }],
  )
  const endpoints = Shared.access(undefined, stub.url).endpoints
  const host = yield* OpenCodeServer.make(
    (replacements) =>
      createEmbeddedRoutes(
        {
          database: { path: options.database ?? ":memory:" },
          config: { project: false, content: Shared.vars(stub.url).OPENCODE_CONFIG },
          models: { fetch: false },
          fs: { filewatcher: false, fff: false },
        },
        [...replacements, ...RenWorkspaceDriver.replacements(environments)],
      ).pipe(Layer.provide(HttpServer.layerServices)),
    endpoints,
    () => Effect.succeedNone,
    Option.some(environments),
    {
      saved: Option.some(settings.saved),
      directoryOf: place.directoryOf,
      makeDirectory: (path) => Effect.promise(() => mkdir(path, { recursive: true })),
      ren: Option.fromUndefinedOr(options.ren),
      sources: yield* GitSources.make({ github: Effect.succeed(github.hosts), references: { refresh: 0, retry: 0 } }),
    },
  )
  const harness = yield* OpenCodeHarness.make(host, endpoints, Option.some(settings))
  const directory = place.directoryOf(sessionId)
  const accessOf = (generation: number) =>
    TestHand.access({
      url: String(place.url),
      environmentId: place.environmentId,
      brain: Brain.ofSession(sessionId),
      directory,
      generation,
    })
  yield* memory.set(sessionId, yield* accessOf(1))
  if (options.restore) yield* harness.transcript.restore(options.restore)
  else
    yield* harness.start({
      sessionId,
      harness: "opencode",
      interactive: false,
      ...(options.hasWorkspace !== false && { directory }),
    })
  const turn = (script: StubModel.Script, calls = 2, prompt: Omit<Session.Prompt, "text"> = {}) =>
    harness
      .send({
        sessionId,
        messageId: Session.MessageID.create(),
        prompt: { ...prompt, text: `${script.marker} go` },
        delivery: "steer",
        sender: { userId: "user_1" },
      })
      .pipe(
        Effect.andThen(Effect.promise(() => script.called(calls))),
        Effect.tap(() =>
          host.client.experimental.session.wait({ sessionID: SessionID.make(sessionId) }).pipe(Effect.orDie),
        ),
      )
  return {
    sessionId,
    configure: harness.configure,
    events: harness.chat.events,
    turn,
    prompt: (files: ReadonlyArray<Session.DriveFile>, text = "Look at these") =>
      harness.chat.prompt(sessionId, {
        id: SessionMessage.ID.create(),
        text,
        delivery: "steer",
        files,
        sender: Option.none(),
      }),
    wait: host.client.experimental.session.wait({ sessionID: SessionID.make(sessionId) }).pipe(Effect.orDie),
    messages: host.client.message.list({ sessionID: SessionID.make(sessionId) }).pipe(Effect.orDie),
    transcript: harness.chat.messages(sessionId, {}).pipe(Effect.orDie),
    tool: (name: string, input: unknown) => turn(stub.script({ tool: { name, input } })),
    replace: (generation: number) => Effect.flatMap(accessOf(generation), (access) => memory.set(sessionId, access)),
    forget: memory.remove(sessionId),
    read: host.client.session.get({ sessionID: SessionID.make(sessionId) }).pipe(Effect.orDie),
    directory,
    pull: (next: ReadonlyArray<Reference.Info>, chat: Pick<PullChat, "hasHand" | "directory"> = {}) =>
      Effect.gen(function* () {
        yield* settings.save(TestSettings.layers({ ren: { references: next } }), [])
        yield* harness.configure({
          settings: {
            layers: yield* settings.layers,
            chats: [{ id: sessionId, agent: null, archived: false, ...chat }],
          },
        })
        yield* Shared.appsSettled(harness)
      }),
  }
})

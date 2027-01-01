export * as ReferenceChat from "./reference-chat.js"

import { SessionID } from "@opencode/schema/session-id"
import { createEmbeddedRoutes } from "@opencode/server/routes"
import { HandConnections } from "../../src/hand/connections.js"
import type { DriveCopy } from "@ren/hand-api/drive-copy"
import { TestAccess } from "./access.js"
import type { TestGitHub } from "./github.js"
import { TestHand } from "@ren/executor/testing"
import type { PullChat, PullHand } from "@ren/brain-api/ren-api"
import { Brain } from "@ren/schema/brain"
import type { Drive } from "@ren/schema/drive"
import type { Hand } from "@ren/schema/hand"
import type { Machine } from "@ren/schema/machine"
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
  readonly machineId: Machine.ID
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
    readonly env?: HandConnections.Env
    readonly access?: Partial<Hand.Access>
    readonly hand?: PullHand
    readonly device?: { readonly drives: Drive.OnDevice; readonly links: DriveCopy.Ren }
  } = {},
) {
  const stub = Shared.stub()
  const sessionId = options.restore ? options.restore.chat.id : Session.ID.create()
  const context = yield* Layer.build(TestAccess.memory(new Map()))
  const memory = Context.get(context, TestAccess.Memory)
  const device = options.device
  const hands: HandConnections.Interface = {
    ...Context.get(
      yield* Layer.build(
        HandConnections.layer.pipe(Layer.provide(Layer.succeedContext(context)), Layer.provide(FetchHttpClient.layer)),
      ),
      HandConnections.Service,
    ),
    ...(options.env && { env: Effect.succeed(options.env) }),
    ...(device && { links: () => device.links }),
  }
  const settings = Context.get(
    yield* Layer.build(ChatSettings.layer.pipe(Layer.provide(ModelsTest.storage()))),
    ChatSettings.Service,
  )
  yield* settings.save(
    TestSettings.layers({ ren, ...(options.organization && { organization: options.organization }) }),
    [
      {
        id: sessionId,
        agent: null,
        archived: false,
        ...(drives && { drives }),
        ...(options.hand && { hand: options.hand }),
        ...(device && { deviceDrives: device.drives }),
      },
    ],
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
        [...replacements, ...RenWorkspaceDriver.replacements(hands)],
      ).pipe(Layer.provide(HttpServer.layerServices)),
    endpoints,
    () => Effect.succeedNone,
    Option.some(hands),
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
  const accessOf = (generation: number, change = options.access) =>
    TestHand.access({
      url: String(place.url),
      machineId: place.machineId,
      brain: Brain.ofSession(sessionId),
      directory: change?.directory ?? directory,
      generation,
    }).pipe(Effect.map((access): Hand.Access => ({ ...access, ...change })))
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
    settled: Shared.appsSettled(harness),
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
    // oxlint-disable-next-line ren/no-comments -- As when Ren gives the chat another hand: the next call asks for its access again.
    move: (access: Partial<Hand.Access>) =>
      Effect.flatMap(accessOf(1, access), (next) => memory.set(sessionId, next)).pipe(Effect.andThen(hands.reset)),
    moveTo: (folder: string) =>
      Effect.flatMap(accessOf(2, { directory: folder }), (access) => memory.set(sessionId, access)),
    forget: memory.remove(sessionId),
    restore: harness.transcript.restore,
    subagents: host.client.session.list({ parentID: SessionID.make(sessionId) }).pipe(
      Effect.orDie,
      Effect.map((page) => page.data.map((session) => session.id)),
    ),
    read: host.client.session.get({ sessionID: SessionID.make(sessionId) }).pipe(Effect.orDie),
    directory,
    pull: (
      next: ReadonlyArray<Reference.Info>,
      chat: Pick<PullChat, "hasHand" | "directory" | "hand" | "canMove"> = {},
    ) =>
      Effect.gen(function* () {
        const chats = [{ id: sessionId, agent: null, archived: false, ...chat }]
        yield* settings.save(TestSettings.layers({ ren: { references: next } }), chats)
        yield* harness.configure({
          settings: {
            layers: yield* settings.layers,
            chats,
          },
        })
        yield* Shared.appsSettled(harness)
      }),
  }
})

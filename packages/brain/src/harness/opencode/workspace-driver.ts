export * as RenWorkspaceDriver from "./workspace-driver.js"

import { Environment } from "@opencode/core/environment/index"
import { execDefaults, execSpawnToFile } from "@opencode/core/environment/exec-defaults"
import { WorkspaceConnector } from "@opencode/core/environment/workspace-connector"
import { EnvironmentFiles } from "@opencode/core/environment/files"
import { InstructionBuiltIns } from "@opencode/core/instructions/builtins"
import { Location } from "@opencode/core/location"
import { RipgrepBinary } from "@opencode/core/ripgrep/binary"
import { Snapshot } from "@opencode/core/snapshot"
import { SessionMove } from "@opencode/core/session/move"
import { ToolOutput } from "@opencode/core/tool-output"
import { Vcs } from "@opencode/core/vcs"
import { WorkspaceDriver } from "@opencode/core/workspace/driver"
import { Workspace } from "@opencode/schema/workspace"
import { CrossSpawnSpawner } from "@opencode/util/cross-spawn-spawner"
import { tags } from "@opencode/util/effect/app-node"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { FSUtil } from "@opencode/util/fs-util"
import { Global } from "@opencode/util/global"
import { HandApi } from "@ren/hand-api/hand-api"
import type { Signal } from "@ren/hand-api/signal"
import type { HandConnections } from "../../hand/connections.js"
import { HandSession } from "../../hand/session.js"
import { HandSpawner } from "../../hand/session/spawner.js"
import { Identifier } from "@ren/schema/identifier"
import { Session } from "@ren/schema/session"
import { Context, Effect, Layer, Option } from "effect"
import { posix } from "node:path"
import { RenSnapshot } from "./snapshot.js"
import { RenToolOutput } from "./tool-output.js"
import { RenVcs } from "./vcs.js"

export const provider = "ren"

export const workspaceId = (sessionId: Session.ID) => Workspace.ID.make(`wrk_${Identifier.suffix(sessionId)}`)

export const sessionIdOf = (workspaceId: Workspace.ID) => Session.ID.make(`ses_${Identifier.suffix(workspaceId)}`)

const killedBySignal = (signal: Signal.Name) => new CrossSpawnSpawner.KilledBySignal(signal)

const files = (session: HandSession.Interface, writes?: RenSnapshot.Writes): EnvironmentFiles.FilesImpl => {
  const environment = session.files
  const fileError = (path: string) => (cause: unknown) =>
    new EnvironmentFiles.Failed({
      path,
      cause:
        cause instanceof HandApi.FileTooLargeError
          ? new Error(
              `The file ${path} is too large (${cause.sizeBytes} bytes, at most ${cause.maxBytes}); use a range`,
            )
          : cause,
    })
  const writeError = (path: string) => (cause: unknown) =>
    new EnvironmentFiles.Failed({
      path,
      cause:
        cause instanceof HandApi.FileTooLargeError
          ? new Error(
              `The file ${path} is too large to write in one call (${cause.sizeBytes} bytes, at most ${cause.maxBytes}); write it in parts`,
            )
          : cause,
    })
  const fileLookupError = (path: string) => (error: unknown) =>
    error instanceof HandApi.FileNotFoundError ? new EnvironmentFiles.NotFound({ path }) : fileError(path)(error)
  const fileKindError = (path: string) => (error: unknown) =>
    error instanceof HandApi.WrongKindError
      ? new EnvironmentFiles.WrongKind({ path, actual: error.actual })
      : fileLookupError(path)(error)
  return {
    read: (path, range) =>
      environment.read(path, range).pipe(
        Effect.tap((result) => (range ? undefined : writes?.wasRead(path, result.bytes)) ?? Effect.void),
        Effect.tapErrorTag(
          "FileNotFoundError",
          () => (range ? undefined : writes?.wasRead(path, undefined)) ?? Effect.void,
        ),
        Effect.map((result) => ({
          bytes: result.bytes,
          info: { type: result.info.type, size: result.info.sizeBytes, mtimeMs: result.info.modifiedAtMs },
        })),
        Effect.mapError(fileKindError(path)),
      ),
    write: (path, bytes) =>
      environment.write(path, bytes).pipe(
        Effect.tap(() => writes?.wasWritten(path, bytes) ?? Effect.void),
        Effect.mapError(writeError(path)),
      ),
    stat: (path) =>
      environment.stat(path).pipe(
        Effect.map((info) => ({ type: info.type, size: info.sizeBytes, mtimeMs: info.modifiedAtMs })),
        Effect.mapError(fileLookupError(path)),
      ),
    list: (path) => environment.list(path).pipe(Effect.mapError(fileKindError(path))),
    remove: (path) => environment.remove(path).pipe(Effect.mapError(fileError(path))),
    move: (from, to) => environment.move(from, to).pipe(Effect.mapError(fileLookupError(from))),
    mkdir: (path) => environment.mkdir(path).pipe(Effect.mapError(fileError(path))),
    append: execDefaults(session.spawner).append,
  }
}

export const session = (connections: HandConnections.Interface, sessionId: Session.ID, writes?: RenSnapshot.Writes) => {
  const environment = HandSession.make(connections, sessionId, killedBySignal)
  return {
    spawner: environment.spawner,
    spawnToFile: (input: Parameters<ReturnType<typeof execSpawnToFile>>[0]) =>
      connections.connect(sessionId).pipe(
        Effect.mapError(HandSpawner.childProcessError("spawn")),
        Effect.flatMap((connection) =>
          execSpawnToFile(
            environment.spawner,
            posix,
          )({ ...input, command: HandSpawner.commandToRun(input.command, input.args, connection.hello.shells) }),
        ),
      ),
    overrides: files(environment, writes),
    isDevice: connections.connect(sessionId).pipe(
      Effect.map((connection) => !connection.canGetKeys),
      Effect.scoped,
      Effect.orElseSucceed(() => false),
    ),
    options: { shell: "bash" },
  }
}

// oxlint-disable-next-line ren/no-comments -- OpenCode looks for the new folder of a chat on the brain's disk. A folder that is not there is on the chat's hand, which makes it at its first call.
const moveNode = SessionMove.node.mapLayer((layer) =>
  layer.pipe(
    Layer.provide(
      Layer.effect(
        FSUtil.Service,
        Effect.map(Effect.context(), (context) => {
          const files = Option.getOrThrow(Context.getOption(context, FSUtil.Service))
          return FSUtil.Service.of({ ...files, stat: (path) => Effect.catch(files.stat(path), () => files.stat("/")) })
        }),
      ),
    ),
  ),
)

// oxlint-disable-next-line ren/no-comments -- OpenCode tells the agent to prefer its own temporary folder, which is on the brain and which the file tools of a chat refuse. The chat's folder is the one that is there and allowed.
const instructionsNode = InstructionBuiltIns.node.mapLayer((layer) =>
  layer.pipe(
    Layer.provide(
      Layer.effect(
        Global.Service,
        Effect.map(Effect.context(), (context) => {
          const global = Option.getOrThrow(Context.getOption(context, Global.Service))
          const location = Option.getOrThrow(Context.getOption(context, Location.Service))
          return Global.Service.of({ ...global, ...(location.workspaceID && { tmp: location.directory }) })
        }),
      ),
    ),
  ),
)

export const replacements = (connections: HandConnections.Interface): LayerNode.Replacements => {
  const beforeUse = new Map<Session.ID, Effect.Effect<void>>()
  const writes = new Map<Session.ID, RenSnapshot.Writes>()
  const writesOf = (sessionId: Session.ID) => {
    const known = writes.get(sessionId) ?? RenSnapshot.makeWrites()
    writes.set(sessionId, known)
    return known
  }
  const forTools: HandConnections.Interface = {
    ...connections,
    connect: (sessionId) =>
      connections.connect(sessionId).pipe(Effect.tap(() => beforeUse.get(sessionId) ?? Effect.void)),
  }
  const handOf = (workspaceId: Workspace.ID) => session(connections, sessionIdOf(workspaceId))
  return [
    SessionMove.node.replace(moveNode),
    InstructionBuiltIns.node.replace(instructionsNode),
    ToolOutput.node.replace(RenToolOutput.node(handOf)),
    Vcs.node.replace(RenVcs.node((workspaceId) => handOf(workspaceId).spawner)),
    Snapshot.node.replace(
      RenSnapshot.node((workspaceId) => {
        const sessionId = sessionIdOf(workspaceId)
        return {
          spawner: handOf(workspaceId).spawner,
          answers: connections.answers(sessionId),
          writes: writesOf(sessionId),
          beforeUse: (effect) =>
            Effect.acquireRelease(
              Effect.sync(() => beforeUse.set(sessionId, effect)),
              () =>
                Effect.sync(() => {
                  if (beforeUse.get(sessionId) === effect) beforeUse.delete(sessionId)
                }),
            ),
        }
      }),
    ),
    // oxlint-disable-next-line ren/no-comments -- Without a workspace there is no hand, so nothing may run on the brain's machine.
    Environment.node.replace(
      LayerNode.make({
        service: Environment.Service,
        tag: tags.values.location,
        layer: Layer.effect(
          Environment.Service,
          Effect.gen(function* () {
            const location = yield* Location.Service
            const connector = yield* WorkspaceConnector.Service
            if (!location.workspaceID) return Environment.Service.of(Environment.bare())
            return Environment.Service.of(
              Environment.workspace(location.workspaceID, yield* connector.connect(location.workspaceID)),
            )
          }),
        ),
        deps: [Location.node, WorkspaceConnector.node],
      }),
    ),
    WorkspaceDriver.node.replace(
      WorkspaceDriver.registryNode({
        [provider]: WorkspaceDriver.make({
          create: () => Effect.succeed({ binding: {} }),
          connect: (input) =>
            Effect.sync(() => {
              const sessionId = sessionIdOf(input.workspaceID)
              return session(forTools, sessionId, writesOf(sessionId))
            }),
          suspendForIdle: () => Effect.void,
          destroy: () => Effect.void,
        }),
      }),
    ),
    RipgrepBinary.node.replace(
      Layer.succeed(
        RipgrepBinary.Service,
        RipgrepBinary.Service.of({ filepath: Effect.succeed("rg"), installed: Effect.succeed("rg") }),
      ),
    ),
  ]
}

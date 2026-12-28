export * as RenWorkspaceDriver from "./workspace-driver.js"

import { Environment } from "@opencode/core/environment/index"
import { execSpawnToFile } from "@opencode/core/environment/exec-defaults"
import { WorkspaceConnector } from "@opencode/core/environment/workspace-connector"
import { EnvironmentFiles } from "@opencode/core/environment/files"
import { FileSystem } from "@opencode/core/filesystem"
import { Location } from "@opencode/core/location"
import { RipgrepBinary } from "@opencode/core/ripgrep/binary"
import { Snapshot } from "@opencode/core/snapshot"
import { ToolOutput } from "@opencode/core/tool-output"
import { Vcs } from "@opencode/core/vcs"
import { WorkspaceDriver } from "@opencode/core/workspace/driver"
import { Workspace } from "@opencode/schema/workspace"
import { CrossSpawnSpawner } from "@opencode/util/cross-spawn-spawner"
import { tags } from "@opencode/util/effect/app-node"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { HandApi } from "@ren/hand-api/hand-api"
import type { Signal } from "@ren/hand-api/signal"
import type { HandConnections } from "@ren/brain/hand/connections"
import { HandSession } from "@ren/brain/hand/session"
import { HandSpawner } from "@ren/brain/hand/session/spawner"
import { Identifier } from "@ren/schema/identifier"
import { Session } from "@ren/schema/session"
import { Effect, Layer, Stream } from "effect"
import { ChildProcess } from "effect/process"
import path from "node:path"
import { RenFileSystem } from "./filesystem.js"
import { RenSnapshot } from "./snapshot.js"
import { RenToolOutput } from "./tool-output.js"
import { RenVcs } from "./vcs.js"

export const provider = "ren"

export const workspaceId = (sessionId: Session.ID) => Workspace.ID.make(`wrk_${Identifier.suffix(sessionId)}`)

export const sessionIdOf = (workspaceId: Workspace.ID) => Session.ID.make(`ses_${Identifier.suffix(workspaceId)}`)

const killedBySignal = (signal: Signal.Name) => new CrossSpawnSpawner.KilledBySignal(signal)

const files = (session: HandSession.Interface): EnvironmentFiles.FilesImpl => {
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
        Effect.map((result) => ({
          bytes: result.bytes,
          info: { type: result.info.type, size: result.info.sizeBytes, mtimeMs: result.info.modifiedAtMs },
        })),
        Effect.mapError(fileKindError(path)),
      ),
    write: (path, bytes) => environment.write(path, bytes).pipe(Effect.mapError(writeError(path))),
    stat: (path) =>
      environment.stat(path).pipe(
        Effect.map((info) => ({ type: info.type, size: info.sizeBytes, mtimeMs: info.modifiedAtMs })),
        Effect.mapError(fileLookupError(path)),
      ),
    list: (path) => environment.list(path).pipe(Effect.mapError(fileKindError(path))),
    remove: (path) => environment.remove(path).pipe(Effect.mapError(fileError(path))),
    move: (from, to) => environment.move(from, to).pipe(Effect.mapError(fileLookupError(from))),
    mkdir: (path) => environment.mkdir(path).pipe(Effect.mapError(fileError(path))),
    append: (path, bytes) =>
      session.spawner
        .exitCode(ChildProcess.make("sh", ["-c", 'cat >> "$1"', "ren-append", path], { stdin: Stream.make(bytes) }))
        .pipe(
          Effect.mapError(fileError(path)),
          Effect.filterOrFail(
            (code) => code === 0,
            (code) => fileError(path)(new Error(`Appending to ${path} exited with code ${code}`)),
          ),
          Effect.asVoid,
        ),
  }
}

export const session = (connections: HandConnections.Interface, sessionId: Session.ID) => {
  const environment = HandSession.make(connections, sessionId, killedBySignal)
  return {
    spawner: environment.spawner,
    spawnToFile: (input: Parameters<ReturnType<typeof execSpawnToFile>>[0]) =>
      connections.connect(sessionId).pipe(
        Effect.mapError(HandSpawner.childProcessError("spawn")),
        Effect.flatMap((connection) =>
          execSpawnToFile(
            environment.spawner,
            path.posix,
          )({ ...input, command: HandSpawner.commandToRun(input.command, input.args, connection.hello.shells) }),
        ),
      ),
    overrides: files(environment),
    options: { shell: "bash" },
  }
}

// oxlint-disable-next-line ren/no-comments -- Ren runs git and snapshots itself: OpenCode runs them only in a local environment, and a hand is never one. A brain with a remote hand also moves OpenCode's saved tool output and workspace panel files to the hand, because they use the brain's disk; a co-located brain keeps OpenCode's own, since its disk is the hand's.
export const replacements = (
  connections: HandConnections.Interface,
  options: { readonly isRemoteHand?: boolean } = {},
): LayerNode.Replacements => {
  const environmentOf = (workspaceId: Workspace.ID) => session(connections, sessionIdOf(workspaceId))
  return [
    ...(options.isRemoteHand
      ? [
          ToolOutput.node.replace(RenToolOutput.node((workspaceId) => environmentOf(workspaceId).overrides)),
          FileSystem.node.replace(RenFileSystem.node((workspaceId) => environmentOf(workspaceId).overrides)),
        ]
      : []),
    Vcs.node.replace(
      RenVcs.node(options.isRemoteHand ? (workspaceId) => environmentOf(workspaceId).spawner : undefined),
    ),
    Snapshot.node.replace(
      RenSnapshot.node(options.isRemoteHand ? (workspaceId) => environmentOf(workspaceId).spawner : undefined),
    ),
    // oxlint-disable-next-line ren/no-comments -- A location without a workspace has no hand, so nothing it runs or reads reaches the brain's machine: it has no execution plane, as in OpenCode's workerd profile.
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
          connect: (input) => Effect.succeed(environmentOf(input.workspaceID)),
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

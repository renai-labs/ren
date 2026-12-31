export * as HandSession from "./session.js"

import { HandApi } from "@ren/hand-api/hand-api"
import type { Session } from "@ren/schema/session"
import { Effect } from "effect"
import { ChildProcessSpawner } from "effect/process"
import type { RpcClientError } from "effect/rpc"
import { HandConnections } from "./connections.js"
import type { HandError } from "./error.js"
import { HandSpawner } from "./session/spawner.js"

type Unreached =
  | HandError.Failed
  | HandConnections.Unavailable
  | HandApi.UnauthorizedError
  | HandApi.TokenExpiredError
  | RpcClientError.RpcClientError

export interface Files {
  readonly read: (
    path: string,
    range?: HandApi.Range,
  ) => Effect.Effect<
    HandApi.ReadResult,
    HandApi.FileNotFoundError | HandApi.WrongKindError | HandApi.FileTooLargeError | HandApi.FileSystemError | Unreached
  >
  readonly write: (
    path: string,
    bytes: Uint8Array,
  ) => Effect.Effect<void, HandApi.FileTooLargeError | HandApi.FileSystemError | Unreached>
  readonly stat: (
    path: string,
  ) => Effect.Effect<HandApi.FileInfo, HandApi.FileNotFoundError | HandApi.FileSystemError | Unreached>
  readonly list: (
    path: string,
  ) => Effect.Effect<
    ReadonlyArray<HandApi.DirectoryEntry>,
    HandApi.FileNotFoundError | HandApi.WrongKindError | HandApi.FileSystemError | Unreached
  >
  readonly remove: (path: string) => Effect.Effect<void, HandApi.FileSystemError | Unreached>
  readonly move: (
    from: string,
    to: string,
  ) => Effect.Effect<void, HandApi.FileNotFoundError | HandApi.FileSystemError | Unreached>
  readonly mkdir: (path: string) => Effect.Effect<void, HandApi.FileSystemError | Unreached>
  readonly unpack: (
    input: HandApi.UnpackInput,
  ) => Effect.Effect<void, HandApi.ArchiveError | HandApi.FileSystemError | Unreached>
}

export interface Interface {
  readonly spawner: ChildProcessSpawner.ChildProcessSpawner["Service"]
  readonly files: Files
}

// oxlint-disable-next-line ren/no-comments -- A command on a person's own device has the environment of the device and nothing from Ren: no key, no placeholder, no git identity. So a value that Ren puts into the wrong list does not reach it either.
const environmentOf = (connection: HandConnections.Connection, env: HandConnections.Env): HandSpawner.SpawnOptions =>
  connection.canGetKeys
    ? {
        variables: { ...env.variables, ...env.delivered, ...(connection.egress && env.placeholders) },
        ...(connection.egress && env.decryptList && { decryptList: env.decryptList }),
      }
    : {}

export const make = (
  connections: HandConnections.Interface,
  sessionId: Session.ID,
  killedBySignal: HandSpawner.KilledBySignal,
): Interface => {
  const withConnection = <A, E>(use: (connection: HandConnections.Connection) => Effect.Effect<A, E>) =>
    connections.connect(sessionId).pipe(
      Effect.flatMap(use),
      Effect.mapError((error) => HandConnections.failureOf(error) ?? error),
      Effect.scoped,
    )
  const spawner = ChildProcessSpawner.make((command) =>
    Effect.all({
      connection: connections.connect(sessionId),
      env: connections.env ?? Effect.succeed<HandConnections.Env>({ variables: {}, placeholders: {} }),
    }).pipe(
      Effect.mapError(HandSpawner.spawnError),
      Effect.flatMap((found) =>
        HandSpawner.make(found.connection, killedBySignal, {
          ...environmentOf(found.connection, found.env),
          sessionID: sessionId,
          onLost: (failure) => connections.lost.note(sessionId, failure),
        }).spawn(command),
      ),
    ),
  )
  return {
    spawner,
    files: {
      read: Effect.fn("HandSession.read")((path: string, range?: HandApi.Range) =>
        withConnection((connection) => connection.client["files.read"]({ path, ...(range && { range }) })),
      ),
      write: Effect.fn("HandSession.write")((path: string, bytes: Uint8Array) =>
        bytes.length > HandApi.maxFileBytes
          ? Effect.fail(
              new HandApi.FileTooLargeError({
                path,
                sizeBytes: bytes.length,
                maxBytes: HandApi.maxFileBytes,
              }),
            )
          : withConnection((connection) => connection.client["files.write"]({ path, bytes })),
      ),
      stat: Effect.fn("HandSession.stat")((path: string) =>
        withConnection((connection) => connection.client["files.stat"]({ path })),
      ),
      list: Effect.fn("HandSession.list")((path: string) =>
        withConnection((connection) => connection.client["files.list"]({ path })),
      ),
      remove: Effect.fn("HandSession.remove")((path: string) =>
        withConnection((connection) => connection.client["files.remove"]({ path })),
      ),
      move: Effect.fn("HandSession.move")((from: string, to: string) =>
        withConnection((connection) => connection.client["files.move"]({ from, to })),
      ),
      mkdir: Effect.fn("HandSession.mkdir")((path: string) =>
        withConnection((connection) => connection.client["files.mkdir"]({ path })),
      ),
      unpack: Effect.fn("HandSession.unpack")((input: HandApi.UnpackInput) =>
        withConnection((connection) => connection.client["files.unpack"](input)),
      ),
    },
  }
}

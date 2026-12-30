export * as HandCopies from "./copies.js"

import type { HandApi } from "@ren/hand-api/hand-api"
import type { AppCatalog } from "@ren/schema/app-catalog"
import type { Drive } from "@ren/schema/drive"
import { Machine } from "@ren/schema/machine"
import { Packages } from "@ren/schema/packages"
import type { Session } from "@ren/schema/session"
import { Skill } from "@ren/schema/skill"
import { Effect, Hash, Option, Schema, Semaphore } from "effect"
import type { GitHosts } from "../git/hosts.js"
import type { HandConnections } from "./connections.js"

export interface File {
  readonly path: string
  readonly bytes: Uint8Array
}

// oxlint-disable-next-line ren/no-comments -- The hand downloads an archive itself, so its bytes never pass through the brain. The archive and inline forms fill a staging folder that moves into place, so a folder that exists is complete.
export type Copy =
  | {
      readonly type: "archive"
      readonly lookup: GitHosts.Lookup
      readonly unpack: Omit<HandApi.UnpackInput, "path" | "url" | "headers">
    }
  | { readonly type: "inline"; readonly files: ReadonlyArray<File> }
  | { readonly type: "mount"; readonly remote: Drive.Remote; readonly access: Drive.Access }
  | { readonly type: "setup"; readonly entries: ReadonlyArray<HandApi.SetupEntry> }

export interface Item {
  readonly path: string
  readonly copy: Copy
}

export interface Failure<I extends Item = Item> {
  readonly item: I
  readonly message: string
}

export interface Interface {
  // oxlint-disable-next-line ren/no-comments -- Failed mounts and setups retain their explanation until the next turn or destination; other failed copies can retry immediately.
  readonly ensure: <I extends Item>(items: ReadonlyArray<I>) => Effect.Effect<ReadonlyArray<Failure<I>>>
  // oxlint-disable-next-line ren/no-comments -- The next call copies every item again; the executor answers at once for a folder that exists.
  readonly turnStarted: Effect.Effect<void>
}

const isInside = Schema.is(Skill.SourceDirectory)

const isExpired = (error: { readonly _tag: string }) =>
  error._tag === "ArchiveError" && "status" in error && (error.status === 403 || error.status === 404)

// oxlint-disable-next-line ren/no-comments -- An older hand names no abilities and has all that an older hand can have.
const can = (connection: HandConnections.Connection, ability: string) =>
  connection.abilities?.includes(ability) !== false

const copyWith = (connection: HandConnections.Connection, item: Item, hosts: Pick<GitHosts.Interface, "link">) => {
  const client = connection.client
  const copy = item.copy
  // oxlint-disable-next-line ren/no-comments -- Ren installs nothing on a person's own device; the agent's instructions name the apps that need a program.
  if (copy.type === "setup")
    return can(connection, Machine.Ability.setup) ? client["setup.run"]({ entries: copy.entries }) : Effect.void
  if (copy.type === "mount")
    return connection.hello.mount && can(connection, Machine.Ability.drivesMount)
      ? client["drives.mount"]({ path: item.path, remote: copy.remote, access: copy.access })
      : Effect.fail({ message: "its environment has no rclone or no usable /dev/fuse" })
  const isThere = client["files.stat"]({ path: item.path }).pipe(
    Effect.as(true),
    Effect.catchTag("FileNotFoundError", () => Effect.succeed(false)),
  )
  if (copy.type === "archive") {
    if (connection.egress || copy.lookup.access === "anonymous")
      return client["files.unpack"]({ ...copy.lookup.archive, ...copy.unpack, path: item.path })
    return Effect.gen(function* () {
      if (yield* isThere) return
      yield* hosts.link(copy.lookup).pipe(
        Effect.flatMap((url) => client["files.unpack"]({ ...copy.unpack, url, path: item.path })),
        Effect.retry({ times: 1, while: isExpired }),
      )
    })
  }
  return Effect.gen(function* () {
    if (yield* isThere) return
    const staging = `${item.path}.${crypto.randomUUID()}.staging`
    yield* Effect.forEach(
      copy.files,
      (file) =>
        isInside(file.path) && file.path !== "."
          ? client["files.write"]({ path: `${staging}/${file.path}`, bytes: file.bytes })
          : Effect.fail({ message: `${file.path} is not a path inside it` }),
      { discard: true },
    ).pipe(
      Effect.andThen(client["files.move"]({ from: staging, to: item.path })),
      Effect.onError(() => client["files.remove"]({ path: staging }).pipe(Effect.ignore)),
    )
  })
}

export const setupOf = (apps: ReadonlyArray<AppCatalog.AppEntry>): Option.Option<Item> => {
  const entries = apps.flatMap((app) => {
    const steps = app.environment ? Packages.steps(app.environment) : []
    return steps.length
      ? [
          {
            key: Math.abs(Hash.string(JSON.stringify([app.appSlug, app.environment]))).toString(36),
            name: `the app ${app.appSlug}`,
            steps,
          },
        ]
      : []
  })
  return entries.length
    ? Option.some({ path: `setup:${entries.map((entry) => entry.key).join(",")}`, copy: { type: "setup", entries } })
    : Option.none()
}

// oxlint-disable-next-line ren/no-comments -- Destination identity and generation come from one connection. Serialize callers so a failed mount or setup is attempted only once per turn.
export const make = (
  connections: HandConnections.Interface,
  sessionId: Session.ID,
  hosts: Pick<GitHosts.Interface, "link">,
): Interface => {
  const lock = Semaphore.makeUnsafe(1)
  const copied = { destination: "", generation: Number.NaN, paths: new Map<string, Option.Option<string>>() }
  return {
    ensure: <I extends Item>(items: ReadonlyArray<I>) =>
      connections.connect(sessionId).pipe(
        Effect.flatMap((connection) => {
          if (connection.hello.environmentId !== copied.destination || connection.generation !== copied.generation) {
            copied.destination = connection.hello.environmentId
            copied.generation = connection.generation
            copied.paths.clear()
          }
          return Effect.forEach(
            items,
            (item) => {
              const cached = copied.paths.get(item.path)
              if (cached) return Effect.succeed(Option.map(cached, (message) => ({ item, message })))
              return copyWith(connection, item, hosts).pipe(
                Effect.as(Option.none<Failure<I>>()),
                Effect.catch((error: { readonly message: string }) =>
                  Effect.succeed(Option.some({ item, message: error.message })),
                ),
                Effect.tap((failure) =>
                  Effect.sync(() => {
                    if (Option.isNone(failure) || item.copy.type === "mount" || item.copy.type === "setup")
                      copied.paths.set(
                        item.path,
                        Option.map(failure, (failed) => failed.message),
                      )
                  }),
                ),
              )
            },
            { concurrency: 4 },
          )
        }),
        Effect.scoped,
        Effect.map((results) => results.filter(Option.isSome).map((result) => result.value)),
        Effect.catch((error) => Effect.succeed(items.map((item) => ({ item, message: error.message })))),
        lock.withPermits(1),
      ),
    turnStarted: Effect.sync(() => copied.paths.clear()).pipe(lock.withPermits(1)),
  }
}

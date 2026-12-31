export * as Executor from "./executor.js"

import { ExecutorVariables } from "@ren/hand-api/executor-variables"
import { Forwarder } from "@ren/hand-api/forwarder"
import { HandApi } from "@ren/hand-api/hand-api"
import { HandToken } from "@ren/hand-api/hand-token"
import type { Signal } from "@ren/hand-api/signal"
import type { Brain } from "@ren/schema/brain"
import { Machine } from "@ren/schema/machine"
import { Config, Context, Duration, Effect, Layer, Option, Schedule, type Stream, Struct } from "effect"
import { ChildProcessSpawner } from "effect/process"
import { constants } from "node:fs"
import { access, realpath } from "node:fs/promises"
import { homedir, tmpdir } from "node:os"
import { join, resolve } from "node:path"
import manifest from "../package.json"
import { Archive } from "./archive.js"
import { Brains } from "./brains.js"
import { Drives } from "./drives.js"
import { Files } from "./files.js"
import { Ports } from "./ports.js"
import { PreviewPlatforms } from "./preview-platforms.js"
import { Previews } from "./previews.js"
import { Processes } from "./processes.js"
import { SessionFilesHand } from "./session-files/session-files-hand.js"
import { Setup } from "./setup.js"
import { Update } from "./update.js"

export interface Interface {
  readonly hello: HandApi.Hello
  readonly accepts: (claims: HandToken.Accepted) => Effect.Effect<boolean>
  // oxlint-disable-next-line ren/no-comments -- Each call of a brain runs in this, so that a refusal of the brain can stop it.
  readonly running: <A, E, R>(caller: HandApi.Caller["Service"], call: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>
  // oxlint-disable-next-line ren/no-comments -- The process ids of the commands that run, each the leader of its group. Idle: no command, no call and no output that a brain still reads.
  readonly activity: Effect.Effect<{ readonly pids: ReadonlyArray<number>; readonly isIdle: boolean }>
  readonly refuse: (input: HandApi.RefuseInput) => Effect.Effect<void, HandApi.FileSystemError>
  readonly stopAll: Effect.Effect<void>
  readonly spawn: (
    caller: HandApi.Caller["Service"],
    input: HandApi.SpawnInput,
  ) => Effect.Effect<HandApi.SpawnResult, HandApi.SpawnFailedError>
  readonly output: (
    brain: Brain.ID,
    id: HandApi.ProcessID,
    cursor?: number,
    window?: HandApi.OutputWindow,
  ) => Effect.Effect<Stream.Stream<HandApi.ProcessEvent>, HandApi.ProcessNotFoundError>
  readonly writeStdin: (
    brain: Brain.ID,
    id: HandApi.ProcessID,
    input: { readonly data: Uint8Array; readonly end: boolean },
  ) => Effect.Effect<void, HandApi.ProcessNotFoundError | HandApi.StdinFullError | HandApi.StdinClosedError>
  readonly heartbeat: (brain: Brain.ID, id: HandApi.ProcessID) => Effect.Effect<void, HandApi.ProcessNotFoundError>
  readonly kill: (
    brain: Brain.ID,
    id: HandApi.ProcessID,
    signal: Signal.Name,
    forceKillAfterMs?: number,
  ) => Effect.Effect<void, HandApi.ProcessNotFoundError>
  readonly read: (
    path: string,
    range?: HandApi.Range,
  ) => Effect.Effect<
    HandApi.ReadResult,
    HandApi.FileNotFoundError | HandApi.WrongKindError | HandApi.FileTooLargeError | HandApi.FileSystemError
  >
  readonly write: (
    path: string,
    bytes: Uint8Array,
  ) => Effect.Effect<void, HandApi.FileTooLargeError | HandApi.FileSystemError>
  readonly stat: (path: string) => Effect.Effect<HandApi.FileInfo, HandApi.FileNotFoundError | HandApi.FileSystemError>
  readonly list: (
    path: string,
  ) => Effect.Effect<
    ReadonlyArray<HandApi.DirectoryEntry>,
    HandApi.FileNotFoundError | HandApi.WrongKindError | HandApi.FileSystemError
  >
  readonly remove: (path: string) => Effect.Effect<void, HandApi.FileSystemError>
  readonly move: (from: string, to: string) => Effect.Effect<void, HandApi.FileNotFoundError | HandApi.FileSystemError>
  readonly copy: (
    from: string,
    to: string,
  ) => Effect.Effect<void, HandApi.FileNotFoundError | HandApi.WrongKindError | HandApi.FileSystemError>
  readonly mkdir: (path: string) => Effect.Effect<void, HandApi.FileSystemError>
  readonly unpack: (input: HandApi.UnpackInput) => Effect.Effect<void, HandApi.ArchiveError | HandApi.FileSystemError>
  readonly pack: (
    input: HandApi.PackInput,
  ) => Effect.Effect<
    void,
    HandApi.ArchiveError | HandApi.FileNotFoundError | HandApi.WrongKindError | HandApi.FileSystemError
  >
  readonly mount: (input: HandApi.MountInput) => Effect.Effect<void, HandApi.MountError>
  readonly refresh: (input: HandApi.RefreshInput) => Effect.Effect<void, HandApi.MountError>
  readonly uploaded: (input: HandApi.UploadedInput) => Effect.Effect<void, HandApi.MountError>
  readonly setup: (entries: ReadonlyArray<HandApi.SetupEntry>) => Effect.Effect<void, HandApi.SetupFailedError>
  readonly update: (input: HandApi.UpdateInput) => Effect.Effect<void, HandApi.UpdateFailedError>
  readonly sessionFiles: ReturnType<typeof SessionFilesHand.make>
  readonly previews: Previews.Interface
  readonly platforms: PreviewPlatforms.Interface
}

export class Service extends Context.Service<Service, Interface>()("@ren/executor/Executor") {}

const relayEvery = Duration.seconds(30)

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
    const config = yield* Config.all({
      machineId: ExecutorVariables.config.machineId,
      home: Config.String("HOME").pipe(Config.withDefault(homedir())),
      version: Config.String("REN_EXECUTOR_VERSION").pipe(Config.withDefault(manifest.version)),
      workspaceDirectory: Config.String("EXECUTOR_WORKSPACE").pipe(Config.withDefault(process.cwd())),
      shell: Config.option(Config.String("SHELL")),
      hidden: Config.String(ExecutorVariables.hidden).pipe(Config.withDefault("")),
      setupDirectory: Config.String("EXECUTOR_SETUP_DIRECTORY").pipe(Config.withDefault(join(tmpdir(), "ren-setup"))),
      forwarderFolder: Config.option(Config.String("REN_FORWARD_DIR")),
      startScript: Config.option(Config.String("REN_START_SCRIPT")),
    })
    // oxlint-disable-next-line ren/no-comments -- A remote hand's list changes at its next command.
    const writeDecryptList = (list: HandApi.SpawnInput["decryptList"]) =>
      Option.isSome(config.forwarderFolder) && list
        ? Forwarder.writeDecryptList(config.forwarderFolder.value, list)
        : Effect.void
    const hidden = new Set([ExecutorVariables.hidden, ...config.hidden.split(",")])
    const visible = () =>
      Object.fromEntries(
        Object.keys(process.env).flatMap((name) => {
          const value = process.env[name]
          return typeof value === "string" && !hidden.has(name) ? [[name, value]] : []
        }),
      )
    const workspace = yield* Effect.promise(() => realpath(resolve(config.workspaceDirectory)))
    const shells = yield* Effect.filter(
      [
        ...new Set(
          [
            Option.getOrUndefined(config.shell),
            "/bin/bash",
            "/usr/bin/bash",
            "/bin/zsh",
            "/usr/bin/zsh",
            "/bin/dash",
            "/bin/sh",
          ].filter((candidate): candidate is string => Boolean(candidate)),
        ),
      ],
      (candidate) =>
        Effect.promise(() =>
          access(candidate, constants.X_OK).then(
            () => true,
            () => false,
          ),
        ),
    )
    const processes = yield* Processes.make({ workspace, variables: visible, writeDecryptList })
    const platforms = yield* PreviewPlatforms.make({ home: config.home, variables: visible })
    const previews = yield* Previews.make(processes.commands, platforms)
    const brains = yield* Brains.make(join(config.home, ".ren", "brains.json"))

    if (Option.isSome(config.forwarderFolder))
      yield* Forwarder.relayEvents(config.forwarderFolder.value).pipe(
        Effect.repeat(Schedule.spaced(relayEvery)),
        Effect.withErrorReporting,
        Effect.forkScoped,
      )

    const canMount = yield* Drives.canMount
    const ability = Machine.Ability

    return Service.of({
      hello: {
        protocol: HandApi.protocol,
        version: config.version,
        environmentId: HandToken.oldId(config.machineId),
        machineId: config.machineId,
        os: process.platform,
        arch: process.arch,
        shells,
        mount: canMount,
        abilities: [
          ability.shell,
          ability.files,
          ability.setup,
          ability.sessionFiles,
          ...(Ports.isSupported ? [ability.preview, ability.devicePreview] : []),
          ability.previewPlatforms,
          ...(canMount ? [ability.drivesMount] : []),
          ...(Option.isSome(config.startScript) ? [ability.update] : []),
        ],
      },
      ...Struct.omit(processes, ["running", "commands"]),
      activity: Effect.all({ commands: processes.running, isQuiet: brains.isIdle }).pipe(
        Effect.map((found) => ({ pids: found.commands.pids, isIdle: found.commands.isIdle && found.isQuiet })),
      ),
      accepts: brains.accepts,
      running: brains.running,
      refuse: (input) =>
        Effect.ensuring(brains.refuse(input), Effect.andThen(previews.refuse(input.brain), processes.stop(input))),
      previews,
      platforms,
      ...Files.make(workspace),
      unpack: Archive.unpack(workspace),
      pack: Archive.pack(workspace),
      ...Drives.make(workspace),
      sessionFiles: SessionFilesHand.make({ spawner, variables: visible }),
      setup: Setup.make({ spawner, workspace, directory: config.setupDirectory, variables: visible }),
      update: Update.make({
        spawner,
        script: config.startScript,
        version: config.version,
        // oxlint-disable-next-line ren/no-comments -- The answer to Ren goes out first. start.js then starts the new executor.
        restart: Effect.sleep("500 millis").pipe(
          Effect.andThen(Effect.sync(() => process.kill(process.pid, "SIGTERM"))),
          Effect.forkDetach,
          Effect.asVoid,
        ),
      }),
    })
  }),
)

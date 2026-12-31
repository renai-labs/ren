export * as ClaudeContainer from "./claude-container.js"

import { AIError } from "@opencode/ai/effect"
import type { ClaudeIO } from "@opencode/core/plugin/provider/claude-agent/claude/io"
// ast-grep-ignore: no-import-alias -- Models is also what answers the requests of the container
import { Models as ModelAccess } from "@ren/schema/models"
import { Usage } from "@ren/schema/usage"
import {
  Clock,
  Context,
  DateTime,
  Deferred,
  Duration,
  Effect,
  FiberHandle,
  FiberSet,
  Option,
  Schema,
  Semaphore,
} from "effect"
import type { ClaudeState } from "../../claude-state.js"
import { ClaudeAgent } from "./claude-agent.js"
import { ContainerProcess } from "./container-process.js"

export const modelHost = "model.ren.internal"

const program = "/usr/local/bin/claude"
const home = "/state"
const chatVariable = "REN_CHAT"
const rootVariable = "REN_ROOT_CHAT"

// oxlint-disable-next-line ren/no-comments -- Cloudflare's size `basic`. Measured on Cloudflare: 24 processes worked in it, and 28 froze the container for minutes without an error.
export const instance = { vcpu: 0.25, memoryMib: 1024, diskMb: 4000 }

export const defaults = {
  processes: 8,
  startWithin: Duration.seconds(60),
  // oxlint-disable-next-line ren/no-comments -- OpenCode ends a process 5 minutes after the last turn that used it. The container goes shortly after its last process.
  stopAfterEmpty: Duration.seconds(30),
  // oxlint-disable-next-line ren/no-comments -- Cloudflare stops the container this long after the object left the memory.
  stopAfterInactive: Duration.minutes(5),
  // oxlint-disable-next-line ren/no-comments -- The wait after a failed start. It doubles up to longestWait. After the tenth failed start, in about half an hour, the turn fails.
  startAgainAfter: Duration.seconds(5),
  longestWait: Duration.minutes(5),
  starts: 10,
  destroyWithin: Duration.seconds(10),
  execWithin: Duration.seconds(10),
  exitWithin: Duration.seconds(3),
}

export type Limits = typeof defaults

// oxlint-disable-next-line ren/no-comments -- The parts of Cloudflare's `ctx.container` that this uses.
export interface Machine extends ContainerProcess.Executor {
  readonly running: boolean
  readonly images: Readonly<Record<string, string>>
  start(options: {
    image: string
    instance: typeof instance
    enableInternet: boolean
    entrypoint: Array<string>
    labels: Record<string, string>
  }): void
  destroy(): Promise<void>
  monitor(): Promise<void>
  inspect(): Promise<{ readonly image: string; readonly labels: Readonly<Record<string, string>> } | null>
  setInactivityTimeout(durationMs: number): Promise<void>
  interceptOutboundHttp(address: string, models: Models): Promise<void>
}

export interface Models {
  fetch(request: Request): Promise<Response>
}

export class StartFailed extends Schema.TaggedError<StartFailed>()("ClaudeContainer.StartFailed", {
  message: Schema.String,
  isFinal: Schema.Boolean,
  cause: Schema.optionalKey(Schema.Defect()),
}) {}

export interface Interface extends ClaudeState.Interface {
  readonly host: ClaudeAgent.Host
}

export class Service extends Context.Service<Service, Interface>()("@ren/brain/ClaudeContainer") {}

// oxlint-disable-next-line ren/no-comments -- Never waits longer, and tells nothing: who needs to know looks at `running` afterwards.
export const destroy = (container: Pick<Machine, "destroy">, limit = defaults.destroyWithin) =>
  ContainerProcess.within(limit, container.destroy()).catch(() => undefined)

// oxlint-disable-next-line ren/no-comments -- For an erase: the container has a copy of the history. Fails while one of a generation before `next` can still be there, so Ren asks again. A late erase finds the container of a newer generation, and leaves it.
export const end = async (
  container: Pick<Machine, "running" | "inspect" | "destroy">,
  next: number,
  limit = defaults.destroyWithin,
) => {
  const isRunning = () => container.running
  if (!isRunning()) return
  const found = await ContainerProcess.within(limit, container.inspect())
  if (Number(found?.labels.generation) >= next) return
  await destroy(container, limit)
  if (isRunning()) throw new Error("The container for Claude does not stop, so the brain is not erased yet")
}

interface Entry {
  readonly isMain: boolean
  // oxlint-disable-next-line ren/no-comments -- The steps of the chat that run or wait for the one before. At 0 its process only waits for a tool, or for the next turn.
  steps: number
  waitsSince: number
  process?: ContainerProcess.Process
  // oxlint-disable-next-line ren/no-comments -- The process that ended for a subagent that needed its place.
  evicted?: ContainerProcess.Process
}

// oxlint-disable-next-line ren/no-comments -- Ends each `claude` that an earlier life of the object left in the container: it would go on with its model request, and write to the history that the next one reads.
const killLeftovers = [
  "sh",
  "-c",
  `for p in /proc/[0-9]*; do [ "$(readlink "$p/exe")" = ${program} ] && kill -KILL "\${p#/proc/}"; done; true`,
]

const run = async (container: Machine, command: Array<string>) => {
  const process = await container.exec(command, { stdout: "ignore", stderr: "ignore" })
  return process.exitCode
}

const quick = (container: Machine, command: Array<string>, limit: Duration.Duration) =>
  ContainerProcess.within(limit, run(container, command))

const attempt = <A>(message: string, evaluate: () => Promise<A>) =>
  Effect.tryPromise({ try: evaluate, catch: (cause) => new StartFailed({ message, isFinal: false, cause }) })

const repeated = (message: string, cause?: Error) =>
  new AIError({
    reason: new AIError.Network({
      message,
      transport: "http",
      operation: "read",
      ...(cause && { cause }),
    }),
  })

export const make = Effect.fn("ClaudeContainer.make")(function* (input: {
  readonly container: Machine
  readonly brain: string
  readonly generation: number
  readonly models: Models
  readonly limits?: Partial<Limits>
}) {
  const container = input.container
  const limits = { ...defaults, ...input.limits }
  const entries = new Map<string, Entry>()
  const state = {
    changed: Deferred.makeUnsafe<void>(),
    temporary: 0,
    // oxlint-disable-next-line ren/no-comments -- Whether this life of the brain prepared the container. One that runs without that can be of an older generation, with its requests refused.
    isReady: false,
    waiting: 0,
    failure: Option.none<ClaudeState.Failure>(),
    asked: 0,
    askedAgain: Deferred.makeUnsafe<void>(),
  }
  const starting = yield* Semaphore.make(1)
  const stopping = yield* FiberHandle.make()
  const fork = yield* FiberSet.makeRuntime()

  const changed = Effect.sync(() => {
    const last = state.changed
    state.changed = Deferred.makeUnsafe<void>()
    Deferred.doneUnsafe(last, Effect.void)
  })

  const stop = Effect.suspend(() => {
    state.isReady = false
    return Effect.promise(() => destroy(container, limits.destroyWithin))
  })

  const prepare = async () => {
    await container.interceptOutboundHttp(modelHost, input.models)
    await container.setInactivityTimeout(Duration.toMillis(limits.stopAfterInactive))
    state.isReady = true
  }

  // oxlint-disable-next-line ren/no-comments -- A container can outlive the object, for example at a deploy. It goes on with the history files of its chats, unless it is of an older generation, has another `claude` than this code expects, or was started without the labels by which Ren finds who pays for it. Only the program's own history is lost with it: OpenCode gives a new process the chat as text.
  const adopt = yield* Effect.cached(
    Effect.gen(function* () {
      if (!container.running) return
      const found = yield* attempt("The container for Claude does not answer", () => container.inspect())
      if (
        found?.labels.generation !== String(input.generation) ||
        found.labels.brain !== input.brain ||
        !found.labels.memory_mib ||
        found.image !== container.images.claude
      )
        return yield* stop
      yield* attempt("The container for Claude does not answer", async () => {
        await quick(container, killLeftovers, limits.execWithin)
        await prepare()
      })
    }).pipe(
      Effect.timeout("10 seconds"),
      Effect.catch((error) =>
        Effect.logWarning("The container for Claude is replaced", error).pipe(Effect.andThen(stop)),
      ),
    ),
  )
  yield* Effect.forkScoped(adopt, { startImmediately: true })

  const startOnce = Effect.gen(function* () {
    yield* adopt
    if (container.running && state.isReady) return
    if (container.running) yield* stop
    if (container.running)
      return yield* new StartFailed({ message: "The container for Claude does not stop", isFinal: false })
    const image = container.images.claude
    if (!image)
      return yield* new StartFailed({
        message: "This Ren has no image for Claude, so its models can’t run here",
        isFinal: true,
      })
    // oxlint-disable-next-line ren/no-comments -- The processes of the last container are gone with it, also those whose end it never told.
    for (const entry of entries.values()) entry.process?.end(-1)
    yield* attempt("The container for Claude did not start", async () => {
      container.start({
        image,
        instance,
        enableInternet: false,
        entrypoint: ["sleep", "infinity"],
        // oxlint-disable-next-line ren/no-comments -- Ren finds the brain and the size of a container in Cloudflare's analytics by the last two.
        labels: {
          generation: String(input.generation),
          brain: input.brain,
          memory_mib: String(instance.memoryMib),
        },
      })
      // oxlint-disable-next-line ren/no-comments -- A container that failed to start says why only here.
      await run(container, ["true"]).catch(async (error: unknown) => {
        await container.monitor()
        throw error
      })
      await prepare()
    }).pipe(
      Effect.timeoutOrElse({
        duration: limits.startWithin,
        orElse: () =>
          new StartFailed({
            message: `The container for Claude did not start in ${Duration.format(limits.startWithin)}`,
            isFinal: false,
          }),
      }),
      Effect.tapError(() => stop),
    )
  }).pipe((effect) => starting.withPermit(effect))

  // oxlint-disable-next-line ren/no-comments -- The step waits here, and the chat shows the failure meanwhile. A Retry or another model ends the wait: OpenCode then takes the step up again, with the model that the chat has by then.
  const startAgain = (tries: number, asked: number): Effect.Effect<void, StartFailed | AIError> =>
    startOnce.pipe(
      Effect.tap(() => Effect.sync(() => void (state.failure = Option.none()))),
      Effect.catch((error) =>
        Effect.gen(function* () {
          yield* Effect.logWarning(error.message, error.cause)
          if (error.isFinal || tries >= limits.starts) return yield* error
          const wait = Duration.min(Duration.times(limits.startAgainAfter, 2 ** (tries - 1)), limits.longestWait)
          const retryAt = DateTime.addDuration(yield* DateTime.now, wait)
          state.failure = Option.some({ reason: error.message, retryAt })
          // oxlint-disable-next-line ren/no-comments -- Also when a person asked while this start was still running.
          if (state.asked === asked) yield* Effect.raceFirst(Effect.sleep(wait), Deferred.await(state.askedAgain))
          if (state.asked !== asked) return yield* repeated(ClaudeAgent.askedAgain)
          yield* startAgain(tries + 1, asked)
        }),
      ),
    )

  // oxlint-disable-next-line ren/no-comments -- The request of a step names the model that the chat had when the step began (`asked`), so it does not run when the chat got another model during a start that then succeeded.
  const start = (asked: number) =>
    Effect.suspend(() => {
      state.waiting++
      return startAgain(1, asked)
    }).pipe(
      Effect.andThen(Effect.suspend(() => (state.asked === asked ? Effect.void : repeated(ClaudeAgent.askedAgain)))),
      Effect.ensuring(
        Effect.sync(() => {
          state.waiting--
          if (state.waiting === 0) state.failure = Option.none()
        }),
      ),
    )

  const stopWhenEmpty = Effect.suspend(() =>
    entries.size > 0
      ? Effect.void
      : FiberHandle.run(
          stopping,
          Effect.sleep(limits.stopAfterEmpty).pipe(
            Effect.andThen(starting.withPermit(Effect.suspend(() => (entries.size > 0 ? Effect.void : stop)))),
            Effect.withErrorReporting,
          ),
        ).pipe(Effect.asVoid),
  )

  const forget = (chat: string, entry: Entry) =>
    Effect.suspend(() => {
      if (entry.steps > 0 || (entry.process && !entry.process.isOver)) return Effect.void
      if (entries.get(chat) === entry) entries.delete(chat)
      return Effect.andThen(changed, stopWhenEmpty)
    })

  // oxlint-disable-next-line ren/no-comments -- The chat's own process and the short ones, such as for a title, always have a place. A subagent waits for one. A process that only waits for a tool ends for it, and OpenCode starts that one again from its history: with subagents that start subagents, all places could else wait for each other.
  const admit = (
    chat: string,
    options: { readonly isMain: boolean; readonly wait: <A>(effect: Effect.Effect<A>) => Effect.Effect<A> },
  ): Effect.Effect<Entry> =>
    Effect.suspend(() => {
      const known = entries.get(chat)
      if (known) {
        known.steps++
        return Effect.succeed(known)
      }
      const others = [...entries.values()].filter(
        (entry) => !entry.isMain && (entry.steps > 0 || !entry.process?.isOver),
      )
      if (options.isMain || others.length < limits.processes - 1) {
        const entry: Entry = { isMain: options.isMain, steps: 1, waitsSince: 0 }
        entries.set(chat, entry)
        return Effect.as(FiberHandle.clear(stopping), entry)
      }
      const next = state.changed
      if (!others.some((entry) => entry.process?.killed)) {
        const oldest = others
          .filter((entry) => entry.steps === 0)
          .reduce<Entry | undefined>(
            (found, entry) => (found && found.waitsSince <= entry.waitsSince ? found : entry),
            undefined,
          )
        if (oldest?.process) {
          oldest.evicted = oldest.process
          oldest.process.kill("SIGKILL")
        }
      }
      return Effect.andThen(options.wait(Deferred.await(next)), admit(chat, options))
    })

  const io: ClaudeIO.Interface = {
    which: () => program,
    // oxlint-disable-next-line ren/no-comments -- Nothing from the worker: its variables have the brain's settings.
    env: () => ({ HOME: home, PATH: "/usr/local/bin:/usr/bin:/bin", LANG: "C.UTF-8" }),
    spawn: (options) => {
      const chat = options.env[chatVariable] ?? ""
      const process = new ContainerProcess.Process(container, options, limits)
      const entry = entries.get(chat)
      if (entry) {
        entry.process = process
        process.once("exit", () => void fork(forget(chat, entry).pipe(Effect.withErrorReporting)))
      }
      return process
    },
    sessionExists: async (sessionId) =>
      container.running &&
      (await quick(
        container,
        ["sh", "-c", `ls ${home}/.claude/projects/*/"$0".jsonl`, sessionId],
        limits.execWithin,
      ).catch(() => 1)) === 0,
    // oxlint-disable-next-line ren/no-comments -- Without a copy of the program's own history, OpenCode gives the new process the chat as text.
    fork: () => Promise.resolve(undefined),
    remove: async (sessionId) => {
      if (container.running)
        await quick(
          container,
          ["sh", "-c", `rm -f ${home}/.claude/projects/*/"$0".jsonl`, sessionId],
          limits.execWithin,
        )
    },
    transport: () => Promise.reject(new Error("The container for Claude runs no other programs")),
  }

  const host: ClaudeAgent.Host = {
    io,
    directory: "/work",
    prepare: Effect.void,
    connection: (endpointId, _options, headers) => ({
      ...ClaudeAgent.connectionOf(
        { apiKey: ModelAccess.placeholderKey, baseURL: `http://${modelHost}/${encodeURIComponent(endpointId)}` },
        headers,
      ),
      [rootVariable]: headers[Usage.headers.rootSession] ?? "",
    }),
    run: (request, step) => {
      const chat = request.sessionID ?? `short-${state.temporary++}`
      const isMain = !request.sessionID || request.sessionID === request.connection?.[rootVariable]
      const named = { ...request, connection: { ...request.connection, [chatVariable]: chat } }
      return Effect.uninterruptibleMask((restore) =>
        Effect.gen(function* () {
          const asked = state.asked
          const entry = yield* admit(chat, { isMain, wait: restore })
          return yield* restore(
            start(asked).pipe(
              Effect.andThen(
                step(named).pipe(
                  // oxlint-disable-next-line ren/no-comments -- The process or its container ended by itself. OpenCode takes the step up again, up to 10 times, and the new process reads the history.
                  Effect.mapError((error) =>
                    entry.process?.isOver && (!entry.process.killed || entry.process === entry.evicted)
                      ? repeated(ClaudeAgent.stopped, error)
                      : error,
                  ),
                ),
              ),
            ),
          ).pipe(
            Effect.ensuring(
              Effect.gen(function* () {
                entry.steps--
                entry.waitsSince = yield* Clock.currentTimeMillis
                yield* changed
                yield* forget(chat, entry)
              }),
            ),
          )
        }),
      )
    },
  }

  return Service.of({
    host,
    failure: Effect.sync(() => state.failure),
    retry: Effect.sync(() => {
      const waiting = state.askedAgain
      state.asked++
      state.askedAgain = Deferred.makeUnsafe<void>()
      Deferred.doneUnsafe(waiting, Effect.void)
    }),
  })
})

export * as ClaudeAgent from "./claude-agent.js"

import { spawn } from "node:child_process"
import { existsSync } from "node:fs"
import { mkdir } from "node:fs/promises"
import { homedir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { AIError } from "@opencode/ai/effect"
import { Config } from "@opencode/core/config"
import { ClaudeInstructions } from "@opencode/core/plugin/provider/claude-agent/instructions"
import { ClaudeIO } from "@opencode/core/plugin/provider/claude-agent/claude/io"
import { ClaudeQueryOptions } from "@opencode/core/plugin/provider/claude-agent/claude/query-options"
import { ClaudeSessions } from "@opencode/core/plugin/provider/claude-agent/claude/sessions"
import { ClaudeStatus } from "@opencode/core/plugin/provider/claude-agent/claude/status"
import { ClaudeAgentLanguageModel } from "@opencode/core/plugin/provider/claude-agent/language-model/claude-agent-language-model"
import { ClaudeProvider } from "@opencode/core/plugin/provider/claude-agent/provider"
import { ClaudeSessionHooks } from "@opencode/core/plugin/provider/claude-agent/session"
import type { SessionRecord } from "@opencode/core/plugin/provider/claude-agent/sync/record"
import { Provider } from "@opencode/core/provider"
import { Plugin } from "@opencode/plugin/effect"
import { SessionID } from "@opencode/schema/session-id"
import type { ModelHooks } from "@opencode/plugin/effect/registration"
import { Models } from "@ren/schema/models"
import { Usage } from "@ren/schema/usage"
import { Effect, Option, Predicate, Schema, Stream } from "effect"

export const runtime = { package: Provider.aisdk(ClaudeProvider.PACKAGE), canonical: ClaudeProvider.ID }

// oxlint-disable-next-line ren/no-comments -- OpenCode restarts `claude` when its connection changes, so only headers that stay the same for the whole chat go here.
const chatHeaders = [Usage.headers.rootSession, Usage.headers.session, Usage.headers.agent, Models.personHeader]

export const executable = () => {
  const sdk = dirname(dirname(fileURLToPath(import.meta.resolve("@anthropic-ai/claude-agent-sdk"))))
  const platforms =
    process.platform === "linux"
      ? [`linux-${process.arch}`, `linux-${process.arch}-musl`]
      : [`${process.platform}-${process.arch}`]
  return platforms
    .map((platform) =>
      join(sdk, `claude-agent-sdk-${platform}`, process.platform === "win32" ? "claude.exe" : "claude"),
    )
    .find((path) => existsSync(path))
}

const ToolsPrefix = Schema.optional(Schema.fromJsonString(Schema.Array(Schema.String)))

// oxlint-disable-next-line ren/no-comments -- On a machine with the tools' memory cap, `claude` starts under the same prefix as the executor, so a chat's `claude` and its helpers count against the cap and the brain survives when they fill memory.
const io: ClaudeIO.Interface = {
  ...ClaudeIO.real,
  which: () => process.env.OPENCODE_CLAUDE_PATH || process.env.REN_CLAUDE || executable(),
  spawn: (options) => {
    const command = [
      ...(Schema.decodeUnknownSync(ToolsPrefix)(process.env.REN_TOOLS_PREFIX) ?? []),
      options.command,
      ...options.args,
    ]
    return spawn(command.at(0) ?? options.command, command.slice(1), {
      ...(options.cwd && { cwd: options.cwd }),
      env: options.env,
      signal: options.signal,
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    })
  },
}

// oxlint-disable-next-line ren/no-comments -- The message of the error for a `claude` that ended by itself during an answer.
export const stopped = "Claude stopped during its answer."

// oxlint-disable-next-line ren/no-comments -- The message of the error for a step that waited for the start of `claude` until a person asked for another try or changed the model.
export const askedAgain = "Claude starts again."

const retryAfterMs = 1000

// oxlint-disable-next-line ren/no-comments -- OpenCode asks the `retry` hook below only for an error of the network.
export const repeated = (message: string, cause?: Error) =>
  new AIError({
    reason: new AIError.Network({
      message,
      transport: "http",
      operation: "read",
      ...(cause && { cause }),
    }),
  })

export interface Host {
  readonly io: ClaudeIO.Interface
  // oxlint-disable-next-line ren/no-comments -- Where `claude` starts. It has no tools of its own there: OpenCode runs every tool on the hand of the chat.
  readonly directory: string
  readonly prepare: Effect.Effect<void>
  readonly connection: (
    endpointId: string,
    options: Record<string, unknown>,
    headers: Record<string, string | undefined>,
  ) => Record<string, string>
  // oxlint-disable-next-line ren/no-comments -- Runs around each model step of a chat.
  readonly run: (
    request: ClaudeSessions.Request,
    step: (request: ClaudeSessions.Request) => Effect.Effect<void, Error>,
  ) => Effect.Effect<void, Error>
}

interface Listed {
  readonly providerID: string
  readonly id: string
}

const isListed = (value: unknown): value is Listed =>
  Predicate.hasProperty(value, "providerID") &&
  Predicate.hasProperty(value, "id") &&
  Predicate.isString(value.providerID) &&
  Predicate.isString(value.id)

// oxlint-disable-next-line ren/no-comments -- OpenCode binds the Claude Agent hooks to provider `claude-agent`, but Ren's Claude models keep their own provider ids: each hook bound to `claude-agent` runs for them instead.
const widen =
  <Spec>(hook: ModelHooks<Spec>, onClaude: (model: Listed) => boolean): ModelHooks<Spec> =>
  (name, callback, options) =>
    Predicate.hasProperty(options, "providerID") && options.providerID === ClaudeProvider.ID
      ? hook(name, (event) =>
          Predicate.hasProperty(event, "model") && isListed(event.model) && onClaude(event.model)
            ? callback(event)
            : Effect.void,
        )
      : hook(name, callback, options)

export const connectionOf = (options: Record<string, unknown>, headers: Record<string, string | undefined> = {}) => {
  const key = Predicate.isString(options.apiKey) ? options.apiKey : undefined
  const keyHeader = Predicate.isString(options.keyHeader) ? options.keyHeader : undefined
  const own = Predicate.isObject(options.headers) ? options.headers : {}
  const keyed: Record<string, string> = key && keyHeader ? { [keyHeader]: `Bearer ${key}` } : {}
  return {
    ...ClaudeQueryOptions.connectionEnv({
      // oxlint-disable-next-line ren/no-comments -- Ren's base URL ends in `/v1`; `claude` adds `/v1/messages` itself.
      settings: {
        ...(Predicate.isString(options.baseURL) && { baseURL: options.baseURL.replace(/\/v1\/?$/u, "") }),
      },
      headers: {
        ...Object.fromEntries(
          Object.entries(own).flatMap(([name, value]): Array<[string, string]> =>
            Predicate.isString(value) ? [[name, value]] : [],
          ),
        ),
        ...keyed,
        ...Object.fromEntries(chatHeaders.flatMap((name) => (headers[name] ? [[name, headers[name]]] : []))),
      },
    }),
    CLAUDE_CODE_OAUTH_TOKEN: key ?? Models.placeholderKey,
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
  }
}

const machine = (): Host => {
  const directory = join(homedir(), ".ren-claude")
  return {
    io,
    directory,
    prepare: Effect.promise(() => mkdir(directory, { recursive: true })).pipe(Effect.asVoid),
    connection: (_endpointId, options, headers) => connectionOf(options, headers),
    run: (request, step) => step(request),
  }
}

export const make = (host = machine()) => {
  const registry = ClaudeSessions.registry()
  return Plugin.define({
    id: "ren.claude",
    effect: (context) =>
      Effect.gen(function* () {
        const claude = new Map<string, string>()
        yield* context.model.transform((editor) => {
          claude.clear()
          for (const model of editor.list())
            if (model.package === runtime.package) claude.set(`${model.providerID}/${model.id}`, model.modelID)
        })
        const onClaude = (model: Listed) => claude.has(`${model.providerID}/${model.id}`)
        yield* host.prepare
        const status = yield* ClaudeStatus.make(host.io, () => Effect.succeed({}))
        const storage: SessionRecord.Storage = {
          get: context.storage.get,
          set: (key, record) =>
            context.storage.set(key, {
              claudeSessionID: record.claudeSessionID,
              ...(record.history && {
                history: record.history.map((each) => ({
                  hash: each.hash,
                  ...(each.claudeMessageID && { claudeMessageID: each.claudeMessageID }),
                })),
              }),
              ...(Predicate.isBoolean(record.interrupted) && { interrupted: record.interrupted }),
            }),
          remove: context.storage.remove,
          scan: context.storage.scan,
        }
        // oxlint-disable-next-line ren/no-comments -- OpenCode ends a step of a stopped turn only when `claude` writes its next word. One that is frozen never does, and the next turn would wait for it. So the end of the turn ends its step here.
        const running = new Set<{
          readonly chat: string | undefined
          readonly at: number
          readonly stop: AbortController
        }>()
        const endStepsOf = (chat: string, before: number) =>
          Effect.sync(() => {
            for (const step of running) if (step.chat === chat && step.at < before) step.stop.abort()
          })
        const sessions = yield* registry.attach({ io: host.io, status, storage, directory: host.directory })
        yield* context.event
          .subscribe({
            types: [
              "session.execution.succeeded",
              "session.execution.failed",
              "session.execution.interrupted",
              "session.deleted",
            ],
          })
          .pipe(
            Stream.runForEach((event) => {
              if (event.type === "session.deleted") return sessions.remove(event.data.sessionID)
              return event.type === "session.execution.interrupted"
                ? Effect.andThen(endStepsOf(event.data.sessionID, event.created), sessions.idle(event.data.sessionID))
                : sessions.idle(event.data.sessionID)
            }),
            Effect.withErrorReporting,
            Effect.forkScoped({ startImmediately: true }),
          )
        yield* context.session.hook("experimental.idle", (event) =>
          Effect.gen(function* () {
            if (event.background.length > 0) return
            const session = yield* context.session.get({ sessionID: event.sessionID }).pipe(Effect.option)
            if (Option.isSome(session) && session.value.parentID) yield* sessions.retire(event.sessionID)
          }),
        )
        const run = Effect.runPromiseWith(yield* Effect.context())
        // oxlint-disable-next-line ren/no-comments -- OpenCode picks the model of a step before the step can wait for Claude to start. The chat can have another model by then, so a step of the old one never goes out: OpenCode takes it up again with the new one.
        const isStillChosen = (endpointId: string, request: ClaudeSessions.Request) =>
          request.sessionID
            ? context.session.get({ sessionID: SessionID.make(request.sessionID) }).pipe(
                Effect.orDie,
                Effect.flatMap((session) =>
                  !session.model ||
                  (session.model.providerID === endpointId &&
                    claude.get(`${session.model.providerID}/${session.model.id}`) === request.model)
                    ? Effect.void
                    : repeated(askedAgain),
                ),
              )
            : Effect.void
        const dependenciesOf = (endpointId: string) => ({
          run: (request: ClaudeSessions.Request, signal: AbortSignal) => {
            const step = { chat: request.sessionID, at: Date.now(), stop: new AbortController() }
            running.add(step)
            return run(
              isStillChosen(endpointId, request).pipe(
                Effect.andThen(
                  host.run(request, (named) => Effect.andThen(isStillChosen(endpointId, named), sessions.run(named))),
                ),
              ),
              { signal: AbortSignal.any([signal, step.stop.signal]) },
            ).finally(() => running.delete(step))
          },
        })
        yield* context.aisdk.hook("sdk", (event) =>
          Effect.sync(() => {
            if (event.package !== ClaudeProvider.PACKAGE) return
            const options = event.options
            const endpointId = event.model.providerID
            const dependencies = dependenciesOf(endpointId)
            event.sdk = {
              languageModel: (modelID: string) => {
                const fixed = new ClaudeAgentLanguageModel.Model(
                  modelID,
                  dependencies,
                  host.connection(endpointId, options, {}),
                )
                return {
                  specificationVersion: fixed.specificationVersion,
                  provider: fixed.provider,
                  modelId: fixed.modelId,
                  supportedUrls: fixed.supportedUrls,
                  doGenerate: (call: Parameters<typeof fixed.doGenerate>[0]) => fixed.doGenerate(call),
                  doStream: (call: Parameters<typeof fixed.doStream>[0]) =>
                    new ClaudeAgentLanguageModel.Model(
                      modelID,
                      dependencies,
                      host.connection(endpointId, options, call.headers ?? {}),
                    ).doStream(call),
                }
              },
            }
          }),
        )
        const widened = {
          ...context,
          session: { ...context.session, hook: widen(context.session.hook, onClaude) },
        }
        // oxlint-disable-next-line ren/no-comments -- A plugin gets no Config, and Ren sets model limits in its provider plugin.
        yield* ClaudeSessionHooks.register(widened).pipe(
          Effect.provideService(
            Config.Service,
            Config.Service.of({ entries: () => Effect.succeed([]), changes: () => Stream.empty }),
          ),
        )
        // oxlint-disable-next-line ren/no-comments -- OpenCode never repeats a step of a Claude model, because `claude` repeats its own requests. It cannot when it is gone itself. OpenCode still ends the turn after 10 tries.
        yield* context.session.hook("retry", (event) =>
          Effect.sync(() => {
            if (event.error.message === stopped) event.decision = { retry: true, delay: retryAfterMs }
            if (event.error.message === askedAgain) event.decision = { retry: true, delay: 0 }
          }),
        )
        yield* ClaudeInstructions.register(widened)
      }),
  })
}

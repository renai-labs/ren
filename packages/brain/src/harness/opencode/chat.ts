export * as OpenCodeChat from "./chat.js"

import type { SessionListInput } from "@opencode/client/effect/api"
import { Permission } from "@opencode/schema/permission"
import { SessionID } from "@opencode/schema/session-id"
import { SessionMessage } from "@opencode/schema/session-message"
import type { Session as OpenCodeSession } from "@opencode/schema/session"
import { RelativePath } from "@opencode/schema/schema"
import { Skill } from "@opencode/schema/skill"
import { HandApi } from "@ren/hand-api/hand-api"
import { FileSystem } from "@ren/schema/file-system"
import type { Models } from "@ren/schema/models"
import type { Session } from "@ren/schema/session"
import { SessionCapabilities } from "@ren/schema/session/capabilities"
import { SessionModel } from "@ren/schema/session/model"
import type { SessionStatus } from "@ren/schema/session/status"
import type { Shell } from "@ren/schema/shell"
import { posix } from "node:path"
import { Clock, Effect, Exit, Fiber, Option, Predicate, Schedule, Schema, Stream, Struct } from "effect"
import type { BrainStorage } from "../../brain-storage.js"
import { Harness } from "../harness.js"
import type { OpenCodeServer } from "./server.js"
import { OpenCodeEvents } from "./events.js"
import { Translate } from "@ren/opencode-transcript/translate"
import { OpenCodeAttachments } from "./attachments.js"
import { RenSnapshot } from "./snapshot.js"
import { RenVcs } from "./vcs.js"

const capabilities = SessionCapabilities.of("opencode")

const withdrawnKey = (inboxId: string) => `ren:withdrawn-input:${inboxId}`

const Speaker = Schema.Struct({
  userID: Schema.String,
  memberID: Schema.optionalKey(Schema.String),
  userName: Schema.optionalKey(Schema.String),
})

export type Speaker = typeof Speaker.Type

export const speakerOf = Schema.decodeUnknownOption(Speaker)

const missing = (error: { readonly message: string }) => Effect.fail(new Harness.NotFound({ message: error.message }))
const conflict = (error: { readonly message: string }) => Effect.fail(new Harness.Conflict({ message: error.message }))
const rejected = (error: { readonly message: string }) => Effect.fail(new Harness.Rejected({ message: error.message }))
const goneOrDie = (message: string) => (error: { readonly message: string }) =>
  RenSnapshot.isGone(error) ? conflict({ message }) : Effect.die(error)
const absent = () => Effect.succeed(false)
const shellMissing = (shellId: string) =>
  Effect.fail(new Harness.NotFound({ message: `Shell ${shellId} is not running or kept` }))
const located = { SessionNotFoundError: missing, LocationNotFoundError: missing }
const hiddenCommands = new Set(["goal"])

const FormOfCall = Schema.Struct({
  kind: Schema.Literal("question"),
  tool: Schema.Struct({ messageID: SessionMessage.ID, id: Schema.String }),
})

const readOne = <A, B>(item: A, translate: (item: A) => Option.Option<B>) =>
  Option.match(translate(item), {
    onNone: () =>
      Effect.logError("The brain cannot read a value OpenCode returned", item).pipe(
        Effect.andThen(Effect.die(new Error("The brain cannot read a value OpenCode returned"))),
      ),
    onSome: Effect.succeed,
  })

const readAll = <A, B>(items: ReadonlyArray<A>, translate: (item: A) => Option.Option<B>) =>
  Effect.forEach(items, (item) =>
    Option.match(translate(item), {
      onNone: () =>
        Effect.as(Effect.logError("The brain cannot read a value OpenCode returned; the list leaves it out", item), []),
      onSome: (read) => Effect.succeed([read]),
    }),
  ).pipe(Effect.map((reads) => reads.flat()))

export const make = (
  host: Pick<
    OpenCodeServer.Instance,
    | "fetch"
    | "client"
    | "interrupt"
    | "undo"
    | "redo"
    | "leaveMove"
    | "models"
    | "shells"
    | "agents"
    | "skills"
    | "commands"
    | "findFiles"
    | "environment"
    | "git"
    | "activate"
    | "chats"
  >,
  catalog: Effect.Effect<Models.Catalog>,
  modelsChanged: Stream.Stream<void>,
  admit?: Harness.Admit,
  storage?: BrainStorage.Service["Service"],
): Harness.Chat => {
  const api = host.client

  const session = (info: OpenCodeSession.Info) => Translate.session(info, capabilities)

  const get = (sessionId: Session.ID) =>
    api.session.get({ sessionID: SessionID.make(sessionId) }).pipe(
      Effect.catchTags({ SessionNotFoundError: missing }, Effect.die),
      Effect.flatMap((info) => readOne(info, session)),
    )

  // oxlint-disable-next-line ren/no-comments -- OpenCode forgets an input that a person withdrew. A page that never got the receipt of that input sends it again, maybe much later, and it must not come back.
  const isWithdrawn = (inboxId: string) =>
    storage
      ? Effect.map(
          Effect.promise(() => storage.get(withdrawnKey(inboxId))),
          Predicate.isNotUndefined,
        )
      : Effect.succeed(false)

  const inbox = (sessionId: Session.ID) =>
    api.session.inbox.list({ sessionID: SessionID.make(sessionId) }).pipe(
      Effect.catchTags({ SessionNotFoundError: missing }, Effect.die),
      Effect.flatMap((items) => readAll(items, Translate.inbox)),
    )

  const delivered = (sessionId: Session.ID, messageId: SessionMessage.ID) =>
    api.session.message
      .get({ sessionID: SessionID.make(sessionId), messageID: messageId })
      .pipe(
        Effect.as(true),
        Effect.catchTags({ SessionNotFoundError: absent, MessageNotFoundError: absent }, Effect.die),
      )

  // oxlint-disable-next-line ren/no-comments -- OpenCode gives an answer to the waiting call in memory only, and the result of the call is its first copy on the disk. A brain that dies before asks the question again.
  const answerSaved = Effect.fnUntraced(function* (sessionID: SessionID, form: { readonly metadata?: unknown }) {
    const call = Schema.decodeUnknownOption(FormOfCall)(form.metadata)
    if (Option.isNone(call)) return
    const status = yield* api.session.message.get({ sessionID, messageID: call.value.tool.messageID }).pipe(
      Effect.map((message) =>
        message.type === "assistant"
          ? message.content
              .flatMap((part) => (part.type === "tool" && part.id === call.value.tool.id ? [part.state.status] : []))
              .at(0)
          : undefined,
      ),
      Effect.catchTags({ SessionNotFoundError: missing, MessageNotFoundError: missing }, Effect.die),
      Effect.repeat({ while: (status) => status === "running", schedule: Schedule.spaced("20 millis") }),
      Effect.timeoutOrElse({
        duration: "5 seconds",
        orElse: () => Effect.fail(new Harness.Unsaved({ message: "Your answer is not saved yet. Send it again." })),
      }),
    )
    if (status === "error")
      return yield* new Harness.Conflict({ message: "The turn ended before your answer was saved." })
  })

  const active = api.session.active().pipe(Effect.orDie, Effect.map(Object.keys))

  return {
    events: Stream.merge(
      modelsChanged.pipe(
        Stream.mapEffect(() =>
          Effect.map(Clock.currentTimeMillis, (created) => ({
            id: `evt_models_${created}`,
            created,
            type: "models.changed" as const,
            data: {},
          })),
        ),
      ),
      OpenCodeEvents.stream(host.fetch).pipe(
        Stream.mapEffect((raw) =>
          Effect.gen(function* () {
            const created = yield* Clock.currentTimeMillis
            const translated = Translate.frame(raw, created)
            if (Option.isNone(translated) && Translate.isAllowed(raw)) {
              yield* Effect.logError(
                "The brain cannot read an OpenCode event Ren supports; clients reread their state",
                raw,
              )
              return [{ id: `evt_resync_${created}`, created, type: "server.connected", data: {} }] as const
            }
            return Option.toArray(translated)
          }),
        ),
        Stream.flattenIterable,
      ),
    ),
    active: Effect.map(active, (ids) => ids.length > 0),
    status: Effect.map(active, (ids) =>
      Object.fromEntries(ids.map((id): [string, SessionStatus.Info] => [id, { type: "busy" }])),
    ),
    models: Effect.gen(function* () {
      const available = yield* host.models
      const listed = (yield* catalog).endpoints
      const endpoints = new Map(listed.map((endpoint) => [endpoint.id, endpoint]))
      const renModels = new Map(
        listed.flatMap((endpoint) => endpoint.models.map((model) => [`${endpoint.id}/${model.id}`, model] as const)),
      )
      return available
        .filter((model) => model.enabled)
        .map((model) => {
          const endpoint = endpoints.get(model.providerID)
          const renModel = renModels.get(`${model.providerID}/${model.id}`)
          const row = {
            id: model.id,
            providerID: model.providerID,
            name: model.name,
            variants: model.variants.map((variant) => ({ id: variant.id })),
            input: model.capabilities.input,
            limit: { context: model.limit.context, output: model.limit.output },
          }
          return endpoint && renModel ? Object.assign(row, SessionModel.listed(endpoint, renModel)) : row
        })
    }),
    get,
    children: (sessionId) =>
      Effect.gen(function* () {
        yield* get(sessionId)
        const children = yield* Stream.paginate(undefined, (cursor: SessionListInput["cursor"]) =>
          api.session.list({ parentID: SessionID.make(sessionId), cursor }).pipe(
            Effect.orDie,
            Effect.map((page) => [page.data, Option.fromNullishOr(page.cursor.next)] as const),
          ),
        ).pipe(Stream.runCollect)
        return yield* readAll(children, session)
      }),
    messages: (sessionId, page) =>
      Effect.gen(function* () {
        const found = yield* api.message
          .list({
            sessionID: SessionID.make(sessionId),
            ...(page.limit && { limit: page.limit }),
            ...(page.cursor ? { cursor: page.cursor } : { order: "desc" }),
          })
          .pipe(
            Effect.catchTags(
              { SessionNotFoundError: missing, InvalidCursorError: rejected, InvalidRequestError: rejected },
              Effect.die,
            ),
          )
        return {
          items: yield* readAll(found.data, Translate.message),
          cursor: {
            ...(found.cursor.previous && { previous: found.cursor.previous }),
            ...(found.cursor.next && !(page.limit && found.data.length < page.limit) && { next: found.cursor.next }),
          },
        }
      }),
    message: (sessionId, messageId) =>
      api.session.message
        .get({ sessionID: SessionID.make(sessionId), messageID: SessionMessage.ID.make(messageId) })
        .pipe(
          Effect.catchTags({ SessionNotFoundError: missing, MessageNotFoundError: missing }, Effect.die),
          Effect.flatMap((info) => readOne(info, Translate.message)),
        ),
    inbox,
    permissions: (sessionId) =>
      api.permission.list({ sessionID: SessionID.make(sessionId) }).pipe(
        Effect.catchTags(located, Effect.die),
        Effect.flatMap((requests) => readAll(requests, Translate.permission)),
      ),
    forms: (sessionId) =>
      api.session.form.list({ sessionID: sessionId }).pipe(
        Effect.catchTags(located, Effect.die),
        Effect.flatMap((forms) => readAll(forms, Translate.form)),
      ),
    prompt: (sessionId, prompt) =>
      OpenCodeAttachments.prompt(host, sessionId, prompt.files ?? [])
        .pipe(
          Effect.flatMap((attachments) => {
            const metadata = {
              ...attachments.metadata,
              ...(prompt.presentation && {
                displayText: prompt.presentation.displayText,
                comments: prompt.presentation.comments,
              }),
              ...Option.match(prompt.sender, {
                onNone: () => ({}),
                onSome: (sender) => ({
                  userID: sender.userId,
                  ...(sender.memberId && { memberID: sender.memberId }),
                  ...(sender.name && { userName: sender.name }),
                  ...(sender.byAgent && { byAgent: true }),
                }),
              }),
            }
            const accept = Effect.fnUntraced(function* () {
              if (yield* isWithdrawn(prompt.id)) return
              yield* api.session
                .prompt({
                  sessionID: SessionID.make(sessionId),
                  id: SessionMessage.ID.make(prompt.id),
                  text: prompt.text,
                  delivery: prompt.delivery,
                  ...(Predicate.isBoolean(prompt.resume) && { resume: prompt.resume }),
                  ...(attachments.files.length > 0 && { files: attachments.files }),
                  ...(prompt.agents && { agents: prompt.agents }),
                  ...(prompt.skills && {
                    skills: prompt.skills.map((skill) => ({ ...skill, id: Skill.ID.make(skill.id) })),
                  }),
                  ...(Object.keys(metadata).length > 0 && { metadata }),
                })
                .pipe(
                  Effect.catchTags({ ...located, ConflictError: conflict, InvalidRequestError: rejected }, Effect.die),
                )
            })
            return admit ? admit(prompt.root ?? sessionId, accept) : accept()
          }),
        )
        .pipe(
          Effect.asVoid,
          Effect.catchTag("Harness.Conflict", (error) =>
            Effect.gen(function* () {
              const sent = yield* delivered(sessionId, SessionMessage.ID.make(prompt.id))
              const queued = (yield* inbox(sessionId)).some((item) => item.id === prompt.id)
              if (!sent && !queued) return yield* error
            }),
          ),
        ),
    compact: (sessionId, id) =>
      api.session.compact({ sessionID: SessionID.make(sessionId), id: SessionMessage.ID.make(id) }).pipe(
        Effect.catchTags({ ...located, ConflictError: conflict }, Effect.die),
        Effect.flatMap((compaction) => readOne(compaction, Translate.compaction)),
      ),
    interrupt: (sessionId, options) =>
      host
        .leaveMove(sessionId)
        .pipe(
          Effect.andThen(
            host.interrupt({ sessionID: SessionID.make(sessionId), ...(options.resume && { resume: true }) }),
          ),
          Effect.catchTags(located, Effect.die),
        ),
    background: (sessionId) =>
      api.session.background({ sessionID: SessionID.make(sessionId) }).pipe(Effect.catchTags(located, Effect.die)),
    rename: (sessionId, title) =>
      api.session.update({ sessionID: SessionID.make(sessionId), title }).pipe(Effect.catchTags(located, Effect.die)),
    revert: {
      stage: (sessionId, messageId, options) =>
        Effect.gen(function* () {
          const sessionID = SessionID.make(sessionId)
          const messageID = SessionMessage.ID.make(messageId)
          const before = options.undoesAll
            ? (yield* api.session.get({ sessionID }).pipe(Effect.catchTags(located, Effect.die))).revert
            : undefined
          const staged = yield* host
            .undo({ sessionID, messageID, ...(before?.messageID === messageID && { staged: before.snapshot }) })
            .pipe(
              Effect.catchTags(
                {
                  "Session.NotFoundError": missing,
                  "Session.MessageNotFoundError": missing,
                  "Session.BusyError": conflict,
                  "Snapshot.Error": goneOrDie(
                    "The device no longer has the files from before this message, so Ren cannot undo it.",
                  ),
                },
                Effect.die,
              ),
            )
          // oxlint-disable-next-line ren/no-comments -- A chat without files has no snapshot, and the schema takes no undefined.
          const revert = { ...Struct.omit(staged, ["snapshot"]), ...(staged.snapshot && { snapshot: staged.snapshot }) }
          return yield* readOne(revert, Translate.revert)
        }),
      clear: (sessionId) =>
        Effect.gen(function* () {
          const sessionID = SessionID.make(sessionId)
          const kept = yield* host.redo(sessionID).pipe(
            Effect.catchTags(
              {
                "Session.NotFoundError": missing,
                "Session.BusyError": conflict,
                "Snapshot.Error": goneOrDie(
                  "The device no longer has the undone changes to the files. Restore again to bring back only the messages.",
                ),
              },
              Effect.die,
            ),
          )
          if (kept.length === 0) return
          yield* api.session
            .synthetic({
              sessionID,
              text: `The messages that were undone are back. These files changed after the undo, so they do not have the changes of these messages: ${kept.join(", ")}`,
              description: `These files changed after the undo, so they stay as they are: ${kept.join(", ")}.`,
              // oxlint-disable-next-line ren/no-comments -- With this state the app shows the notice also to a person who hides notices.
              metadata: { source: "ren.files-kept", state: "error" },
              resume: false,
            })
            .pipe(Effect.orDie)
        }),
      commit: (sessionId) =>
        api.session.revert
          .commit({ sessionID: SessionID.make(sessionId) })
          .pipe(Effect.catchTags({ ...located, SessionBusyError: conflict }, Effect.die)),
    },
    cancelInbox: (sessionId, inboxId) =>
      Effect.gen(function* () {
        const inboxID = SessionMessage.ID.make(inboxId)
        if (storage) yield* Effect.promise(() => storage.put(withdrawnKey(inboxId), sessionId))
        yield* api.session.inbox
          .cancel({ sessionID: SessionID.make(sessionId), inboxID })
          .pipe(Effect.catchTags({ SessionNotFoundError: missing }, Effect.die))
        if (yield* delivered(sessionId, inboxID))
          return yield* new Harness.Conflict({ message: `The session took input ${inboxId} before it was withdrawn` })
      }),
    updateInbox: (sessionId, inboxId, delivery) =>
      api.session.inbox
        .update({ sessionID: SessionID.make(sessionId), inboxID: SessionMessage.ID.make(inboxId), delivery })
        .pipe(Effect.catchTags({ SessionNotFoundError: missing, ConflictError: conflict }, Effect.die)),
    command: (sessionId, command) => {
      if (hiddenCommands.has(command.name))
        return Effect.fail(new Harness.NotFound({ message: `Command not found: ${command.name}` }))
      const accept = () =>
        api.session
          .command({
            sessionID: SessionID.make(sessionId),
            name: command.name,
            text: command.text,
            delivery: command.delivery,
            ...(command.agents && { agents: command.agents }),
            ...(command.skills && {
              skills: command.skills.map((skill) => ({ ...skill, id: Skill.ID.make(skill.id) })),
            }),
          })
          .pipe(
            Effect.catchTags(
              { ...located, CommandNotFoundError: missing, CommandExecutionError: rejected },
              Effect.die,
            ),
          )
      return admit ? admit(command.root ?? sessionId, accept) : accept()
    },
    agents: (sessionId) => host.agents(sessionId).pipe(Effect.flatMap((all) => readAll(all, Translate.agent))),
    skills: (sessionId) => host.skills(sessionId).pipe(Effect.flatMap((all) => readAll(all, Translate.skill))),
    commands: (sessionId) =>
      host.commands(sessionId).pipe(
        Effect.flatMap((all) =>
          readAll(
            all.filter((command) => !hiddenCommands.has(command.name)),
            Translate.command,
          ),
        ),
      ),
    files: (sessionId, search) =>
      host.findFiles(sessionId, search).pipe(Effect.flatMap((all) => readAll(all, Translate.file))),
    listFiles: (sessionId, path) =>
      host
        .environment(sessionId, (environment) =>
          environment.files.list({ ...(path && { path }) }).pipe(
            Effect.catchTags({
              "FileSystem.NotFoundError": () =>
                Effect.fail(
                  new Harness.NotFound({
                    message: `${path ?? "The session’s folder"} is not a folder on the environment`,
                  }),
                ),
              "FileSystem.UnavailableError": (error) => Effect.fail(new Harness.Rejected({ message: error.message })),
            }),
          ),
        )
        .pipe(
          Effect.flatMap((all) => readAll(all, Translate.file)),
          Effect.map((entries) => ({ entries, cursor: null, actions: [] })),
        ),
    readFile: (sessionId, path) =>
      host.environment(sessionId, (environment) =>
        environment.files.read({ path: RelativePath.make(path) }).pipe(
          Effect.catchTags({
            "FileSystem.NotFoundError": () =>
              Effect.fail(new Harness.NotFound({ message: `${path} is not a file on the environment` })),
            "FileSystem.UnavailableError": (error) => Effect.fail(new Harness.Rejected({ message: error.message })),
          }),
          Effect.flatMap((file) =>
            (file.size === 0
              ? Effect.succeed(new Uint8Array())
              : file
                  .stream({
                    // oxlint-disable-next-line ren/no-comments -- The start of an image shows nothing, and one that a model made is often over 1 MiB. One read from a hand holds at most maxFileBytes.
                    bytesToRead: Math.min(
                      file.size,
                      file.mime.startsWith("image/") ? HandApi.maxFileBytes : FileSystem.readLimit,
                    ),
                  })
                  .pipe(Stream.mkUint8Array, Effect.orDie)
            ).pipe(Effect.map((bytes) => FileSystem.contentOf({ path, mime: file.mime, size: file.size, bytes }))),
          ),
        ),
      ),
    vcs: (sessionId, path) =>
      (path
        ? host.git(sessionId, (hand) => RenVcs.make(hand.spawner, posix.join(hand.directory, path)).info())
        : host.environment(sessionId, (environment) => environment.vcs.info())
      ).pipe(Effect.flatMap((info) => readOne(info, Translate.vcs))),
    vcsProjects: (sessionId) => host.git(sessionId, (hand) => RenVcs.projects(hand.spawner, hand.directory)),
    vcsDiff: (sessionId, options) => {
      const context = { ...(Predicate.isNumber(options.context) && { context: options.context }) }
      return (
        options.path
          ? host.git(sessionId, (hand) =>
              RenVcs.make(hand.spawner, posix.join(hand.directory, options.path ?? "")).diff(options.mode, context),
            )
          : host.environment(sessionId, (environment) => environment.vcs.diff(options.mode, context))
      ).pipe(Effect.catchTag("Vcs.DiffError", (error) => Effect.fail(new Harness.Rejected({ message: error.message }))))
    },
    replyPermission: (sessionId, requestId, reply, message) =>
      api.permission
        .reply({
          sessionID: SessionID.make(sessionId),
          requestID: Permission.ID.make(requestId),
          decision: reply,
          ...(message && { message }),
        })
        .pipe(Effect.catchTags({ ...located, PermissionNotFoundError: missing }, Effect.die)),
    replyForm: (sessionId, formId, answer) =>
      Effect.gen(function* () {
        const sessionID = SessionID.make(sessionId)
        const form = yield* api.session.form
          .get({ sessionID, formID: formId })
          .pipe(Effect.catchTags({ ...located, FormNotFoundError: missing }, Effect.die))
        yield* api.session.form.reply({ sessionID, formID: formId, answer }).pipe(
          Effect.catchTags(
            {
              ...located,
              FormNotFoundError: missing,
              FormAlreadySettledError: (error: { readonly message: string }) =>
                Effect.andThen(answerSaved(sessionID, form), conflict(error)),
              FormInvalidAnswerError: rejected,
              InvalidRequestError: rejected,
            },
            Effect.die,
          ),
        )
        yield* answerSaved(sessionID, form)
      }),
    cancelForm: (sessionId, formId) =>
      api.session.form
        .cancel({ sessionID: sessionId, formID: formId })
        .pipe(
          Effect.catchTags({ ...located, FormNotFoundError: missing, FormAlreadySettledError: conflict }, Effect.die),
        ),
    shells: (sessionId) =>
      host.shells(sessionId, (shell) => shell.list()).pipe(Effect.flatMap((all) => readAll(all, Translate.shell))),
    createShell: (sessionId, input) =>
      Effect.gen(function* () {
        yield* host.environment(sessionId, () => Effect.void)
        const sessionID = SessionID.make(sessionId)
        const id = SessionMessage.ID.create()
        const run = yield* api.session.shell({ sessionID, id, command: input.command }).pipe(
          Effect.catchCause((cause) =>
            Effect.logError("The shell command could not run", cause).pipe(
              Effect.andThen(Effect.fail(new Harness.Rejected({ message: "The command did not start" }))),
            ),
          ),
          Effect.forkDetach,
        )
        const poll = api.session.message.get({ sessionID, messageID: id }).pipe(
          Effect.catchTags(
            { SessionNotFoundError: missing, MessageNotFoundError: () => Effect.succeed(undefined) },
            Effect.die,
          ),
          Effect.repeat({
            until: Boolean,
            schedule: Schedule.spaced("50 millis"),
            times: 200,
          }),
        )
        const started = yield* Effect.raceFirst(
          poll,
          Fiber.await(run).pipe(
            Effect.flatMap((exit) => (Exit.isFailure(exit) ? Effect.failCause(exit.cause) : Effect.never)),
          ),
        )
        if (started?.type !== "shell") return yield* new Harness.Rejected({ message: "The command did not start" })
        return yield* host
          .shells(sessionId, (shell) =>
            Effect.gen(function* () {
              if (input.timeout) yield* shell.timeout(started.shellID, input.timeout)
              return yield* shell.get(started.shellID)
            }).pipe(Effect.catchTag("Shell.NotFoundError", () => shellMissing(started.shellID))),
          )
          .pipe(Effect.flatMap((info) => readOne(info, Translate.shell)))
      }),
    shell: (sessionId, shellId) =>
      host
        .shells(sessionId, (shell) =>
          shell.get(shellId).pipe(Effect.catchTag("Shell.NotFoundError", () => shellMissing(shellId))),
        )
        .pipe(Effect.flatMap((info) => readOne(info, Translate.shell))),
    shellOutput: (sessionId, shellId, page) =>
      host
        .shells(sessionId, (shell) =>
          shell.output(shellId, page).pipe(Effect.catchTag("Shell.NotFoundError", () => shellMissing(shellId))),
        )
        .pipe(Effect.map((output): Shell.Output => output)),
    removeShell: (sessionId, shellId) =>
      host.shells(sessionId, (shell) =>
        shell.remove(shellId).pipe(Effect.catchTag("Shell.NotFoundError", () => Effect.void)),
      ),
  }
}

export * as Hand from "./hand.js"

import type { ChatAccess } from "@ren/chat/chat-access"
import { Session } from "@ren/schema/session"
import type { SessionCapabilities } from "@ren/schema/session/capabilities"
import { SessionMessage } from "@ren/schema/session/message"
import { Shell } from "@ren/schema/shell"
import type { Space } from "@ren/schema/space"
import { Effect, Option, Predicate, Schema, Struct } from "effect"
import { RenAuth } from "./auth.js"
import { Binding } from "./binding.js"
import { Link } from "./link.js"
import { Mirror } from "./mirror.js"
import type { RenRpc } from "./rpc.js"

export const patchLimit = 64 * 1024

const changesLimit = 512 * 1024

export const fileLimit = 256 * 1024

const outputLimit = 64 * 1024

const searchLimit = 50

export class NotRen extends Schema.TaggedError<NotRen>()("Hand.NotRen", { message: Schema.String }) {}

class Refused extends Schema.TaggedError<Refused>()("Hand.Refused", { message: Schema.String }) {}

const reason = (error: { readonly _tag: string; readonly message: string }, fallback: string) =>
  error._tag === "ClientError" || !error.message ? fallback : error.message

const cut = (text: string, limit: number) => {
  if (text.length <= limit) return { text, truncated: false }
  const end = text.lastIndexOf("\n", limit)
  return { text: text.slice(0, end > 0 ? end + 1 : limit), truncated: true }
}

// oxlint-disable-next-line no-control-regex -- matches terminal escape sequences, as @ren/chat's TimelineText.shellOutput does
const ansi = /\u001b\[[0-?]*[ -/]*[@-~]|\u001b\][^\u0007]*\u0007/g

const shellInfo = (shell: Shell.Info): RenRpc.ShellInfo =>
  Struct.pick(shell, ["id", "sessionID", "command", "status", "exit"])

const refusals = {
  files: "This Ren session cannot show the files of its hand.",
  shell: "This Ren session cannot run commands on its hand.",
  interrupt: "This Ren session cannot stop its subagents.",
}

const text = (value: unknown) => (Predicate.isString(value) ? value : "")

const toolCallLimit = 30

const detailLimit = 16 * 1024

const mainArgument = (input: Readonly<Record<string, unknown>>) =>
  ["filePath", "path", "command", "pattern", "description", "url", "query"]
    .map((key) => text(input[key]))
    .find(Boolean) ?? ""

// oxlint-disable-next-line ren/no-comments -- An edit's changed files are in its metadata, as OpenCode's own edit row reads them.
const changedFiles = (metadata: Readonly<Record<string, unknown>>) =>
  (Array.isArray(metadata["files"]) ? metadata["files"] : []).flatMap((file) =>
    Predicate.isObject(file) ? [{ path: text(file["relativePath"]), patch: text(file["patch"]) }] : [],
  )

const outputOf = (state: SessionMessage.ToolState) => {
  if (state.status === "error") return state.error.message
  if (state.status !== "completed") return ""
  return state.content.flatMap((content) => (content.type === "text" ? [content.text] : [])).join("\n")
}

const filesOf = (state: SessionMessage.ToolState) => {
  if (state.status !== "completed" && state.status !== "error") return []
  return (state.content ?? []).flatMap((content) => (content.type === "file" ? [content] : []))
}

// oxlint-disable-next-line ren/no-comments -- The bytes a data: URI holds, without decoding it: base64 is 4 characters for 3 bytes, less its padding.
const sizeOf = (uri: string) => {
  if (!uri.startsWith("data:")) return 0
  const comma = uri.indexOf(",")
  const data = uri.slice(comma + 1)
  if (!uri.slice(0, comma).endsWith(";base64")) return data.length
  return Math.floor((data.length * 3) / 4) - (data.length - data.replace(/=+$/u, "").length)
}

const toolFileLimit = 16 * 1024 * 1024

const toolCallOf = (part: SessionMessage.Tool): RenRpc.ToolCall => {
  const state = part.state
  const input = state.status === "streaming" ? {} : state.input
  const metadata = ("metadata" in state && state.metadata) || {}
  const files = changedFiles(metadata)
  const patches = files.map((file) => file.patch).filter(Boolean)
  return {
    id: part.id,
    name: part.name,
    title:
      mainArgument(input) ||
      files
        .map((file) => file.path)
        .filter(Boolean)
        .join(", "),
    status: state.status,
    input: cut(JSON.stringify(input, null, 2), detailLimit).text,
    output: cut(outputOf(state), detailLimit).text,
    diff: cut(patches.length > 0 ? patches.join("\n") : text(metadata["diff"]), patchLimit).text,
    files: filesOf(state).map((file, index) => ({
      index,
      name: file.name ?? "file",
      mime: file.mime,
      size: sizeOf(file.uri),
    })),
  }
}

const waiting = (chat: ChatAccess.Client, sessionID: Session.ID) =>
  chat.session.messages({ sessionID, limit: 20 }).pipe(
    Effect.map((page) => {
      const latest = page.items.find((message) => message.type === "assistant")
      if (latest?.type !== "assistant" || latest.time.completed) return []
      return latest.content.flatMap((part): ReadonlyArray<RenRpc.Work> => {
        if (part.type !== "tool" || part.state.status !== "running") return []
        const state = part.state
        if (part.name === "shell")
          return [
            {
              type: "shell",
              id: text(state.metadata["shellID"]),
              sessionID,
              label: text(state.input["command"]),
              blocking: true,
            },
          ]
        if (part.name !== "subagent") return []
        const child = text(state.metadata["sessionID"]) || text(state.metadata["sessionId"])
        return [
          { type: "subagent", id: child, sessionID: child, label: text(state.input["description"]), blocking: true },
        ]
      })
    }),
  )

export const make = Effect.gen(function* () {
  const links = yield* Link.Service
  const bindings = yield* Binding.Service
  const mirror = yield* Mirror.Service

  const reach = <A, E extends { readonly _tag: string; readonly message: string }>(
    sessionID: string,
    capability: keyof typeof refusals | undefined,
    body: (
      chat: ChatAccess.Client,
      sessionId: Session.ID,
      capabilities: SessionCapabilities.Info,
      spaceId: Space.ID,
    ) => Effect.Effect<A, E>,
  ) =>
    Effect.gen(function* () {
      const id = yield* Schema.decodeUnknownEffect(Session.ID)(sessionID).pipe(
        Effect.mapError(() => new NotRen({ message: "This is not a Ren session." })),
      )
      const bound = Option.filter(
        yield* bindings.get(id).pipe(Effect.mapError((error) => new Refused({ message: error.message }))),
        (info) => !info.sessionId || info.sessionId === id,
      )
      if (Option.isNone(bound)) return yield* new NotRen({ message: "This is not a Ren session." })
      if (!bound.value.sessionId)
        return yield* new Refused({ message: "This Ren session starts on Ren with its first prompt." })
      if (bound.value.rootId)
        return yield* new Refused({ message: "This is a Ren subagent. Open this panel in its parent session." })
      const link = yield* links.open(id)
      const chat = yield* link.client.pipe(
        Effect.timeoutOrElse({
          duration: "1 minute",
          orElse: () => Effect.fail(new Refused({ message: "Ren’s brain did not answer within a minute." })),
        }),
        Effect.mapError((error) => {
          if (error._tag === "Hand.Refused") return error
          if (error.cause instanceof RenAuth.SignedOut) return error.cause
          return new Refused({
            message: error.cause instanceof Error ? error.cause.message : "Ren could not reach the session’s brain.",
          })
        }),
      )
      const info = yield* chat.session
        .get({ sessionID: id })
        .pipe(Effect.mapError((error) => new Refused({ message: reason(error, "Ren’s brain did not answer.") })))
      if (capability && !info.capabilities[capability]) return yield* new Refused({ message: refusals[capability] })
      return yield* body(chat, id, info.capabilities, bound.value.spaceId).pipe(
        Effect.mapError((error) => new Refused({ message: reason(error, "Ren’s brain did not answer.") })),
      )
    }).pipe(Effect.scoped)

  return {
    changes: (input: { readonly sessionID: string; readonly path?: string; readonly mode?: RenRpc.DiffMode }) =>
      reach(input.sessionID, "files", (chat, sessionID) =>
        Effect.gen(function* () {
          const projects = yield* chat.vcs.projects({ sessionID })
          const path = input.path ?? projects.at(0)?.path ?? ""
          const mode = input.mode ?? "working"
          const vcs = yield* chat.vcs.get({ sessionID, ...(path && { path }) })
          const files = vcs.provider ? yield* chat.vcs.diff({ sessionID, mode, context: 3, ...(path && { path }) }) : []
          const budget = { left: changesLimit }
          return {
            projects,
            path,
            mode,
            repository: Boolean(vcs.provider),
            branch: vcs.branch,
            files: files.map((file) => {
              const patch = cut(file.patch, Math.min(patchLimit, budget.left))
              budget.left -= patch.text.length
              return {
                file: file.file,
                status: file.status,
                additions: file.additions,
                deletions: file.deletions,
                patch: patch.text,
                truncated: patch.truncated,
              }
            }),
          }
        }),
      ),
    listFiles: (input: { readonly sessionID: string; readonly path?: string }) =>
      reach(input.sessionID, "files", (chat, sessionID) =>
        chat.file.list({ sessionID, ...(input.path && { path: input.path }) }).pipe(
          Effect.map((page) => ({
            path: input.path ?? "",
            entries: page.entries.map((entry) => Struct.pick(entry, ["path", "type", "size"])),
          })),
        ),
      ),
    searchFiles: (input: { readonly sessionID: string; readonly query: string }) =>
      reach(input.sessionID, "files", (chat, sessionID) =>
        chat.file.search({ sessionID, query: input.query, limit: searchLimit }).pipe(
          Effect.map((entries) => ({
            entries: entries.map((entry) => Struct.pick(entry, ["path", "type", "size"])),
          })),
        ),
      ),
    readFile: (input: { readonly sessionID: string; readonly path: string }) =>
      reach(input.sessionID, "files", (chat, sessionID) =>
        chat.file.read({ sessionID, path: input.path }).pipe(
          Effect.map((file) => {
            const binary = file.encoding === "base64"
            const content = cut(binary ? "" : file.content, fileLimit)
            return {
              path: file.path,
              size: file.size,
              binary,
              content: content.text,
              truncated: file.truncated || content.truncated,
            }
          }),
        ),
      ),
    runShell: (input: { readonly sessionID: string; readonly command: string }) =>
      reach(input.sessionID, "shell", (chat, sessionID) =>
        chat.shell.create({ sessionID, command: input.command }).pipe(Effect.map(shellInfo)),
      ),
    listShells: (input: { readonly sessionID: string }) =>
      reach(input.sessionID, "shell", (chat, sessionID) =>
        chat.shell.list({ sessionID }).pipe(Effect.map((shells) => ({ shells: shells.map(shellInfo) }))),
      ),
    readShell: (input: { readonly sessionID: string; readonly shellID: string; readonly cursor: number }) =>
      reach(input.sessionID, "shell", (chat, sessionID) =>
        Effect.gen(function* () {
          const shellID = yield* Schema.decodeUnknownEffect(Shell.ID)(input.shellID)
          const shell = yield* chat.shell.get({ sessionID, shellID })
          const output = yield* chat.shell.output({ sessionID, shellID, cursor: input.cursor, limit: outputLimit })
          return {
            shell: shellInfo(shell),
            ...output,
            output: output.output.replaceAll(ansi, "").replaceAll(/\r\n?/g, "\n"),
          }
        }),
      ),
    stopShell: (input: { readonly sessionID: string; readonly shellID: string }) =>
      reach(input.sessionID, "shell", (chat, sessionID) =>
        Schema.decodeUnknownEffect(Shell.ID)(input.shellID).pipe(
          Effect.flatMap((shellID) => chat.shell.remove({ sessionID, shellID })),
          Effect.as({}),
        ),
      ),
    activity: (input: { readonly sessionID: string }) =>
      reach(input.sessionID, undefined, (chat, sessionID, capabilities) =>
        Effect.gen(function* () {
          const waited = yield* waiting(chat, sessionID)
          const shells = capabilities.shell
            ? (yield* chat.shell.list({ sessionID }).pipe(Effect.catchTag("ClientError", () => Effect.succeed([]))))
                .filter((shell) => shell.status === "running")
                .map((shell): RenRpc.Work => ({
                  type: "shell",
                  id: shell.id,
                  sessionID: shell.sessionID,
                  label: shell.command,
                  blocking: false,
                }))
            : []
          const children = yield* chat.session.children({ sessionID })
          const running = yield* chat.session.status()
          const subagents = children
            .filter((child) => running[child.id]?.type === "busy")
            .map((child): RenRpc.Work => ({
              type: "subagent",
              id: child.id,
              sessionID: child.id,
              label: (child.title ?? child.id).replace(/\s+\(@[^)]+ subagent\)$/u, ""),
              blocking: false,
            }))
          const live = [...shells, ...subagents]
          const named = new Map(live.map((item) => [`${item.type}:${item.label}`, item]))
          const blocking = waited.map((work) => {
            const found = work.id ? undefined : named.get(`${work.type}:${work.label}`)
            return found ? Struct.assign(found, { blocking: true }) : work
          })
          const known = new Set(blocking.map((work) => work.id))
          return { items: [...blocking, ...live.filter((item) => !known.has(item.id))] }
        }),
      ),
    toolCalls: (input: { readonly sessionID: string }) =>
      reach(input.sessionID, undefined, (chat, sessionID) =>
        chat.session.messages({ sessionID, limit: 20 }).pipe(
          Effect.map((page) => ({
            calls: page.items
              .flatMap((message) =>
                message.type === "assistant"
                  ? message.content.filter((part): part is SessionMessage.Tool => part.type === "tool").toReversed()
                  : [],
              )
              .slice(0, toolCallLimit)
              .map(toolCallOf),
          })),
        ),
      ),
    // oxlint-disable-next-line ren/no-comments -- One file of a tool call, read from the brain when the panel shows it: Ren's saved transcript drops a message larger than its sync limit, so an image is usually only on the brain.
    toolFile: (input: { readonly sessionID: string; readonly id: string; readonly index: number }) =>
      reach(input.sessionID, undefined, (chat, sessionID) =>
        Effect.gen(function* () {
          const page = yield* chat.session.messages({ sessionID, limit: 20 })
          const file = page.items
            .flatMap((message) => (message.type === "assistant" ? message.content : []))
            .flatMap((part) => (part.type === "tool" && part.id === input.id ? filesOf(part.state) : []))
            .at(input.index)
          if (!file) return yield* new Refused({ message: "Ren no longer has this file among the latest tool calls." })
          if (!file.uri.startsWith("data:"))
            return yield* new Refused({ message: "Ren’s brain keeps this file where the panel cannot read it." })
          if (sizeOf(file.uri) > toolFileLimit)
            return yield* new Refused({ message: "This file is larger than 16 MiB, too large to show here." })
          return { name: file.name ?? "file", mime: file.mime, uri: file.uri }
        }),
      ),
    // oxlint-disable-next-line ren/no-comments -- The messages queued on Ren for the session, from any person or client: OpenCode's own queue shows only this OpenCode's prompts.
    queued: (input: { readonly sessionID: string }) =>
      reach(input.sessionID, undefined, (chat, sessionID, _capabilities, spaceId) =>
        Effect.gen(function* () {
          const me = yield* mirror.me
          const senderName = (userId: string | undefined) =>
            !userId || Option.contains(me, userId) ? Effect.succeed("You") : mirror.name(spaceId, userId)
          const items = (yield* chat.session.inbox.list({ sessionID })).filter((item) => item.type === "user")
          return {
            items: yield* Effect.forEach(items, (item) =>
              Effect.map(senderName(item.payload.sender?.userId), (from) => ({
                id: item.id,
                text: item.payload.text,
                delivery: item.delivery,
                from,
              })),
            ),
          }
        }),
      ),
    sendQueued: (input: { readonly sessionID: string; readonly id: string }) =>
      reach(input.sessionID, undefined, (chat, sessionID) =>
        Schema.decodeUnknownEffect(SessionMessage.ID)(input.id).pipe(
          Effect.flatMap((inboxID) => chat.session.inbox.update({ sessionID, inboxID, delivery: "steer" })),
          Effect.as({}),
        ),
      ),
    cancelQueued: (input: { readonly sessionID: string; readonly id: string }) =>
      reach(input.sessionID, undefined, (chat, sessionID) =>
        Schema.decodeUnknownEffect(SessionMessage.ID)(input.id).pipe(
          Effect.flatMap((inboxID) => chat.session.inbox.cancel({ sessionID, inboxID })),
          Effect.as({}),
        ),
      ),
    background: (input: { readonly sessionID: string }) =>
      reach(input.sessionID, undefined, (chat, sessionID) =>
        Effect.gen(function* () {
          const moved = yield* waiting(chat, sessionID)
          if (moved.length > 0) yield* chat.session.background({ sessionID })
          return { moved }
        }),
      ),
    stopSubagent: (input: { readonly sessionID: string; readonly childID: string }) =>
      reach(input.sessionID, "interrupt", (chat) =>
        Schema.decodeUnknownEffect(Session.ID)(input.childID).pipe(
          Effect.flatMap((child) => chat.session.interrupt({ sessionID: child })),
          Effect.as({}),
        ),
      ),
  }
})

export * as RenServer from "./ren.js"

import { Auth } from "@ren/schema/auth"
import { Session } from "@ren/schema/session"
import { FileSystem } from "@ren/schema/file-system"
import { SessionCapabilities } from "@ren/schema/session/capabilities"
import type { SessionCatalog } from "@ren/schema/session/catalog"
import type { SessionEvent } from "@ren/schema/session/event"
import { SessionInbox } from "@ren/schema/session/inbox"
import { SessionInfo } from "@ren/schema/session/info"
import { SessionMessage } from "@ren/schema/session/message"
import { SessionModel } from "@ren/schema/session/model"
import { SessionLinks } from "@ren/schema/session/links"
import { SessionUsage } from "@ren/schema/session/usage"
import { PullRequest } from "@ren/schema/pull-request"
import { Drive } from "@ren/schema/drive"
import type { SessionVcs } from "@ren/schema/session/vcs"
import { Shell } from "@ren/schema/shell"
import { Factory } from "@ren/schema/factory"
import { Form } from "@ren/schema/form"
import { Permission } from "@ren/schema/permission"
import { Pagination } from "@ren/schema/pagination"
import { AppProfile } from "@ren/schema/app-profile"
import { GitHost } from "@ren/schema/git-host"
import { WriteResult } from "@ren/schema/write-result"
import { Settings } from "@ren/schema/settings"
import { Space } from "@ren/schema/space"
import { SpaceSettings } from "@ren/schema/space-settings"
import { SpaceMember } from "@ren/schema/space-member"
import type { OpenCodeHost } from "@ren/cell/testing"
import { DateTime, Effect, Option, Queue, Schema, Stream, Struct } from "effect"

export interface Prompt {
  readonly sessionID: string
  readonly id: string
  readonly text: string
  readonly delivery: string
  readonly files?: ReadonlyArray<{ readonly path: string; readonly name: string }>
  readonly agents?: ReadonlyArray<{ readonly name: string; readonly mention?: typeof Mention.Type }>
  readonly skills?: ReadonlyArray<{ readonly id: string; readonly mention?: typeof Mention.Type }>
}

export interface Options {
  readonly chat?: (path: string, request: Request) => Promise<Response>
  readonly created?: (sessionId: Session.ID) => Promise<void>
  readonly imported?: (sessionId: Session.ID, transcript: unknown) => Promise<void>
  readonly saved?: (sessionId: string, url: URL) => Promise<Response>
}

const Created = Schema.Struct({ id: Session.ID, spaceId: Space.ID, model: Schema.optional(SessionModel.Ref) })
const Imported = Schema.Struct({
  spaceId: Space.ID,
  harness: Schema.String,
  model: Schema.optional(SessionModel.Ref),
  transcript: Schema.Json,
})
const Exported = Schema.Struct({ info: Schema.Struct({ title: Schema.String }) })
const Mention = Schema.Struct({ start: Schema.Number, end: Schema.Number, text: Schema.String })
const Prompted = Schema.Struct({
  id: Schema.String,
  text: Schema.String,
  delivery: Schema.String,
  files: Schema.optionalKey(Schema.Array(Schema.Struct({ path: Schema.String, name: Schema.String }))),
  agents: Schema.optionalKey(
    Schema.Array(Schema.Struct({ name: Schema.String, mention: Schema.optionalKey(Mention) })),
  ),
  skills: Schema.optionalKey(Schema.Array(Schema.Struct({ id: Schema.String, mention: Schema.optionalKey(Mention) }))),
})
const Renamed = Schema.Struct({ title: Schema.String })
const Switched = Schema.Struct({ model: SessionModel.Ref })
const Compacted = Schema.Struct({ id: SessionMessage.ID })
const Uploading = Schema.Struct({
  spaceId: Schema.optionalKey(Schema.String),
  path: Schema.String,
  size: Schema.Number,
})
const PermissionReplied = Schema.Struct({
  reply: Permission.Reply,
  message: Schema.optionalKey(Schema.NullOr(Schema.String)),
})

export type Answer =
  | { readonly type: "permission"; readonly requestID: string; readonly reply: string; readonly message?: string }
  | { readonly type: "form"; readonly formID: string; readonly answer: Form.Answer }
  | { readonly type: "cancel"; readonly formID: string }

export interface Upload {
  readonly spaceId: string | undefined
  readonly path: string
  readonly bytes: Uint8Array
}
const Command = Schema.Struct({ command: Schema.String })
const Staged = Schema.Struct({ messageID: SessionMessage.ID })
const Ran = Schema.Struct({ name: Schema.String, text: Schema.String })
const Delivered = Schema.Struct({ delivery: SessionInbox.Delivery })
const SignIn = Schema.Struct({ profileId: Schema.String, item: Schema.Struct({ mcp: Schema.String }) })

export interface Revert {
  readonly sessionID: string
  readonly action: "stage" | "clear" | "commit"
  readonly messageID?: SessionMessage.ID
}

export interface Switch {
  readonly sessionID: string
  readonly model: SessionModel.Ref
}

const choices: SessionModel.Choices = {
  models: [{ id: "stub-model", providerID: "stub", name: "Stub", variants: [{ id: "high" }] }],
}

export const pricedChoices: SessionModel.Choices = {
  models: [
    {
      id: "stub-model",
      providerID: "stub",
      name: "Stub",
      variants: [{ id: "high" }],
      price: { input: 3, output: 15, cacheRead: 0.3 },
    },
    { id: "own-model", providerID: "own", name: "Own", variants: [] },
  ],
}

export const otherChoices: SessionModel.Choices = {
  models: [
    { id: "first-model", providerID: "stub", name: "First", variants: [] },
    { id: "other-model", providerID: "stub", name: "Other", variants: [{ id: "low" }] },
  ],
  default: { providerID: "stub", id: "other-model" },
}

interface Person {
  readonly id: Auth.UserID
  readonly name: string
}

interface Joined {
  readonly id: Space.ID
  readonly slug: string
  readonly name: string
}

export const frame = (type: string, data: object) => ({
  id: `evt_${crypto.randomUUID()}`,
  created: Date.now(),
  type,
  data,
})

export const make = Effect.fnUntraced(function* (options: Options = {}) {
  const prompted = yield* Queue.unbounded<Prompt>()
  const interrupted = yield* Queue.unbounded<string>()
  const opened = yield* Queue.unbounded<number>()
  const checked = yield* Queue.unbounded<string>()
  const prepared = yield* Queue.unbounded<Space.ID>()
  const closed = yield* Queue.unbounded<string>()
  const renamed = yield* Queue.unbounded<string>()
  const refused = yield* Queue.unbounded<string>()
  const archived = yield* Queue.unbounded<string>()
  const compacted = yield* Queue.unbounded<SessionMessage.ID>()
  const reverted = yield* Queue.unbounded<Revert>()
  const answered = yield* Queue.unbounded<Answer>()
  const uploaded = yield* Queue.unbounded<Upload>()
  const accessed = yield* Queue.unbounded<string>()
  const backgrounded = yield* Queue.unbounded<string>()
  const encoder = new TextEncoder()
  const streams = new Set<ReadableStreamDefaultController<Uint8Array>>()
  const alpha: Joined = { id: Space.ID.create(), slug: "alpha", name: "Alpha" }
  const beta: Joined = { id: Space.ID.create(), slug: "beta", name: "Beta" }
  const me: Person = { id: Auth.UserID.create(), name: "Ada" }
  const bea: Person = { id: Auth.UserID.create(), name: "Bea" }
  const state = {
    spaceId: alpha.id,
    alpha,
    beta,
    spaces: [alpha, beta],
    me,
    bea,
    members: [me, bea],
    messages: new Map<string, SessionMessage.User>(),
    models: new Map<string, SessionModel.Choices>(),
    created: Array.of<typeof Created.Type>(),
    imported: Array.of<typeof Imported.Type & { readonly id: Session.ID }>(),
    refuseImport: (): Response | undefined => undefined,
    prompts: Array.of<Prompt>(),
    delivered: new Set<string>(),
    busy: new Set<string>(),
    titles: new Map<string, string>(),
    renames: Array.of<{ readonly sessionID: string; readonly title: string }>(),
    staged: new Map<string, SessionMessage.ID>(),
    commands: Array.of<SessionCatalog.Command>(),
    settings: Schema.decodeUnknownSync(Settings.Info)({}),
    canUpdate: true,
    github: Array.of<GitHost.Repository>(),
    profiles: Array.of<AppProfile.Info>(),
    inbox: Array.of<SessionInbox.User>(),
    signIns: Array.of<{ readonly profileId: string; readonly mcp: string }>(),
    ran: Array.of<{ readonly sessionID: string; readonly name: string; readonly text: string }>(),
    refusing: false,
    answer: (_prompt: Prompt): void => undefined,
    remoteModels: new Map<string, SessionModel.Ref>(),
    compactable: true,
    switches: Array.of<Switch>(),
    local: Array.of<string>(),
    compactions: new Map<string, SessionMessage.CompactionCompleted>(),
    compact: (sessionID: string, id: SessionMessage.ID): void => {
      send(frame("session.compaction.started", { sessionID, reason: "manual", recent: "", inputID: id }))
      send(frame("session.compaction.ended", { sessionID, reason: "manual", text: "the summary", recent: "" }))
    },
    oauth: { deny: false, refuse: false, revoked: Array.of<string>() },
    permissions: Array.of<Permission.Request>(),
    forms: Array.of<Form.Info>(),
    children: Array.of<Session.ID>(),
    answers: Array.of<Answer>(),
    sessions: Array.of<Session.Info>(),
    saved: new Map<string, ReadonlyArray<SessionMessage.Info>>(),
    listed: Array.of<URLSearchParams>(),
    reads: Array.of<string>(),
    uploads: Array.of<Upload>(),
    maxUploadBytes: Drive.maxUploadBytes,
    agents: Array.of<SessionCatalog.Agent>(),
    skills: Array.of<SessionCatalog.Skill>(),
    boot: new Map<string, { readonly status: string; readonly phase?: string; readonly reason?: string }>(),
    accessed: Array.of<string>(),
    retries: Array.of<{ readonly sessionID: string; readonly body: string }>(),
    links: new Map<string, SessionLinks.Info>(),
    pulls: new Map<string, ReadonlyArray<PullRequest.Info>>(),
    usage: new Map<string, SessionUsage.Info>(),
    interruptible: true,
    hand: {
      files: true,
      shell: true,
      tree: new Map<string, string>(),
      projects: Array.of<SessionVcs.Project>(),
      diffs: new Map<string, ReadonlyArray<SessionInfo.FileDiff>>(),
      shells: new Map<string, { info: Shell.Info; output: string }>(),
    },
  }
  const send = (event: ReturnType<typeof frame> | SessionEvent.Frame) => {
    for (const controller of streams) controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`))
  }
  const info = (id: Session.ID, spaceId: Space.ID, origin: Session.Origin = "chat") =>
    Schema.encodeSync(Session.Info)(
      state.sessions.find((each) => each.id === id) ?? {
        id,
        spaceId,
        createdBy: Auth.UserID.make("usr_test"),
        agentId: null,
        origin,
        harness: "opencode",
        title: state.titles.get(id) ?? null,
        status: "idle",
        capabilities: SessionCapabilities.of("opencode"),
        createdAt: DateTime.nowUnsafe(),
        updatedAt: DateTime.nowUnsafe(),
        archivedAt: null,
        filesResetAt: null,
      },
    )
  const space = (each: Joined) =>
    Schema.encodeSync(Space.Info)({
      ...each,
      organizationId: Auth.OrganizationID.make("org_test"),
      kind: "shared",
      ownerUserId: null,
      description: null,
      icon: null,
      brainScope: "space",
      brain: { provider: null, environmentTemplateId: null },
      hand: Space.defaultHand,
      compute: { isPending: false, shutdown: null, lastShutdown: null },
      memberCount: 1,
      membershipId: Space.MembershipID.make("spm_test"),
      factory: Factory.empty,
      canUpdate: true,
      canJoin: false,
      canRequestJoin: false,
      joinRequestId: null,
      canAddMember: true,
      canRemoveMember: true,
      canArchive: true,
      createdAt: DateTime.nowUnsafe(),
      updatedAt: DateTime.nowUnsafe(),
      archivedAt: null,
    })
  const subscribe = (request: Request) => {
    const owner = atob((request.headers.get("authorization") ?? "").replace("Basic ", "")).replace("ren:token-", "")
    const opening: { controller?: ReadableStreamDefaultController<Uint8Array> } = {}
    const body = new ReadableStream<Uint8Array>({
      start: (controller) => {
        opening.controller = controller
        streams.add(controller)
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(frame("server.connected", {}))}\n\n`))
        Queue.offerUnsafe(opened, streams.size)
      },
      cancel: () => {
        if (opening.controller) streams.delete(opening.controller)
        Queue.offerUnsafe(closed, owner)
      },
    })
    return new Response(body, { headers: { "content-type": "text/event-stream" } })
  }
  const session = async (sessionID: string, request: Request) => {
    if (request.method === "PATCH") {
      const title = Schema.decodeUnknownSync(Renamed)(await request.json()).title
      state.renames.push({ sessionID, title })
      state.titles.set(sessionID, title)
      Queue.offerUnsafe(renamed, title)
      send(frame("session.renamed", { sessionID, title }))
      return new Response(null, { status: 204 })
    }
    const title = state.titles.get(sessionID)
    const model =
      state.remoteModels.get(sessionID) ??
      [...state.created, ...state.imported].find((each) => each.id === sessionID)?.model
    return Response.json(
      Schema.encodeSync(SessionInfo.Info)({
        id: Session.ID.make(sessionID),
        ...(title && { title }),
        ...(model && { model: { providerID: model.providerID, id: model.id, variant: model.variant ?? "default" } }),
        ...(state.staged.has(sessionID) && {
          revert: { messageID: state.staged.get(sessionID) ?? SessionMessage.ID.create() },
        }),
        cost: 0,
        tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
        time: { created: DateTime.nowUnsafe(), updated: DateTime.nowUnsafe() },
        capabilities: Struct.assign(SessionCapabilities.of("opencode"), {
          compact: state.compactable,
          files: state.hand.files,
          shell: state.hand.shell,
          interrupt: state.interruptible,
        }),
      }),
    )
  }
  const missing = () => Response.json({ _tag: "NotFoundError", message: "No such request" }, { status: 404 })
  const record = (answer: Answer) => {
    state.answers.push(answer)
    Queue.offerUnsafe(answered, answer)
  }
  const entry = (path: string): FileSystem.Entry =>
    path.endsWith("/")
      ? { path, type: "directory" }
      : { path, type: "file", size: state.hand.tree.get(path)?.length ?? 0 }
  const notFound = (message: string) => Response.json({ _tag: "NotFoundError", message }, { status: 404 })
  const files = (url: URL) => {
    const paths = [...state.hand.tree.keys()]
    const path = url.searchParams.get("path") ?? ""
    if (url.pathname.endsWith("/read")) {
      const text = state.hand.tree.get(path)
      if (text === undefined) return notFound(`No file ${path}`)
      const bytes = encoder.encode(text)
      return Response.json(
        Schema.encodeSync(FileSystem.Content)(
          FileSystem.contentOf({ path, mime: "text/plain", size: bytes.length, bytes }),
        ),
      )
    }
    if (!url.pathname.endsWith("/list")) {
      const query = url.searchParams.get("query") ?? ""
      return Response.json(paths.filter((each) => each.includes(query)).map(entry))
    }
    const names = new Set(
      paths
        .filter((each) => each.startsWith(path))
        .map((each) => {
          const rest = each.slice(path.length)
          const slash = rest.indexOf("/")
          return path + (slash === -1 ? rest : rest.slice(0, slash + 1))
        }),
    )
    const entries = [...names].toSorted().map(entry)
    return Response.json({
      entries: [
        ...entries.filter((each) => each.type === "directory"),
        ...entries.filter((each) => each.type === "file"),
      ],
      cursor: null,
      actions: [],
    })
  }
  const vcs = (url: URL) => {
    const path = url.searchParams.get("path") ?? ""
    if (url.pathname.endsWith("/projects")) return Response.json(state.hand.projects)
    const project = state.hand.projects.find((each) => each.path === path)
    if (url.pathname.endsWith("/diff"))
      return Response.json(state.hand.diffs.get(`${path}:${url.searchParams.get("mode") ?? "working"}`) ?? [])
    return Response.json(
      project ? { provider: "git", branch: { current: project.branch, default: "main" } } : { branch: {} },
    )
  }
  const shells = async (sessionID: string, request: Request) => {
    const url = new URL(request.url)
    const id = url.pathname.split("/")[5]
    const found = id ? state.hand.shells.get(id) : undefined
    if (request.method === "POST") {
      const info: Shell.Info = {
        id: Shell.ID.make(`sh_${crypto.randomUUID()}`),
        sessionID: Session.ID.make(sessionID),
        status: "running",
        command: Schema.decodeUnknownSync(Command)(await request.json()).command,
        time: { started: Date.now() },
      }
      state.hand.shells.set(info.id, { info, output: "" })
      return Response.json(info)
    }
    if (!id)
      return Response.json(
        [...state.hand.shells.values()].filter((each) => each.info.status === "running").map((each) => each.info),
      )
    if (!found) return notFound(`No shell ${id}`)
    if (request.method === "DELETE") {
      found.info = Struct.assign(found.info, { status: "killed" as const })
      state.hand.shells.delete(id)
      return new Response(null, { status: 204 })
    }
    if (!url.pathname.endsWith("/output")) return Response.json(found.info)
    const cursor = Number(url.searchParams.get("cursor") ?? 0)
    const output = found.output.slice(cursor, cursor + Number(url.searchParams.get("limit") ?? found.output.length))
    return Response.json({ output, cursor: cursor + output.length, size: found.output.length, truncated: false })
  }
  const routes: Record<string, ((sessionID: string, request: Request) => Promise<Response>) | undefined> = {
    session,
    inbox: async (_sessionID, request) => {
      const id = new URL(request.url).pathname.split("/")[5]
      if (!id) return Response.json(Schema.encodeSync(Schema.Array(SessionInbox.Info))(state.inbox))
      if (request.method === "DELETE") state.inbox = state.inbox.filter((item) => item.id !== id)
      else {
        const delivery = Schema.decodeUnknownSync(Delivered)(await request.json()).delivery
        state.inbox = state.inbox.map((item) => (item.id === id ? Struct.assign(item, { delivery }) : item))
      }
      return new Response(null, { status: 204 })
    },
    command: async (sessionID, request) => {
      if (request.method === "GET") return Response.json(state.commands)
      const ran = Schema.decodeUnknownSync(Ran)(await request.json())
      state.ran.push({ sessionID, name: ran.name, text: ran.text })
      return new Response(null, { status: 204 })
    },
    revert: async (sessionID, request) => {
      if (request.method === "DELETE") {
        state.staged.delete(sessionID)
        Queue.offerUnsafe(reverted, { sessionID, action: "clear" })
        return new Response(null, { status: 204 })
      }
      if (new URL(request.url).pathname.endsWith("/commit")) {
        if (!state.staged.has(sessionID)) return notFound("No staged revert")
        state.staged.delete(sessionID)
        Queue.offerUnsafe(reverted, { sessionID, action: "commit" })
        return new Response(null, { status: 204 })
      }
      const messageID = Schema.decodeUnknownSync(Staged)(await request.json()).messageID
      state.staged.set(sessionID, messageID)
      Queue.offerUnsafe(reverted, { sessionID, action: "stage", messageID })
      send(frame("session.revert.staged", { sessionID, revert: { messageID } }))
      return Response.json(Schema.encodeSync(SessionInfo.Revert)({ messageID }))
    },
    children: (sessionID) =>
      Promise.resolve(
        Response.json(
          state.children.map((id) =>
            Schema.encodeSync(SessionInfo.Info)({
              id,
              parentID: Session.ID.make(sessionID),
              ...(state.titles.has(id) && { title: state.titles.get(id) ?? "" }),
              cost: 0,
              tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
              time: { created: DateTime.nowUnsafe(), updated: DateTime.nowUnsafe() },
              capabilities: SessionCapabilities.of("opencode"),
            }),
          ),
        ),
      ),
    permission: async (sessionID, request) => {
      const requestID = new URL(request.url).pathname.split("/")[5]
      if (!requestID)
        return Response.json(
          Schema.encodeSync(Schema.Array(Permission.Request))(
            state.permissions.filter((each) => each.sessionID === sessionID),
          ),
        )
      const found = state.permissions.find((each) => each.id === requestID && each.sessionID === sessionID)
      if (!found) return missing()
      const body = Schema.decodeUnknownSync(PermissionReplied)(await request.json())
      record({ type: "permission", requestID, reply: body.reply, ...(body.message && { message: body.message }) })
      state.permissions = state.permissions.filter((each) => each !== found)
      send(frame("permission.replied", { sessionID, requestID, reply: body.reply }))
      return new Response(null, { status: 204 })
    },
    form: async (sessionID, request) => {
      const formID = new URL(request.url).pathname.split("/")[5]
      if (!formID)
        return Response.json(
          Schema.encodeSync(Schema.Array(Form.Info))(state.forms.filter((each) => each.sessionID === sessionID)),
        )
      const found = state.forms.find((each) => each.id === formID && each.sessionID === sessionID)
      if (!found) return missing()
      state.forms = state.forms.filter((each) => each !== found)
      if (request.method === "DELETE") {
        record({ type: "cancel", formID })
        send(frame("form.cancelled", { id: formID, sessionID }))
        return new Response(null, { status: 204 })
      }
      const answer = Schema.decodeUnknownSync(Form.Reply)(await request.json()).answer
      record({ type: "form", formID, answer })
      send(frame("form.replied", { id: formID, sessionID, answer }))
      return new Response(null, { status: 204 })
    },
    model: async (sessionID, request) => {
      const model = Schema.decodeUnknownSync(Switched)(await request.json()).model
      const spaceId = state.created.find((each) => each.id === sessionID)?.spaceId ?? state.spaceId
      if (
        !(state.models.get(spaceId) ?? choices).models.some(
          (choice) => SessionModel.key(choice) === SessionModel.key(model),
        )
      )
        return Response.json(
          { _tag: "InvalidRequestError", message: `This space has no model ${SessionModel.key(model)}` },
          { status: 400 },
        )
      state.switches.push({ sessionID, model })
      state.remoteModels.set(sessionID, model)
      return new Response(null, { status: 204 })
    },
    agent: () => Promise.resolve(Response.json(state.agents)),
    skill: () => Promise.resolve(Response.json(state.skills)),
    file: (_sessionID, request) => Promise.resolve(files(new URL(request.url))),
    vcs: (_sessionID, request) => Promise.resolve(vcs(new URL(request.url))),
    shell: shells,
    background: (sessionID) => {
      Queue.offerUnsafe(backgrounded, sessionID)
      return Promise.resolve(new Response(null, { status: 204 }))
    },
    message: (sessionID, request) => {
      const id = new URL(request.url).pathname.split("/")[5]
      if (!id)
        return Promise.resolve(
          Response.json(
            Schema.encodeSync(SessionMessage.Page)({
              items: (state.saved.get(sessionID) ?? []).toReversed(),
              cursor: {},
            }),
          ),
        )
      const compaction = state.compactions.get(id)
      if (compaction)
        return Promise.resolve(Response.json(Schema.encodeSync(SessionMessage.CompactionCompleted)(compaction)))
      const stored = state.messages.get(id)
      if (stored) return Promise.resolve(Response.json(Schema.encodeSync(SessionMessage.User)(stored)))
      return Promise.resolve(
        state.delivered.has(id)
          ? Response.json(
              Schema.encodeSync(SessionMessage.User)({
                id: SessionMessage.ID.make(id),
                time: { created: DateTime.nowUnsafe() },
                text: "delivered",
                type: "user",
              }),
            )
          : Response.json({ _tag: "NotFoundError", message: "No such message" }, { status: 404 }),
      )
    },
    compact: async (sessionID, request) => {
      const id = Schema.decodeUnknownSync(Compacted)(await request.json()).id
      Queue.offerUnsafe(compacted, id)
      state.compact(sessionID, id)
      return Response.json(
        Schema.encodeSync(SessionInbox.Compaction)({
          id,
          sessionID: Session.ID.make(sessionID),
          time: { created: DateTime.nowUnsafe() },
          type: "compaction",
          payload: {},
          delivery: "steer",
        }),
      )
    },
  }
  const chat = async (path: string, request: Request) => {
    const parts = String(path.split("?")[0]).split("/")
    const sessionID = String(parts[3])
    if (path === "/chat/event") return subscribe(request)
    if (state.refusing) {
      Queue.offerUnsafe(refused, path)
      return new Response(null, { status: 502 })
    }
    if (path === "/chat/status") {
      Queue.offerUnsafe(checked, path)
      return Response.json(Object.fromEntries([...state.busy].map((id) => [id, { type: "busy" }])))
    }
    const route = routes[parts.length === 4 ? "session" : String(parts[4])]
    if (route) return route(sessionID, request)
    if (parts[4] === "prompt") {
      const raw = Schema.decodeUnknownSync(Schema.Record(Schema.String, Schema.Unknown))(await request.json())
      const body = Schema.decodeUnknownSync(Prompted)(
        Object.fromEntries(Object.entries(raw).filter((entry) => entry[1] !== null)),
      )
      const prompt = { sessionID, ...body }
      state.prompts.push(prompt)
      Queue.offerUnsafe(prompted, prompt)
      state.answer(prompt)
      return Response.json({ id: body.id })
    }
    if (parts[4] === "interrupt") {
      state.busy.delete(sessionID)
      Queue.offerUnsafe(interrupted, sessionID)
      return new Response(null, { status: 204 })
    }
    return new Response("not found", { status: 404 })
  }
  const people = (url: URL) => {
    if (url.pathname === "/me")
      return Response.json(
        Schema.encodeSync(Auth.Me)({
          user: { id: state.me.id, name: state.me.name, email: "ada@example.com", emailVerified: true },
          organization: null,
        }),
      )
    return Response.json(
      Schema.encodeSync(Pagination.Page(SpaceMember.Info))({
        items: state.members.map((person) => ({
          id: Space.MembershipID.create(),
          spaceId: Space.ID.make(url.searchParams.get("spaceId") ?? ""),
          status: "active",
          userId: person.id,
          name: person.name,
          email: `${person.name.toLowerCase()}@example.com`,
          image: null,
          createdAt: DateTime.nowUnsafe(),
          archivedAt: null,
        })),
        page: 1,
        pageSize: 100,
        total: state.members.length,
      }),
    )
  }
  const importing = async (id: Session.ID, request: Request) => {
    const refused = state.refuseImport()
    if (refused) return refused
    const input = Schema.decodeUnknownSync(Imported)(await request.json())
    state.imported.push({ id, ...input })
    const title = Schema.decodeUnknownOption(Exported)(input.transcript).pipe(
      Option.map((exported) => exported.info.title),
    )
    if (Option.isSome(title)) state.titles.set(id, title.value)
    await options.imported?.(id, input.transcript)
    return Response.json(info(id, input.spaceId, "opencode"))
  }
  const list = (url: URL) => {
    state.listed.push(url.searchParams)
    const query = url.searchParams
    const search = query.get("search")?.toLowerCase()
    const found = state.sessions.filter(
      (each) =>
        query.getAll("spaceId").includes(each.spaceId) &&
        (!query.has("createdBy") || query.getAll("createdBy").includes(each.createdBy)) &&
        (!query.has("status") || query.get("status") === each.status) &&
        (!query.has("origin") || query.getAll("origin").includes(each.origin)) &&
        (!search || Boolean(each.title?.toLowerCase().includes(search))),
    )
    return Response.json(
      Schema.encodeSync(Pagination.Page(Session.Info))({
        items: found,
        page: Number(query.get("page") ?? 1),
        pageSize: Number(query.get("pageSize") ?? 50),
        total: found.length,
      }),
    )
  }
  const saved = (sessionId: string, url: URL) => {
    state.reads.push(sessionId)
    const newest = (
      state.saved.get(sessionId) ??
      [...state.delivered].map((id): SessionMessage.Info => ({
        id: SessionMessage.ID.make(id),
        time: { created: DateTime.nowUnsafe() },
        text: "delivered",
        type: "user",
      }))
    ).toReversed()
    const from = Number(url.searchParams.get("cursor") ?? 0)
    const to = from + Number(url.searchParams.get("limit") ?? 50)
    return Response.json(
      Schema.encodeSync(SessionMessage.Page)({
        items: newest.slice(from, to),
        cursor: to < newest.length ? { next: String(to) } : {},
      }),
    )
  }
  const sessionOf = (url: URL) => String(url.pathname.split("/")[2])
  const reads: Record<string, ((url: URL) => Response | Promise<Response>) | undefined> = {
    "/sessions": list,
    messages: (url) => {
      const sessionId = sessionOf(url)
      return options.saved ? options.saved(sessionId, url) : saved(sessionId, url)
    },
    links: (url) =>
      Response.json(
        Schema.encodeSync(SessionLinks.Info)(
          state.links.get(sessionOf(url)) ?? { tasks: [], pullRequests: [], issues: [], threads: [] },
        ),
      ),
    "pull-requests": (url) =>
      Response.json(Schema.encodeSync(Schema.Array(PullRequest.Info))(state.pulls.get(sessionOf(url)) ?? [])),
    usage: (url) =>
      Response.json(
        Schema.encodeSync(SessionUsage.Info)(
          state.usage.get(sessionOf(url)) ?? { total: 0, models: 0, tools: 0, currency: "usd", source: "billed" },
        ),
      ),
  }
  const api = (url: URL, request: Request) => {
    const read = request.method === "GET" ? reads[url.pathname.split("/")[3] ?? url.pathname] : undefined
    return read ? read(url) : rest(url, request)
  }
  const sessionRoutes: Record<
    string,
    ((sessionID: string, url: URL, request: Request) => Promise<Response>) | undefined
  > = {
    chat: (sessionID, url) => {
      state.accessed.push(sessionID)
      Queue.offerUnsafe(accessed, sessionID)
      return Promise.resolve(
        Response.json(
          state.boot.get(sessionID) ?? {
            status: "ready",
            url: url.origin,
            token: `token-${sessionID}`,
            expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
          },
        ),
      )
    },
    models: (_sessionID, url) =>
      Promise.resolve(Response.json(state.models.get(url.searchParams.get("spaceId") ?? "") ?? choices)),
    "chat/retry": async (sessionID, _url, request) => {
      state.retries.push({ sessionID, body: await request.text() })
      state.boot.delete(sessionID)
      return new Response(null, { status: 204 })
    },
  }
  const spaceRoute = async (url: URL, request: Request): Promise<Response | undefined> => {
    if (url.pathname === `/spaces/${state.spaceId}/profiles`)
      return Response.json(Schema.encodeSync(AppProfile.Reach)({ profiles: state.profiles }))
    if (url.pathname === "/credentials/connect") {
      const input = Schema.decodeUnknownSync(SignIn)(await request.json())
      state.signIns.push({ profileId: input.profileId, mcp: input.item.mcp })
      return Response.json(
        Schema.encodeSync(WriteResult.Redirect)({
          redirectUrl: `https://sign-in.test/${input.item.mcp}`,
          expiresAt: DateTime.nowUnsafe(),
        }),
      )
    }
    if (url.pathname.startsWith("/space-settings/")) {
      if (request.method === "PATCH")
        state.settings = Schema.decodeUnknownSync(SpaceSettings.UpdateInput)(await request.json()).settings
      return Response.json(
        Schema.encodeSync(SpaceSettings.Info)({
          id: state.spaceId,
          settings: state.settings,
          canUpdate: state.canUpdate,
          updatedAt: null,
        }),
      )
    }
    if (url.pathname === "/repositories")
      return Response.json(
        Schema.encodeSync(Schema.Array(GitHost.Listing))([
          { kind: "github", installed: state.github.length > 0, repositories: state.github },
        ]),
      )
    return undefined
  }
  const rest = async (url: URL, request: Request) => {
    const parts = url.pathname.split("/")
    if (url.pathname === "/sessions") {
      const input = Schema.decodeUnknownSync(Created)(await request.json())
      state.created.push(input)
      await options.created?.(input.id)
      return Response.json(info(input.id, input.spaceId))
    }
    const settled = await spaceRoute(url, request)
    if (settled) return settled
    if (url.pathname === "/spaces")
      return Response.json({
        items: state.spaces.map(space),
        page: 1,
        pageSize: state.spaces.length,
        total: state.spaces.length,
      })
    if (parts[1] === "spaces" && parts[3] === "chat") {
      Queue.offerUnsafe(prepared, Space.ID.make(String(parts[2])))
      return new Response(null, { status: 204 })
    }
    if (parts[1] === "spaces") {
      const found = state.spaces.find((each) => each.id === parts[2] || each.slug === parts[2])
      return found
        ? Response.json(space(found))
        : Response.json({ _tag: "NotFoundError", message: "No such space" }, { status: 404 })
    }
    const route = parts[1] === "sessions" ? sessionRoutes[parts.slice(3).join("/")] : undefined
    if (route) return route(String(parts[2]), url, request)
    return Response.json(info(Session.ID.make(String(parts[2])), state.spaceId))
  }
  const drive = async (url: URL, request: Request) => {
    if (url.pathname === "/drive/uploads") {
      const input = Schema.decodeUnknownSync(Uploading)(await request.json())
      if (input.size > state.maxUploadBytes)
        return Response.json(
          { _tag: "InvalidRequestError", message: `A file in the drive is at most ${state.maxUploadBytes} bytes.` },
          { status: 400 },
        )
      return Response.json({
        uploadId: crypto.randomUUID(),
        uploadUrl: `${url.origin}/upload`,
        fields: { key: input.path, ...(input.spaceId && { spaceId: input.spaceId }) },
        expiresAt: new Date(Date.now() + 600_000).toISOString(),
      })
    }
    // oxlint-disable-next-line typescript/no-deprecated -- The fake Ren reads the upload its own test client sent.
    const form = await request.formData()
    const file = form.get("file")
    if (!(file instanceof Blob)) return new Response("no file", { status: 400 })
    const spaceId = form.get("spaceId")
    const key = form.get("key")
    const upload = {
      spaceId: typeof spaceId === "string" ? spaceId : undefined,
      path: typeof key === "string" ? key : "",
      bytes: new Uint8Array(await file.arrayBuffer()),
    }
    state.uploads.push(upload)
    Queue.offerUnsafe(uploaded, upload)
    return new Response(null, { status: 204 })
  }
  const oauth = async (url: URL, request: Request) => {
    if (url.pathname === "/.well-known/oauth-protected-resource")
      return Response.json({ resource: url.origin, authorization_servers: [`${url.origin}/auth`] })
    if (url.pathname === "/.well-known/oauth-authorization-server/auth")
      return Response.json({
        authorization_endpoint: `${url.origin}/auth/oauth2/authorize`,
        token_endpoint: `${url.origin}/auth/oauth2/token`,
        revocation_endpoint: `${url.origin}/auth/oauth2/revoke`,
      })
    if (url.pathname === "/auth/oauth2/authorize") {
      const redirect = new URL(url.searchParams.get("redirect_uri") ?? "")
      redirect.search = new URLSearchParams({
        ...(state.oauth.deny
          ? { error: "access_denied", error_description: "You denied access to Ren." }
          : { code: "the-code" }),
        state: url.searchParams.get("state") ?? "",
      }).toString()
      return Response.redirect(redirect.href, 302)
    }
    if (url.pathname === "/auth/oauth2/revoke") {
      state.oauth.revoked.push(new URLSearchParams(await request.text()).get("token") ?? "")
      return new Response(null, { status: 200 })
    }
    if (state.oauth.refuse) return Response.json({ error: "invalid_grant" }, { status: 400 })
    return Response.json({ access_token: "signed-in", refresh_token: "refresh-signed-in", expires_in: 3600 })
  }
  const paths: Record<string, ((url: URL, request: Request) => Response | Promise<Response>) | undefined> = {
    "/me": people,
    "/space-members": people,
    "/drive/uploads": drive,
    "/upload": drive,
  }
  const gate = { open: Promise.resolve() }
  const server = yield* Effect.acquireRelease(
    Effect.sync(() =>
      Bun.serve({
        hostname: "127.0.0.1",
        port: 0,
        idleTimeout: 0,
        fetch: async (request) => {
          await gate.open
          const url = new URL(request.url)
          if (url.pathname.startsWith("/local/")) {
            state.local.push(url.pathname)
            return Response.json({ error: { message: "The local model was called" } }, { status: 400 })
          }
          if (request.method === "DELETE" && url.pathname.startsWith("/sessions/")) {
            Queue.offerUnsafe(archived, String(url.pathname.split("/")[2]))
            return api(url, request)
          }
          if (url.pathname.startsWith("/chat/")) return (options.chat ?? chat)(`${url.pathname}${url.search}`, request)
          if (url.pathname.startsWith("/.well-known/") || url.pathname.startsWith("/auth/")) return oauth(url, request)
          const path = paths[url.pathname]
          if (path) return path(url, request)
          const imported = url.pathname.match(/^\/sessions\/([^/]+)\/import$/u)?.[1]
          return imported ? importing(Session.ID.make(imported), request) : api(url, request)
        },
      }),
    ),
    (served) => Effect.promise(() => served.stop(true)),
  )
  return {
    url: `http://127.0.0.1:${server.port}`,
    state,
    prompted,
    interrupted,
    opened,
    checked,
    prepared,
    closed,
    renamed,
    refused,
    archived,
    compacted,
    reverted,
    answered,
    uploaded,
    accessed,
    backgrounded,
    send,
    shell: {
      write: (id: string, text: string) => {
        const found = state.hand.shells.get(id)
        if (found) found.output += text
      },
      exit: (id: string, exit: number) => {
        const found = state.hand.shells.get(id)
        if (found)
          found.info = Struct.assign(found.info, {
            status: "exited" as const,
            exit,
            time: Struct.assign(found.info.time, { completed: Date.now() }),
          })
      },
    },
    drop: () => {
      for (const controller of streams) controller.close()
      streams.clear()
    },
    hold: () => {
      const held = Promise.withResolvers<void>()
      gate.open = held.promise
      return () => held.resolve()
    },
  }
})

export const models = (host: Effect.Success<ReturnType<typeof OpenCodeHost.make>>, providerID: string) =>
  host.client.event.subscribe({ types: ["model.updated"] }).pipe(
    Stream.mapEffect(() => host.client.model.list({ location: host.location }).pipe(Effect.orDie)),
    Stream.map((listed) => listed.data.filter((each) => each.providerID === providerID)),
    Stream.filter((found) => found.length > 0),
    Stream.runHead,
    Effect.map(Option.getOrElse(() => [])),
  )

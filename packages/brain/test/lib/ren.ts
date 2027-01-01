export * as FakeRen from "./ren.js"

import { BrainToken } from "@ren/brain-api/brain-token"
import {
  ArtifactConflictError,
  ArtifactInvalidError,
  ArtifactNotFoundError,
  HandNotFoundError,
  HandStartingError,
  HandFailedError,
  HandOfflineError,
  SessionMovingError,
  legacyHandError,
  ForbiddenError,
  GenerationRetiredError,
  LinkRefusedError,
  MoveRefusedError,
  ModelsUnavailableError,
  StaleUploadError,
  UnauthorizedError,
} from "@ren/brain-api/errors"
import { FilesApi } from "@ren/brain-api/files-api"
import {
  type AgentMove,
  CallingBrain,
  BrainAuthentication,
  type EgressLogin,
  Feature,
  type PullChat,
  type PullRequest,
  RenApi,
} from "@ren/brain-api/ren-api"
import { Artifact } from "@ren/schema/artifact"
import { Auth } from "@ren/schema/auth"
import type { Brain } from "@ren/schema/brain"
import type { Hand } from "@ren/schema/hand"
import type { AppCatalog } from "@ren/schema/app-catalog"
import { Models } from "@ren/schema/models"
import type { Session } from "@ren/schema/session"
import type { SessionHand } from "@ren/schema/session-hand"
import type { SessionSettings } from "@ren/schema/session/settings"
import type { Signature } from "@ren/schema/signature"
import { Space } from "@ren/schema/space"
import type { Sync } from "@ren/schema/sync"
import { SyncApi } from "@ren/brain-api/sync-api"
import { DateTime, Effect, Layer, Option, Redacted, Schema, Struct } from "effect"
import { HttpRouter, HttpServer } from "effect/http"
import { HttpApiBuilder } from "effect/http-api"
import { TestSettings } from "./settings.js"
import { TestToken } from "./token.js"

export type Refresh = { readonly type: "grant"; readonly access: Models.Access } | { readonly type: "unavailable" }

export type Answer =
  | { readonly type: "access"; readonly access: Hand.Access }
  | { readonly type: "not_found"; readonly reason?: HandNotFoundError["reason"]; readonly name?: string }
  | {
      readonly type: "unavailable"
      readonly message: string
      readonly reason?: HandFailedError["reason"]
      readonly retryAt?: DateTime.Utc
    }
  | { readonly type: "offline"; readonly name: string; readonly since: DateTime.Utc }
  | { readonly type: "moving" }
  | { readonly type: "starting" }
  | { readonly type: "hold" }

export interface Call {
  readonly endpoint: "hands.access" | "hands.renew" | "token.refresh" | "models.refresh" | "pull"
  readonly sessionId: Session.ID | undefined
  readonly brainId: Brain.ID
  readonly brainToken: string
  readonly status: number
}

const organizationId = Auth.OrganizationID.create()

export const brainToken = (
  brainId: Brain.ID = TestToken.brain,
  lifetimeSeconds = 7200,
  options: { readonly key?: Signature.PrivateKey; readonly generation?: number } = {},
) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const now = Math.floor(Date.now() / 1000)
      return yield* BrainToken.sign(options.key ?? TestToken.keys[0], {
        scope: "host",
        brain: brainId,
        gen: options.generation ?? 1,
        org: organizationId,
        iat: now,
        exp: now + lifetimeSeconds,
      })
    }),
  )

export const chatsOf = (
  request: PullRequest,
  ren: { readonly chats: ReadonlyArray<PullChat>; readonly deleted: ReadonlyArray<Session.ID> },
) => {
  const known = new Map(ren.chats.map((chat) => [chat.id, chat]))
  const deleted = new Set(ren.deleted)
  return (request.chatsNeeded ?? [])
    .filter((id) => !deleted.has(id))
    .map((id): PullChat => known.get(id) ?? { id, agent: null, archived: false })
}

const Manifest = Schema.fromJsonString(Schema.Struct({ durableObjects: Artifact.DurableObjects }))

const unpacked = async (archive: Uint8Array): Promise<Record<string, Uint8Array>> =>
  Object.fromEntries(
    await Promise.all(
      [...(await new Bun.Archive(archive).files()).values()].map(
        async (file) => [file.name.slice(file.name.indexOf("/") + 1), await file.bytes()] as const,
      ),
    ),
  )

const configOf = (files: Readonly<Record<string, Uint8Array>>, entry = "index.html"): Artifact.Config => {
  const manifest = files[Artifact.manifestPath]
  return { entry, ...(manifest && Schema.decodeUnknownSync(Manifest)(new TextDecoder().decode(manifest))) }
}

export interface Published {
  readonly info: Artifact.Info
  readonly config: Artifact.Config
  readonly files: Artifact.Files
  readonly archive: Uint8Array
  readonly deployments: ReadonlyMap<Artifact.DeploymentID, Artifact.Deployment>
  readonly deployed: boolean
  readonly sessionId: Session.ID | undefined
  readonly baseDeploymentId: Artifact.DeploymentID | undefined
}

// oxlint-disable-next-line ren/no-comments -- Ren's rule for a deploy: once a deployment is published, the deploy must start from it.
const checkBase = (found: Published | undefined, base: Artifact.DeploymentID | undefined) => {
  const published = found?.info.publishedDeploymentId
  return published && base !== published
    ? Effect.fail(
        new ArtifactConflictError({
          message: `Artifact ${found.info.id} changed: deployment ${published} is published now. Read the artifact and apply your change to it again.`,
        }),
      )
    : Effect.void
}

export const start = (
  options: { readonly hostname?: string; readonly port?: number; readonly legacyHands?: boolean } = {},
) => {
  const handRequests: Array<string> = []
  const artifacts = new Map<Artifact.ID, Published>()
  const uploads = new Map<string, Uint8Array>()
  const answers = new Map<Session.ID, () => Answer | Promise<Answer>>()
  const calls: Array<Call> = []
  const pulls: Array<PullRequest> = []
  const held: Array<() => void> = []
  const moves: Array<AgentMove> = []
  const state = {
    origin: "",
    loseDeployAnswer: false,
    refuseHosts: false,
    refuseRenewals: false,
    refuseUploads: false,
    isStopping: undefined as boolean | undefined,
    generation: 1,
    refreshGate: undefined as (() => Promise<void>) | undefined,
    settings: TestSettings.layers(),
    chats: [] as ReadonlyArray<PullChat>,
    models: new Map<Brain.ID | "all", Models.Access>(),
    refresh: undefined as (() => Refresh) | undefined,
    env: {} as Readonly<Record<string, string>>,
    apps: undefined as AppCatalog.Info | undefined,
    egress: undefined as ((request: PullRequest) => EgressLogin) | undefined,
    rotate: false,
    revoked: new Set<string>(),
    deleted: new Set<Session.ID>(),
    issued: 0,
    offers: [] as SessionHand.Offers,
  }
  const modelsOf = (brainId: Brain.ID) => state.models.get(brainId) ?? state.models.get("all")
  const renewed = Effect.fnUntraced(function* (brainId: Brain.ID) {
    if (state.rotate) state.revoked.add(presented.token)
    state.issued += 1
    return Redacted.make(
      yield* Effect.promise(() => brainToken(brainId, 7200 + state.issued, { generation: state.generation })),
    )
  })
  const presented = { token: "" }
  const listeners = new Set<() => void>()
  const record = (endpoint: Call["endpoint"], brainId: Brain.ID, sessionId: Session.ID | undefined, status: number) => {
    calls.push({ endpoint, brainId, sessionId, brainToken: presented.token, status })
    for (const listener of listeners) listener()
  }
  const access = Effect.fnUntraced(function* (sessionId: Session.ID) {
    const caller = yield* CallingBrain
    const answer = yield* Effect.promise(async (): Promise<Answer> =>
      (answers.get(sessionId) ?? (() => ({ type: "not_found" }) as const))(),
    )
    switch (answer.type) {
      case "hold":
        record("hands.access", caller.brainId, sessionId, 0)
        return yield* Effect.callback<never>((resume) => {
          held.push(() => resume(Effect.never))
        })
      case "not_found":
        record("hands.access", caller.brainId, sessionId, 404)
        return yield* new HandNotFoundError({
          message: "No device.",
          reason: answer.reason ?? "noHand",
          name: answer.name ?? null,
        })
      case "unavailable":
        record("hands.access", caller.brainId, sessionId, 503)
        return yield* new HandFailedError({
          message: answer.message,
          reason: answer.reason ?? "failed",
          retryAt: answer.retryAt ?? null,
        })
      case "starting":
        record("hands.access", caller.brainId, sessionId, 503)
        return yield* new HandStartingError({ message: "Starting.", since: yield* DateTime.now })
      case "offline":
        record("hands.access", caller.brainId, sessionId, 503)
        return yield* new HandOfflineError({ message: "Offline.", name: answer.name, since: answer.since })
      case "moving":
        record("hands.access", caller.brainId, sessionId, 409)
        return yield* new SessionMovingError({ message: "Moving." })
      case "access":
        record("hands.access", caller.brainId, sessionId, 200)
        return answer.access
    }
  })
  const renew = (id: Session.ID) => Effect.map(CallingBrain, (caller) => record("hands.renew", caller.brainId, id, 204))
  const noDevice = new FilesApi.LinkRefusedError({
    reason: "notAllowed",
    message: "This chat has no device that this space can use.",
  })
  const handlers = Layer.mergeAll(
    HttpApiBuilder.group(RenApi, "artifacts", (group) =>
      Effect.succeed(
        group
          .handle("artifacts.upload", () =>
            Effect.gen(function* () {
              const uploadId = Artifact.UploadID.make(crypto.randomUUID())
              const expiresAt = DateTime.add(yield* DateTime.now, { minutes: 15 })
              return { uploadId, url: `${state.origin}/fake-uploads/${uploadId}`, expiresAt }
            }),
          )
          .handle("artifacts.deploy", (request) =>
            Effect.gen(function* () {
              const found = artifacts.get(request.params.id)
              const payload = request.payload
              const previous = found?.deployments.get(payload.deploymentId)
              if (previous) return previous
              yield* checkBase(found, payload.baseDeploymentId)
              const archive = uploads.get(payload.uploadId)
              if (!archive) return yield* new ArtifactInvalidError({ message: "The upload has no archive" })
              const files = yield* Effect.promise(() => unpacked(archive))
              const now = yield* DateTime.now
              const config = configOf(files, payload.entry ?? found?.config.entry)
              const info = {
                id: request.params.id,
                spaceId: Space.ID.create(),
                title: payload.title ?? "",
                name: null,
                entry: config.entry,
                pendingDeploymentId: null,
                publishedDeploymentId: payload.deploymentId,
                url: `https://${request.params.id}.fake.ren/`,
                createdAt: now,
                updatedAt: now,
                archivedAt: null,
                ...(found && Struct.pick(found.info, ["spaceId", "title", "createdAt"])),
                ...(payload.title && { title: payload.title }),
              }
              const deployment = {
                artifactId: request.params.id,
                deploymentId: payload.deploymentId,
                status: "ready" as const,
                url: info.url,
                error: null,
              }
              artifacts.set(request.params.id, {
                info,
                files,
                archive,
                config,
                deployments: new Map([...(found?.deployments ?? []), [payload.deploymentId, deployment]]),
                deployed: true,
                sessionId: payload.sessionId,
                baseDeploymentId: payload.baseDeploymentId,
              })
              return { ...deployment, status: "deploying" as const, url: null }
            }),
          )
          .handle("artifacts.status", (request) => {
            const found = artifacts.get(request.params.id)?.deployments.get(request.params.deploymentId)
            return found
              ? Effect.succeed(found)
              : Effect.fail(new ArtifactNotFoundError({ message: `Artifact ${request.params.id} does not exist` }))
          })
          .handle("artifacts.read", (request) => {
            const found = artifacts.get(request.params.id)
            return found
              ? Effect.succeed(found.info)
              : Effect.fail(new ArtifactNotFoundError({ message: `Artifact ${request.params.id} does not exist` }))
          })
          .handle("artifacts.download", (request) =>
            Effect.gen(function* () {
              if (!artifacts.has(request.params.id))
                return yield* new ArtifactNotFoundError({ message: `Artifact ${request.params.id} does not exist` })
              const expiresAt = DateTime.add(yield* DateTime.now, { minutes: 15 })
              return { url: `${state.origin}/fake-archives/${request.params.id}`, expiresAt }
            }),
          )
          .handle("artifacts.stop", (request) =>
            Effect.sync(() => {
              const found = artifacts.get(request.params.id)
              if (found) artifacts.set(request.params.id, { ...found, deployed: false })
              return {
                artifactId: request.params.id,
                deploymentId: Artifact.DeploymentID.make(crypto.randomUUID()),
                status: "stopping" as const,
                url: null,
                error: null,
              }
            }),
          ),
      ),
    ),
    HttpApiBuilder.group(RenApi, "hands", (group) =>
      Effect.succeed(
        group
          .handle("hands.access", (request) => access(request.params.id))
          .handle("hands.renew", (request) => renew(request.params.id))
          .handle("environments.access", (request) => access(request.params.id).pipe(Effect.mapError(legacyHandError)))
          .handle("environments.release", (request) => renew(request.params.id))
          .handle("hands.offers", () => Effect.succeed(state.offers))
          .handle("hands.move", (request) =>
            Effect.suspend(() => {
              moves.push(request.payload)
              return Effect.fail(
                new MoveRefusedError({ message: "Moves by agents are off for Mac mini.", reason: "agentMovesOff" }),
              )
            }),
          ),
      ),
    ),
    HttpApiBuilder.group(RenApi, "checkpoints", (group) =>
      Effect.succeed(
        group
          .handle("checkpoints.start", () =>
            Effect.fail(new LinkRefusedError({ message: "This Ren keeps no copies", reason: "notAllowed" })),
          )
          .handle("checkpoints.finish", () => Effect.void),
      ),
    ),
    HttpApiBuilder.group(RenApi, "files", (group) =>
      Effect.succeed(
        group
          .handle("files.list", () => Effect.fail(noDevice))
          .handle("files.link", () => Effect.fail(noDevice))
          .handle("files.remove", () => Effect.fail(noDevice)),
      ),
    ),
    HttpApiBuilder.group(RenApi, "token", (group) =>
      Effect.succeed(
        group.handle("token.refresh", () =>
          Effect.gen(function* () {
            const caller = yield* CallingBrain
            record("token.refresh", caller.brainId, undefined, 200)
            yield* Effect.promise(() => state.refreshGate?.() ?? Promise.resolve())
            return { brainToken: yield* renewed(caller.brainId) }
          }),
        ),
      ),
    ),
    HttpApiBuilder.group(RenApi, "pull", (group) =>
      Effect.succeed(
        group.handle("pull", (request) =>
          Effect.gen(function* () {
            const caller = yield* CallingBrain
            pulls.push(request.payload)
            record("pull", caller.brainId, undefined, 200)
            const access = modelsOf(caller.brainId)
            return {
              publicKeys: [...TestToken.publicKeys],
              ...(access && { providers: Models.registrations(Models.catalog(access)) }),
              ...(state.apps && { apps: state.apps }),
              ...(state.egress &&
                request.payload.features?.includes(Feature.egress) && { egress: state.egress(request.payload) }),
              env: { variables: {}, placeholders: state.env },
              layers: state.settings,
              chats: chatsOf(request.payload, { chats: state.chats, deleted: [...state.deleted] }),
              deleted: (request.payload.roots ?? []).filter((id) => state.deleted.has(id)),
              ...(state.isStopping !== undefined && { isStopping: state.isStopping }),
            }
          }),
        ),
      ),
    ),
    HttpApiBuilder.group(RenApi, "models", (group) =>
      Effect.succeed(
        group.handle("models.refresh", () =>
          Effect.gen(function* () {
            const caller = yield* CallingBrain
            const granted = modelsOf(caller.brainId)
            const fallback: Refresh =
              granted && granted.endpoints.length > 0 ? { type: "grant", access: granted } : { type: "unavailable" }
            const reply = state.refresh ? state.refresh() : fallback
            if (reply.type === "unavailable") {
              record("models.refresh", caller.brainId, undefined, 503)
              return yield* new ModelsUnavailableError({ message: "The fake Ren grants no models" })
            }
            record("models.refresh", caller.brainId, undefined, 200)
            return { access: reply.access, brainToken: yield* renewed(caller.brainId) }
          }),
        ),
      ),
    ),
  )
  const synced = {
    sessions: new Map<Session.ID, { readonly row: Sync.OpenCodeSessionRow; readonly seq: number | null }>(),
    messages: new Map<Session.ID, ReadonlyArray<Sync.OpenCodeMessageRow>>(),
    uploads: new Map<Session.ID, { readonly upload: number; readonly messages: Array<Sync.OpenCodeMessageRow> }>(),
    count: 0,
  }
  const sync = HttpApiBuilder.group(SyncApi, "sync", (group) =>
    Effect.succeed(
      group
        .handle("sync.checkpoints", () =>
          Effect.succeed({
            sessions: [...synced.sessions.values()].map((entry) => ({
              id: entry.row.id,
              syncSeq: entry.seq,
              timeSuspended: null,
            })),
          }),
        )
        .handle("sync.startUpload", (request) =>
          Effect.sync(() => {
            if (state.refuseUploads) throw new Error("The fake Ren takes no upload")
            synced.count += 1
            synced.uploads.set(request.params.id, { upload: synced.count, messages: [] })
            return { upload: synced.count }
          }),
        )
        .handle("sync.uploadMessages", (request) =>
          Effect.gen(function* () {
            const upload = synced.uploads.get(request.params.id)
            if (upload?.upload !== request.params.upload)
              return yield* new StaleUploadError({ message: "The upload is stale" })
            upload.messages.push(...request.payload.messages)
          }),
        )
        .handle("sync.commit", (request) =>
          Effect.gen(function* () {
            const upload = synced.uploads.get(request.params.id)
            if (upload?.upload !== request.params.upload)
              return yield* new StaleUploadError({ message: "The upload is stale" })
            synced.uploads.delete(request.params.id)
            synced.sessions.set(request.params.id, { row: request.payload.session, seq: request.payload.seq })
            synced.messages.set(request.params.id, upload.messages)
          }),
        )
        .handle("sync.restore", (request) =>
          Effect.sync(() => {
            const rows = [...synced.sessions.values()]
              .map((entry) => entry.row)
              .filter((row) => row.id === request.payload.sessionId || row.parent_id === request.payload.sessionId)
            // oxlint-disable-next-line ren/no-comments -- As Ren does: the restored copy counts its events anew, so the old number would make it look like an older copy.
            for (const row of rows) synced.sessions.set(row.id, { row, seq: null })
            return {
              chats: rows.map((row) => ({
                id: row.id,
                harness: "opencode" as const,
                harnessVersion: null,
                parentId: row.parent_id,
                revertMessageId: null,
                session: row,
                inbox: [],
              })),
            }
          }),
        )
        .handle("sync.messages", (request) =>
          Effect.sync(() => {
            const all = synced.messages.get(request.params.id) ?? []
            const after = request.query.afterSeq
            const page = all
              .filter(
                (row) =>
                  after === undefined ||
                  row.seq > after ||
                  (row.seq === after && row.id > (request.query.afterId ?? "")),
              )
              .slice(0, request.query.limit)
            const last = page.at(-1)
            return {
              messages: page,
              next: last && page.length === request.query.limit ? { seq: last.seq, id: last.id } : null,
            }
          }),
        ),
    ),
  )
  const authentication = Layer.succeed(
    BrainAuthentication,
    BrainAuthentication.of({
      bearer: (httpEffect, options) =>
        Effect.gen(function* () {
          presented.token = Redacted.value(options.credential)
          const claims = yield* BrainToken.verify(TestToken.publicKeys, Redacted.value(options.credential))
          const caller = Option.flatMap(claims, (found) =>
            found.scope === "host" ? Option.some(found) : Option.none(),
          )
          if (Option.isNone(caller)) return yield* new UnauthorizedError({ message: "The brain token is not valid" })
          if (state.refuseHosts || state.revoked.has(presented.token))
            return yield* new ForbiddenError({ message: "The brain is gone" })
          if (caller.value.gen !== state.generation)
            return yield* new GenerationRetiredError({ message: `Generation ${caller.value.gen} is retired` })
          return yield* httpEffect.pipe(
            Effect.provideService(CallingBrain, {
              brainId: caller.value.brain,
              organizationId: caller.value.org,
              spaceId: Space.ID.create(),
              generation: caller.value.gen,
            }),
          )
        }),
    }),
  )
  const api = HttpRouter.toWebHandler(
    Layer.mergeAll(
      HttpApiBuilder.layer(RenApi).pipe(Layer.provide(handlers)),
      HttpApiBuilder.layer(SyncApi).pipe(Layer.provide(sync)),
    ).pipe(Layer.provide(authentication), Layer.provide(HttpServer.layerServices)),
    { disableLogger: true },
  )
  const refusedHand = (url: URL) => {
    handRequests.push(url.pathname + url.search)
    if (options.legacyHands && url.pathname.includes("/hand/")) return new Response(null, { status: 404 })
    return state.refuseRenewals && /\/(renew|release)$/u.test(url.pathname)
      ? new Response(null, { status: 503 })
      : undefined
  }
  const server = Bun.serve({
    hostname: options.hostname ?? "127.0.0.1",
    port: options.port ?? 0,
    idleTimeout: 0,
    fetch: async (request) => {
      const url = new URL(request.url)
      state.origin = url.origin
      const name = url.pathname.split("/").at(-1) ?? ""
      if (url.pathname.startsWith("/host/sessions/")) {
        const refused = refusedHand(url)
        if (refused) return refused
      }
      if (url.pathname.startsWith("/fake-uploads/") && request.method === "PUT") {
        uploads.set(name, new Uint8Array(await request.arrayBuffer()))
        return new Response(null)
      }
      if (state.loseDeployAnswer && request.method === "PUT" && /^\/host\/artifacts\/[^/]+$/u.test(url.pathname)) {
        state.loseDeployAnswer = false
        await api.handler(request)
        return new Response(null, { status: 503 })
      }
      if (url.pathname.startsWith("/fake-archives/")) {
        const found = artifacts.get(Artifact.ID.make(name))
        return found ? new Response(new Uint8Array(found.archive)) : new Response("missing", { status: 404 })
      }
      return api.handler(request)
    },
  })
  return {
    url: `http://127.0.0.1:${server.port ?? 0}`,
    artifacts,
    loseDeployAnswer: () => {
      state.loseDeployAnswer = true
    },
    calls,
    handRequests,
    pulls,
    moves,
    offers: (offers: SessionHand.Offers) => {
      state.offers = offers
    },
    synced: (sessionId: Session.ID) => synced.sessions.get(sessionId),
    answer: (sessionId: Session.ID, answer: () => Answer | Promise<Answer>) => {
      answers.set(sessionId, answer)
    },
    settings: (layers: SessionSettings.Layers) => {
      state.settings = layers
    },
    chats: (chats: ReadonlyArray<PullChat>) => {
      state.chats = chats
    },
    models: (access: Models.Access, brainId?: Brain.ID) => {
      state.models.set(brainId ?? "all", access)
    },
    env: (variables: Readonly<Record<string, string>>) => {
      state.env = variables
    },
    apps: (apps: AppCatalog.Info | undefined) => {
      state.apps = apps
    },
    egress: (login: (request: PullRequest) => EgressLogin) => {
      state.egress = login
    },
    refresh: (reply: () => Refresh) => {
      state.refresh = reply
    },
    rotate: (on: boolean) => {
      state.rotate = on
    },
    retire: (generation: number) => {
      state.generation = generation
    },
    refuseHosts: (refusing: boolean) => {
      state.refuseHosts = refusing
    },
    refuseRenewals: (refusing: boolean) => {
      state.refuseRenewals = refusing
    },
    refuseUploads: (refusing: boolean) => {
      state.refuseUploads = refusing
    },
    stopping: (isStopping: boolean | undefined) => {
      state.isStopping = isStopping
    },
    holdRefresh: (gate: (() => Promise<void>) | undefined) => {
      state.refreshGate = gate
    },
    remove: (sessionId: Session.ID) => {
      state.deleted.add(sessionId)
    },
    accessCalls: (sessionId: Session.ID) =>
      calls.filter((call) => call.endpoint === "hands.access" && call.sessionId === sessionId).length,
    reached: (id: Session.ID | Brain.ID, count = 1) =>
      new Promise<void>((resolve) => {
        const check = () => {
          if (calls.filter((call) => call.sessionId === id || call.brainId === id).length < count) return
          listeners.delete(check)
          resolve()
        }
        listeners.add(check)
        check()
      }),
    stop: async () => {
      for (const release of held) release()
      await server.stop(true)
      await api.dispose()
    },
  }
}

export type Instance = ReturnType<typeof start>

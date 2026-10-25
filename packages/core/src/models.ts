export * as Models from "./models.js"

import { Database } from "@ren/db/database"
import type { Auth } from "@ren/schema/auth"
import type { Brain } from "@ren/schema/brain"
import { Models } from "@ren/schema/models"
import { and, eq } from "drizzle-orm"
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http"
import {
  Config,
  Context,
  DateTime,
  Duration,
  Effect,
  Layer,
  Option,
  Schedule,
  Redacted,
  Ref,
  Schema,
  Struct,
} from "effect"
import { RenInference } from "./ren-inference.js"

export { Access, Catalog, Endpoint, LiteLLMModelInfo, catalog, fromLiteLLM, placeholderKey } from "@ren/schema/models"

export class Unavailable extends Schema.TaggedError<Unavailable>()("Models.Unavailable", {
  cause: Schema.Defect(),
}) {}

export interface Interface {
  readonly catalog: (organizationId: Auth.OrganizationID) => Effect.Effect<Models.Catalog, Unavailable>
  // oxlint-disable-next-line ren/no-comments -- Changes when the model list or a key in it changes, so a cache of grants knows to ask again (H4).
  readonly revision: Effect.Effect<string>
  readonly grant: (brainId: Brain.ID, organizationId: Auth.OrganizationID) => Effect.Effect<Models.Access, Unavailable>
  // oxlint-disable-next-line ren/no-comments -- HR16: the root URL where a brain reads the model list (the model gateway's /model/info). None: brains get no models.
  readonly inference: Effect.Effect<Option.Option<{ readonly baseUrl: string }>>
}

export class Service extends Context.Service<Service, Interface>()("@ren/core/Models") {}

export const keyLifetime = Duration.hours(6)

export const layerNone = Layer.succeed(
  Service,
  Service.of({
    catalog: Effect.fn("Models.catalog")(function* () {
      return { endpoints: [] }
    }),
    revision: Effect.succeed("none"),
    grant: Effect.fn("Models.grant")(function* () {
      return Models.Access.make({ endpoints: [] })
    }),
    inference: Effect.succeedNone,
  }),
)

const refreshEvery = Duration.seconds(30)

// oxlint-disable-next-line ren/no-comments -- OpenCode and the model gateway's OpenAI and Anthropic routes add their API path to a base URL that ends in /v1.
const apiUrl = (root: string) => `${root}/v1`

// oxlint-disable-next-line ren/no-comments -- HR28: the picker, the model checks and every brain read the same /model/info, through Models.fromLiteLLM. Ren reads it every 30 s and keeps its last list when the model gateway fails. Until Ren mints a key per brain, each grant is REN_LITELLM_KEY with a 6 h expiry, so all spend goes to that key.
export const layerLiteLLM = Layer.effect(
  Service,
  Effect.gen(function* () {
    const root = (yield* Config.String("REN_LITELLM_URL")).replace(/\/+$/u, "")
    const brainRoot = (yield* Config.String("REN_LITELLM_BRAIN_URL").pipe(Config.withDefault(root))).replace(
      /\/+$/u,
      "",
    )
    const key = yield* Config.Redacted("REN_LITELLM_KEY")
    const http = HttpClient.filterStatusOk(yield* HttpClient.HttpClient)
    const read = http
      .execute(HttpClientRequest.get(`${root}/model/info`).pipe(HttpClientRequest.bearerToken(Redacted.value(key))))
      .pipe(
        Effect.flatMap(HttpClientResponse.schemaBodyJson(Models.LiteLLMModelInfo)),
        Effect.timeout(Duration.seconds(10)),
        Effect.map(Models.fromLiteLLM),
      )
    const current = yield* Ref.make(Option.none<Models.Catalog>())
    const load = read.pipe(
      Effect.tap((catalog) => Ref.set(current, Option.some(catalog))),
      Effect.tapError((error) =>
        Effect.logWarning("LiteLLM's model list could not be read; Ren keeps its last list", error),
      ),
    )
    yield* load.pipe(Effect.ignore, Effect.repeat(Schedule.spaced(refreshEvery)), Effect.forkScoped)
    const catalog = Effect.gen(function* () {
      const found = yield* Ref.get(current)
      if (Option.isSome(found)) return found.value
      return yield* load.pipe(Effect.mapError((cause) => new Unavailable({ cause })))
    })
    return Service.of({
      catalog: Effect.fn("Models.catalog")(function* () {
        return yield* catalog
      }),
      revision: Effect.map(Ref.get(current), (found) => Bun.hash(JSON.stringify(Option.getOrNull(found))).toString(16)),
      grant: Effect.fn("Models.grant")(function* () {
        const found = yield* catalog
        const expiresAt = DateTime.addDuration(yield* DateTime.now, keyLifetime)
        return Models.Access.make({
          endpoints: found.endpoints.map((endpoint) =>
            Struct.assign(endpoint, { baseUrl: apiUrl(brainRoot), apiKey: { key, expiresAt } }),
          ),
        })
      }),
      inference: Effect.succeed(Option.some({ baseUrl: brainRoot })),
    })
  }),
)

const encodeCatalog = Schema.encodeSync(Models.Catalog)

// oxlint-disable-next-line ren/no-comments -- The Ren Inference Service holds the keys and serves the model gateway's /model/info, so the picker and every brain read the model list as with layerLiteLLM. A session brain's key is attributed to the member who started the session; a space brain's key to the organization only.
export const layerRenInference = Layer.effect(
  Service,
  Effect.gen(function* () {
    const inference = yield* RenInference.Service
    const database = yield* Database.Service
    const brainRoot = (yield* Config.String("REN_INFERENCE_BRAIN_URL").pipe(
      Config.orElse(() => Config.String("REN_INFERENCE_URL")),
    )).replace(/\/+$/u, "")
    const revision = yield* Ref.make("ren-inference")
    const remember = (catalog: Models.Catalog) =>
      Ref.set(revision, Bun.hash(JSON.stringify(encodeCatalog(catalog))).toString(16))
    const memberOf = Effect.fn("Models.memberOf")(function* (brainId: Brain.ID, organizationId: Auth.OrganizationID) {
      const found = (yield* database.db
        .select({ userId: Database.Schema.member.userId, memberId: Database.Schema.member.id })
        .from(Database.Schema.brain)
        .innerJoin(Database.Schema.agent_session, eq(Database.Schema.agent_session.brain_id, Database.Schema.brain.id))
        .innerJoin(
          Database.Schema.member,
          and(
            eq(Database.Schema.member.organizationId, Database.Schema.brain.organization_id),
            eq(Database.Schema.member.userId, Database.Schema.agent_session.created_by),
          ),
        )
        .where(
          and(
            eq(Database.Schema.brain.id, brainId),
            eq(Database.Schema.brain.organization_id, organizationId),
            eq(Database.Schema.brain.scope, "session"),
          ),
        )
        .limit(1)
        .pipe(Effect.orDie)).at(0)
      return found
    })
    const catalog = Effect.fn("Models.catalog")(function* (organizationId: Auth.OrganizationID) {
      const found = yield* inference
        .catalog(organizationId)
        .pipe(Effect.mapError((cause) => new Unavailable({ cause })))
      yield* remember(found)
      return found
    })
    return Service.of({
      catalog,
      revision: Ref.get(revision),
      grant: Effect.fn("Models.grant")(function* (brainId, organizationId) {
        const found = yield* catalog(organizationId)
        const apiKey = yield* inference
          .grant(brainId, organizationId, yield* memberOf(brainId, organizationId))
          .pipe(Effect.mapError((cause) => new Unavailable({ cause })))
        return Models.Access.make({
          endpoints: found.endpoints.map((endpoint) => Struct.assign(endpoint, { baseUrl: apiUrl(brainRoot), apiKey })),
        })
      }),
      inference: Effect.succeed(Option.some({ baseUrl: brainRoot })),
    })
  }),
)

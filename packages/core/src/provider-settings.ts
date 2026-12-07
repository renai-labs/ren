export * as ProviderSettings from "./provider-settings.js"

import { Database } from "@ren/db/database"
import type { Auth } from "@ren/schema/auth"
import type { Models } from "@ren/schema/models"
import type { Provider } from "@ren/schema/provider"
import { SessionModel } from "@ren/schema/session/model"
import { Settings } from "@ren/schema/settings"
import { eq, inArray } from "drizzle-orm"
import { Config, Context, Effect, Layer, Option, Schema } from "effect"
import { Access } from "./access.js"
import { Actor } from "./actor.js"
import { ModelLists } from "./model-lists.js"
import { InferenceBackend } from "./inference-backend.js"
import { Primitive } from "./primitive.js"
import { ProviderPolicy } from "./provider-settings/policy.js"

export type Failure = InferenceBackend.Failure

type Fields = Provider.KeyInput["fields"]

export interface Interface {
  readonly page: (actor: Actor.Info) => Effect.Effect<Provider.Page, Failure>
  readonly update: (actor: Actor.Info, providerId: string, input: Provider.UpdateInput) => Effect.Effect<void, Failure>
  readonly saveKey: (actor: Actor.Info, providerId: string, fields: Fields) => Effect.Effect<void, Failure>
  readonly removeKey: (actor: Actor.Info, providerId: string) => Effect.Effect<void, Failure>
  readonly models: (actor: Actor.Info, providerId: string) => Effect.Effect<Provider.ModelList, Failure>
  readonly choices: (actor: Actor.Info, type: Models.Type) => Effect.Effect<SessionModel.Choices, Failure>
  readonly updateModels: (
    actor: Actor.Info,
    providerId: string,
    input: Provider.ModelListInput,
  ) => Effect.Effect<void, Failure>
  readonly applyDefaultModel: (organizationId: Auth.OrganizationID) => Effect.Effect<void>
}

export class Service extends Context.Service<Service, Interface>()("@ren/core/ProviderSettings") {}

const notFound = new Primitive.NotFound({ message: "Provider not found." })
const forbidden = new Primitive.Forbidden({ message: "Only organization admins and owners change providers." })

const keyFields = (provider: InferenceBackend.Provider) =>
  provider.auth.flatMap((auth) => (auth._tag === "key" ? auth.fields : []))

const countTypes = (models: ReadonlyArray<Models.Info>) =>
  Object.fromEntries(
    Object.entries(Object.groupBy(models, (model) => model.type)).map(([type, found]) => [type, found.length]),
  )

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const database = yield* Database.Service
    const access = yield* Access.Service
    const lists = yield* ModelLists.Service
    const defaultModel = yield* Config.option(
      Config.schema(
        Schema.String.check(Schema.isPattern(/^[^/]+\/.+$/u, { message: "REN_DEFAULT_MODEL is <provider>/<model>" })),
        "REN_DEFAULT_MODEL",
      ),
    ).pipe(
      Effect.map(
        Option.map((value) => ({
          endpointId: value.slice(0, value.indexOf("/")),
          modelId: value.slice(value.indexOf("/") + 1),
        })),
      ),
    )

    const canManage = (actor: Actor.Info) =>
      access.isAllowed({ actor, action: ProviderPolicy.actions.manage, resource: Access.organization })

    const requireView = (actor: Actor.Info) =>
      access.isAllowed({ actor, action: ProviderPolicy.actions.view, resource: Access.organization })
        ? Effect.void
        : Effect.fail(notFound)

    const requireManage = (actor: Actor.Info) => (canManage(actor) ? Effect.void : Effect.fail(forbidden))

    const ownedOf = Effect.fnUntraced(function* (providerId: string) {
      const found = (yield* lists.providers).find((each) => each.provider.id === providerId)
      if (!found) return yield* notFound
      return found
    })

    const settingsOf = Effect.fnUntraced(function* (organizationId: Auth.OrganizationID) {
      const all = yield* lists.settings(organizationId)
      return { all, stateOf: (provider: InferenceBackend.Provider) => ModelLists.stateOf(provider, all[provider.id]) }
    })

    const checkKeyFields = Effect.fnUntraced(function* (provider: InferenceBackend.Provider, fields: Fields) {
      const wanted = keyFields(provider)
      if (wanted.length === 0) return yield* new Primitive.Invalid({ message: `${provider.name} takes no key.` })
      const missing = wanted.filter((field) => !(field.name in fields))
      if (missing.length > 0)
        return yield* new Primitive.Invalid({ message: `Enter ${missing.map((field) => field.label).join(", ")}.` })
    })

    const page = Effect.fn("ProviderSettings.page")(function* (actor: Actor.Info) {
      yield* requireView(actor)
      const owned = yield* lists.providers
      const settings = yield* settingsOf(actor.organizationId)
      const subscriptions = yield* Effect.forEach(
        new Set(owned.map((each) => each.backend)),
        (backend) => backend.subscriptions(actor),
        { concurrency: "unbounded" },
      ).pipe(
        Effect.map((all) => all.flat()),
        Effect.tapError((error) =>
          Effect.logWarning("The subscriptions are unavailable for the Providers page", error),
        ),
        Effect.orElseSucceed(() => []),
      )
      const listed = (provider: InferenceBackend.Provider) =>
        ModelLists.builtIn(provider) || provider.id in settings.all
      const keySavers = Object.values(settings.all).flatMap((each) => (each.key?.savedBy ? [each.key.savedBy] : []))
      const saverNames = new Map(
        keySavers.length === 0
          ? []
          : (yield* database.db
              .select({ id: Database.Schema.member.id, name: Database.Schema.user.name })
              .from(Database.Schema.member)
              .innerJoin(Database.Schema.user, eq(Database.Schema.user.id, Database.Schema.member.userId))
              .where(inArray(Database.Schema.member.id, keySavers))
              .pipe(Effect.orDie)).map((row) => [row.id, row.name] as const),
      )
      const manages = canManage(actor)
      const order = (each: InferenceBackend.Owned) => {
        if (ModelLists.builtIn(each.provider)) return 0
        return listed(each.provider) ? 1 : 2
      }
      const providers = yield* Effect.forEach(
        owned.toSorted((left, right) => order(left) - order(right)),
        (each) =>
          Effect.gen(function* () {
            const state = settings.stateOf(each.provider)
            const key = settings.all[each.provider.id]?.key
            const modelTypes = listed(each.provider)
              ? countTypes(
                  (yield* lists.models(actor.organizationId, each)).filter(
                    (model) => !state.off.includes(ModelLists.inferenceId(model)),
                  ),
                )
              : (each.provider.modelTypes ?? {})
            const subscriptionAuth = each.provider.auth
              .flatMap((auth) => (auth._tag === "subscription" ? [auth] : []))
              .at(0)
            return {
              id: each.provider.id,
              name: each.provider.name,
              ...(each.provider.logo && { logo: each.provider.logo }),
              payer: each.provider.payer,
              builtIn: ModelLists.builtIn(each.provider),
              added: listed(each.provider),
              enabled: state.enabled,
              ...(state.method && { method: state.method }),
              methods: ModelLists.methodsOf(each.provider),
              ...(subscriptionAuth && { signIn: subscriptionAuth.signIn, paste: subscriptionAuth.paste }),
              fields: keyFields(each.provider),
              subscriptions: subscriptions.filter((subscription) => subscription.providerId === each.provider.id),
              key: key
                ? {
                    last4: key.last4,
                    savedBy: key.savedBy ? { memberId: key.savedBy, name: saverNames.get(key.savedBy) ?? null } : null,
                  }
                : null,
              modelTypes,
              canManage: manages,
            } satisfies Provider.Info
          }),
        { concurrency: 8 },
      )
      return { providers } satisfies Provider.Page
    })

    const models = Effect.fn("ProviderSettings.models")(function* (actor: Actor.Info, providerId: string) {
      yield* requireView(actor)
      const owned = yield* ownedOf(providerId)
      const state = (yield* settingsOf(actor.organizationId)).stateOf(owned.provider)
      return {
        canManage: canManage(actor),
        models: (yield* lists.models(actor.organizationId, owned))
          .toSorted(
            (left, right) =>
              (left.rank ?? Number.MAX_SAFE_INTEGER) - (right.rank ?? Number.MAX_SAFE_INTEGER) ||
              (right.released ?? "").localeCompare(left.released ?? ""),
          )
          .map((model) => ({
            id: ModelLists.inferenceId(model),
            name: model.name ?? model.id,
            type: model.type,
            input: model.input ?? ["text"],
            reasoning: (model.efforts?.length ?? 0) > 0,
            context: model.limit?.context,
            released: model.released,
            price: model.price,
            free: model.free === true,
            plans: model.plans,
            description: model.description,
            enabled: !state.off.includes(ModelLists.inferenceId(model)),
          })),
      } satisfies Provider.ModelList
    })

    return Service.of({
      page,
      update: Effect.fn("ProviderSettings.update")(function* (actor, providerId, input) {
        yield* requireManage(actor)
        const owned = yield* ownedOf(providerId)
        if (input.method && !ModelLists.methodsOf(owned.provider).includes(input.method))
          return yield* new Primitive.Invalid({ message: `${owned.provider.name} has no ${input.method} method.` })
        yield* owned.backend.update(actor.organizationId, providerId, input)
        yield* lists.notifyBrains(actor.organizationId)
      }),
      saveKey: Effect.fn("ProviderSettings.saveKey")(function* (actor, providerId, fields) {
        yield* requireManage(actor)
        const owned = yield* ownedOf(providerId)
        yield* checkKeyFields(owned.provider, fields)
        yield* owned.backend.saveKey(
          actor.organizationId,
          providerId,
          fields,
          yield* Actor.memberOf(database.db, actor),
        )
        yield* lists.notifyBrains(actor.organizationId)
      }),
      removeKey: Effect.fn("ProviderSettings.removeKey")(function* (actor, providerId) {
        yield* requireManage(actor)
        const owned = yield* ownedOf(providerId)
        yield* owned.backend.removeKey(actor.organizationId, providerId)
        yield* lists.notifyBrains(actor.organizationId)
      }),
      models,
      choices: Effect.fn("ProviderSettings.choices")(function* (actor, type) {
        yield* requireView(actor)
        return { models: SessionModel.choices(yield* lists.list(actor.organizationId), type) }
      }),
      updateModels: Effect.fn("ProviderSettings.updateModels")(function* (actor, providerId, input) {
        yield* requireManage(actor)
        const owned = yield* ownedOf(providerId)
        const known = new Set((yield* lists.models(actor.organizationId, owned)).map(ModelLists.inferenceId))
        const unknown = input.models.filter((model) => !known.has(model.id))
        if (unknown.length > 0)
          return yield* new Primitive.Invalid({
            message: `Unknown models: ${unknown.map((model) => model.id).join(", ")}.`,
          })
        yield* owned.backend.switchModels(actor.organizationId, providerId, input.models)
        yield* lists.notifyBrains(actor.organizationId)
      }),
      applyDefaultModel: Effect.fn("ProviderSettings.applyDefaultModel")(function* (organizationId) {
        if (Option.isNone(defaultModel)) return
        const encoded = yield* Schema.encodeEffect(Settings.Info)({
          model: defaultModel.value,
          permissions: [],
          references: [],
        }).pipe(Effect.orDie)
        yield* database.db
          .insert(Database.Schema.settings)
          .values({ organization_id: organizationId, settings: encoded })
          .onConflictDoNothing()
          .pipe(Effect.orDie)
      }),
    })
  }),
)

export * as ProviderSettings from "./provider-settings.js"

import { Database } from "@ren/db/database"
import type { Auth } from "@ren/schema/auth"
import { ModelTypes } from "@ren/schema/model-types"
import type { Models } from "@ren/schema/models"
import type { Provider } from "@ren/schema/provider"
import type { RenInference } from "@ren/schema/ren-inference"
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
import { SettingsRows } from "./settings/rows.js"

export type Failure = InferenceBackend.Failure

type Fields = Provider.KeyInput["fields"]

export interface Interface {
  readonly page: (actor: Actor.Info) => Effect.Effect<Provider.Page, Failure>
  readonly update: (actor: Actor.Info, providerId: string, input: Provider.UpdateInput) => Effect.Effect<void, Failure>
  readonly saveKey: (actor: Actor.Info, providerId: string, fields: Fields) => Effect.Effect<void, Failure>
  readonly removeKey: (actor: Actor.Info, providerId: string) => Effect.Effect<void, Failure>
  readonly models: (
    actor: Actor.Info,
    providerId: string,
    method?: Models.Method,
  ) => Effect.Effect<Provider.ModelList, Failure>
  readonly choices: (actor: Actor.Info, operation: ModelTypes.Type) => Effect.Effect<Provider.Choices, Failure>
  readonly defaults: (actor: Actor.Info) => Effect.Effect<Provider.Defaults, Failure>
  readonly setDefault: (
    actor: Actor.Info,
    operation: ModelTypes.Type,
    chosen: ModelTypes.ModelRef | null,
  ) => Effect.Effect<void, Failure>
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

const nouns: Readonly<Record<Models.Type, string>> = {
  chat: "chat",
  image: "images",
  video: "videos",
  speech: "speech",
  transcription: "transcripts",
  decision: "decisions",
  realtime: "realtime audio",
}

const connectionNames: Readonly<Record<Models.Method, (name: string) => string>> = {
  key: (name) => `the ${name} key`,
  subscription: (name) => `the ${name} subscriptions`,
}

const connectionName = (entry: Pick<ModelLists.Entry, "name" | "method">) =>
  entry.method ? connectionNames[entry.method](entry.name) : entry.name

const until = (at: string | null) => (at ? ` until ${new Date(at).toUTCString()}` : "")

const healthOf = (entry: ModelLists.Entry, subscriptions: ReadonlyArray<RenInference.Connection>) => {
  if (entry.method !== "subscription") return
  const seats = subscriptions.filter((subscription) => subscription.providerId === entry.providerId)
  if (seats.length === 0 || seats.some((seat) => seat.availability === "ready")) return
  const limited = seats.filter((seat) => seat.availability === "limited")
  if (limited.length > 0)
    return {
      status: "limited",
      reason: `${entry.name} subscriptions are at their limit${until(
        limited.reduce<string | null>(
          (soonest, seat) =>
            seat.availableAt && (!soonest || seat.availableAt < soonest) ? seat.availableAt : soonest,
          null,
        ),
      )}.`,
    } satisfies Provider.Problem
  return { status: "revoked", reason: `${entry.name} subscriptions need a new sign-in.` } satisfies Provider.Problem
}

const problemOf = (
  entry: ModelLists.Entry,
  model: Models.Info,
  operation: ModelTypes.Type,
  health: Provider.Problem | undefined,
): Provider.Problem | undefined => {
  const name = model.name ?? model.id
  if (!ModelTypes.serves(model, operation))
    return { status: "unsupported", reason: `${name} makes ${nouns[model.type]}; it can’t edit them.` }
  if (model.unconfirmed)
    return {
      status: "unconfirmed",
      reason: `Ren can’t confirm yet that ${name} runs on ${connectionName(entry)}.`,
    }
  return health
}

const missingProblem = (
  ref: ModelTypes.ModelRef,
  owned: ReadonlyArray<InferenceBackend.Owned>,
  stateOf: (provider: InferenceBackend.Provider) => ModelLists.State,
): Provider.Problem => {
  const connection = ModelTypes.connectionOf(ref.providerId)
  const found = owned.find((each) => each.provider.id === connection.providerId)
  if (!found) return { status: "gone", reason: `Ren no longer offers ${connection.providerId}.` }
  if (!connection.method && !ModelLists.builtIn(found.provider))
    return { status: "gone", reason: `Ren can’t tell which ${found.provider.name} connection paid for this model.` }
  const reason = ModelLists.closedReason(found.provider, stateOf(found.provider), connection.method)
  if (reason) return { status: "off", reason }
  return { status: "gone", reason: `${found.provider.name} doesn’t list ${ref.modelId} now, or it is off.` }
}

const blocking: ReadonlySet<Provider.Status> = new Set(["unsupported", "unconfirmed"])

const isEligible = (choice: Provider.Choice) =>
  choice.payer !== "ren" && !(choice.problem && blocking.has(choice.problem.status))

const matches = (ref: ModelTypes.ModelRef) => (choice: Provider.Choice) =>
  choice.providerID === ref.providerId && choice.id === ref.modelId

const defaultOf = (
  operation: ModelTypes.Type,
  listed: ReadonlyArray<Provider.Choice>,
  chosen: ModelTypes.ModelRef | undefined,
  missing: (ref: ModelTypes.ModelRef) => Provider.Problem,
): Provider.Default => {
  const offered = listed.filter((choice) => isEligible(choice) && !choice.problem).length
  if (!chosen || ModelTypes.isNone(chosen)) return { operation, off: Boolean(chosen), offered }
  const choice = listed.find(matches(chosen))
  const problem = choice ? choice.problem : missing(chosen)
  return { operation, chosen, off: false, offered, ...(choice && { choice }), ...(problem && { problem }) }
}

const switchable = (provider: InferenceBackend.Provider) =>
  ModelLists.methodsOf(provider).includes("key") ? ("key" as const) : undefined

const countTypes = (models: ReadonlyArray<Models.Info>) =>
  Object.fromEntries(
    Object.entries(Object.groupBy(models, (model) => model.type)).map(([type, found]) => [
      type,
      new Set(found.map((model) => model.id)).size,
    ]),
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

    const subscriptionsOf = (actor: Actor.Info, owned: ReadonlyArray<InferenceBackend.Owned>) =>
      Effect.forEach(new Set(owned.map((each) => each.backend)), (backend) => backend.subscriptions(actor), {
        concurrency: "unbounded",
      }).pipe(
        Effect.map((all) => all.flat()),
        Effect.tapError((error) =>
          Effect.logWarning("The subscriptions are unavailable for the Providers page", error),
        ),
        Effect.orElseSucceed((): ReadonlyArray<RenInference.Connection> => []),
      )

    const connectionsOf = Effect.fnUntraced(function* (actor: Actor.Info) {
      const entries = yield* lists.list(actor.organizationId)
      const subscriptions = entries.some((entry) => entry.method === "subscription")
        ? yield* subscriptionsOf(actor, yield* lists.providers)
        : []
      return entries.map((entry) => ({ entry, health: healthOf(entry, subscriptions) }))
    })

    const choicesFor = (connections: Effect.Success<ReturnType<typeof connectionsOf>>, operation: ModelTypes.Type) =>
      connections.flatMap((connection) =>
        connection.entry.models
          .filter((model) => model.type === ModelTypes.modelType[operation])
          .map((model): Provider.Choice => {
            const problem = problemOf(connection.entry, model, operation, connection.health)
            return Object.assign(
              SessionModel.choice(connection.entry, model),
              { payer: connection.entry.payer },
              problem && { problem },
            )
          }),
      )

    const page = Effect.fn("ProviderSettings.page")(function* (actor: Actor.Info) {
      yield* requireView(actor)
      const owned = yield* lists.providers
      const settings = yield* settingsOf(actor.organizationId)
      const subscriptions = yield* subscriptionsOf(actor, owned)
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
            const modelTypes =
              ModelLists.builtIn(each.provider) || state.connected.length > 0
                ? countTypes(
                    (yield* Effect.forEach(
                      ModelLists.builtIn(each.provider) ? [undefined] : state.connected,
                      (method) =>
                        Effect.map(lists.models(actor.organizationId, each, method), (models) =>
                          ModelLists.enabledOf(state, method, models).filter(
                            (model) => model.type !== "chat" || method === state.method,
                          ),
                        ),
                      { concurrency: "unbounded" },
                    )).flat(),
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
              offers: ModelTypes.released.filter((operation) => each.provider.operations?.includes(operation)),
              canManage: manages,
            } satisfies Provider.Info
          }),
        { concurrency: 8 },
      )
      return { providers } satisfies Provider.Page
    })

    const models = Effect.fn("ProviderSettings.models")(function* (
      actor: Actor.Info,
      providerId: string,
      asked?: Models.Method,
    ) {
      yield* requireView(actor)
      const owned = yield* ownedOf(providerId)
      const settings = yield* settingsOf(actor.organizationId)
      const state = settings.stateOf(owned.provider)
      const method = asked ?? state.method
      return {
        canManage: canManage(actor),
        models: (yield* lists.models(actor.organizationId, owned, method))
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
            rate: model.rate,
            unconfirmed: model.unconfirmed,
            free: model.free === true,
            plans: model.plans,
            description: model.description,
            enabled: method === "subscription" || !state.off.includes(ModelLists.inferenceId(model)),
          })),
      } satisfies Provider.ModelList
    })

    return Service.of({
      page,
      update: Effect.fn("ProviderSettings.update")(function* (actor, providerId, input) {
        yield* requireManage(actor)
        const owned = yield* ownedOf(providerId)
        if (input.method && !ModelLists.methodsOf(owned.provider).includes(input.method))
          return yield* new Primitive.Invalid({ message: `${owned.provider.name} has no ${input.method}.` })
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
      choices: Effect.fn("ProviderSettings.choices")(function* (actor, operation) {
        yield* requireView(actor)
        return { models: choicesFor(yield* connectionsOf(actor), operation).filter(isEligible) }
      }),
      defaults: Effect.fn("ProviderSettings.defaults")(function* (actor) {
        yield* requireView(actor)
        const chosen = yield* SettingsRows.defaultModels(database.db, actor.organizationId)
        const connections = yield* connectionsOf(actor)
        const owned = yield* lists.providers
        const settings = yield* settingsOf(actor.organizationId)
        return {
          canManage: canManage(actor),
          defaults: ModelTypes.released.map((operation) =>
            defaultOf(operation, choicesFor(connections, operation), chosen[operation], (ref) =>
              missingProblem(ref, owned, settings.stateOf),
            ),
          ),
        } satisfies Provider.Defaults
      }),
      setDefault: Effect.fn("ProviderSettings.setDefault")(function* (actor, operation, chosen) {
        yield* requireManage(actor)
        if (!ModelTypes.released.includes(operation))
          return yield* new Primitive.Invalid({ message: `Agents have no tool for ${operation} yet.` })
        if (chosen) {
          const choice = choicesFor(yield* connectionsOf(actor), operation).find(matches(chosen))
          if (!choice)
            return yield* new Primitive.Invalid({ message: `${chosen.providerId}/${chosen.modelId} is not offered.` })
          if (choice.payer === "ren")
            return yield* new Primitive.Invalid({
              message: "Ren credits don’t pay for this work. Choose a model on a provider your organization connected.",
            })
          if (choice.problem && !isEligible(choice))
            return yield* new Primitive.Invalid({ message: choice.problem.reason })
        }
        yield* SettingsRows.updateDefaultModels(database, actor.organizationId, (defaults) => ({
          ...defaults,
          [operation]: chosen ?? ModelTypes.none,
        }))
        yield* lists.notifyBrains(actor.organizationId)
      }),
      updateModels: Effect.fn("ProviderSettings.updateModels")(function* (actor, providerId, input) {
        yield* requireManage(actor)
        const owned = yield* ownedOf(providerId)
        const known = new Set(
          (yield* lists.models(actor.organizationId, owned, switchable(owned.provider))).map(ModelLists.inferenceId),
        )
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

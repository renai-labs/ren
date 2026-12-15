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
import { Config, Context, Effect, Layer, Option, Schema, Struct } from "effect"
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
  readonly models: (actor: Actor.Info, providerId: string) => Effect.Effect<Provider.ModelList, Failure>
  readonly choices: (actor: Actor.Info, operation: ModelTypes.Type) => Effect.Effect<Provider.Choices, Failure>
  readonly defaults: (actor: Actor.Info) => Effect.Effect<Provider.Defaults, Failure>
  readonly setDefault: (
    actor: Actor.Info,
    operation: ModelTypes.Type,
    chosen: ModelTypes.ModelRef | undefined,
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

const operations = ModelTypes.Type.literals.filter((operation) => operation !== "realtime")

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
      reason: `Ren can’t confirm yet that ${name} is paid for by ${connectionName(entry)}.`,
    }
  return health
}

const connectionWord: Readonly<Record<Models.Method, string>> = { key: "key", subscription: "subscriptions" }

const missingProblem = (
  ref: ModelTypes.ModelRef,
  owned: ReadonlyArray<InferenceBackend.Owned>,
  stateOf: (provider: InferenceBackend.Provider) => ModelLists.State,
): Provider.Problem => {
  const connection = ModelLists.connectionOf(ref.providerId)
  const found = owned.find((each) => each.provider.id === connection.providerId)
  if (!found) return { status: "gone", reason: `Ren no longer offers ${connection.providerId}.` }
  const state = stateOf(found.provider)
  const name = found.provider.name
  if (!state.enabled) return { status: "off", reason: `${name} is off.` }
  const method = connection.method ?? state.method
  if (method && !state.allowed.includes(method))
    return { status: "off", reason: `${name} doesn’t allow its ${connectionWord[method]}.` }
  if (method && !state.usable.includes(method))
    return { status: "off", reason: `${name} has no ${method === "key" ? "key" : "subscription"}.` }
  return { status: "gone", reason: `${name} doesn’t list ${ref.modelId} now, or it is off.` }
}

const defaultOf = (
  operation: ModelTypes.Type,
  listed: ReadonlyArray<Provider.Choice>,
  input: {
    readonly own: ModelTypes.ModelRef | undefined
    readonly ren: ModelTypes.ModelRef | undefined
    readonly missing: (ref: ModelTypes.ModelRef) => Provider.Problem
  },
): Provider.Default => {
  const offered = listed.filter((each) => !each.problem).length
  const find = (ref: ModelTypes.ModelRef) =>
    listed.find((each) => each.providerID === ref.providerId && each.id === ref.modelId)
  if (input.own) {
    const choice = find(input.own)
    const problem = choice ? choice.problem : input.missing(input.own)
    return {
      operation,
      chosen: input.own,
      byRen: false,
      offered,
      ...(choice && { choice }),
      ...(problem && { problem }),
    }
  }
  const choice = input.ren && find(input.ren)
  if (!input.ren || !choice || choice.problem?.status === "unsupported") return { operation, byRen: false, offered }
  return {
    operation,
    chosen: input.ren,
    byRen: true,
    offered,
    choice,
    ...(choice.problem && { problem: choice.problem }),
  }
}

const switchable = (provider: InferenceBackend.Provider) =>
  ModelLists.methodsOf(provider).includes("key") ? ("key" as const) : undefined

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

    const choicesOf = Effect.fnUntraced(function* (actor: Actor.Info, operation: ModelTypes.Type) {
      const entries = yield* lists.list(actor.organizationId)
      const subscriptions = entries.some((entry) => entry.method === "subscription")
        ? yield* subscriptionsOf(actor, yield* lists.providers)
        : []
      return entries.flatMap((entry) => {
        const health = healthOf(entry, subscriptions)
        return entry.models
          .filter((model) => model.type === ModelTypes.modelType[operation])
          .map((model): Provider.Choice => {
            const problem = problemOf(entry, model, operation, health)
            return Object.assign(SessionModel.choice(entry, model), { payer: entry.payer }, problem && { problem })
          })
      })
    })

    const defaultsOf = Effect.fnUntraced(function* (organizationId: Auth.OrganizationID) {
      const rows = yield* database.db
        .select()
        .from(Database.Schema.settings)
        .where(inArray(Database.Schema.settings.owner_id, [organizationId, Database.Schema.renOwner]))
        .pipe(Effect.orDie)
      const of = (ownerId: string) =>
        Effect.map(
          SettingsRows.decode(rows.find((row) => row.owner_id === ownerId)),
          (decoded) => decoded.settings.defaultModels,
        )
      return { organization: yield* of(organizationId), ren: yield* of(Database.Schema.renOwner) }
    })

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
              allowed: state.allowed,
              upgraded: state.upgraded,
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
      const settings = yield* settingsOf(actor.organizationId)
      const state = settings.stateOf(owned.provider)
      const method = state.allowed.includes("key") ? "key" : state.method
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
        const offered = ModelLists.methodsOf(owned.provider)
        const unknown = input.allowed?.filter((method) => !offered.includes(method)) ?? []
        if (unknown.length > 0)
          return yield* new Primitive.Invalid({ message: `${owned.provider.name} has no ${unknown.join(" or ")}.` })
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
        return { models: yield* choicesOf(actor, operation) }
      }),
      defaults: Effect.fn("ProviderSettings.defaults")(function* (actor) {
        yield* requireView(actor)
        const chosen = yield* defaultsOf(actor.organizationId)
        const owned = yield* lists.providers
        const settings = yield* settingsOf(actor.organizationId)
        return {
          canManage: canManage(actor),
          defaults: yield* Effect.forEach(
            operations,
            (operation) =>
              Effect.map(choicesOf(actor, operation), (listed) =>
                defaultOf(operation, listed, {
                  own: chosen.organization?.[operation],
                  ren: chosen.ren?.[operation],
                  missing: (ref) => missingProblem(ref, owned, settings.stateOf),
                }),
              ),
            { concurrency: "unbounded" },
          ),
        } satisfies Provider.Defaults
      }),
      setDefault: Effect.fn("ProviderSettings.setDefault")(function* (actor, operation, chosen) {
        yield* requireManage(actor)
        if (chosen) {
          const choice = (yield* choicesOf(actor, operation)).find(
            (each) => each.providerID === chosen.providerId && each.id === chosen.modelId,
          )
          if (!choice)
            return yield* new Primitive.Invalid({ message: `${chosen.providerId}/${chosen.modelId} is not offered.` })
          if (choice.problem?.status === "unsupported")
            return yield* new Primitive.Invalid({ message: choice.problem.reason })
        }
        yield* database.transaction((transaction) =>
          Effect.gen(function* () {
            yield* transaction
              .insert(Database.Schema.settings)
              .values({ organization_id: actor.organizationId, settings: {} })
              .onConflictDoNothing()
            const row = (yield* transaction
              .select()
              .from(Database.Schema.settings)
              .where(eq(Database.Schema.settings.owner_id, actor.organizationId))
              .for("update")).at(0)
            const settings = (yield* SettingsRows.decode(row)).settings
            const defaultModels = Struct.omit(settings.defaultModels ?? {}, [operation])
            yield* SettingsRows.write(
              transaction,
              { organization_id: actor.organizationId },
              {
                ...Struct.omit(settings, ["defaultModels"]),
                defaultModels: chosen ? { ...defaultModels, [operation]: chosen } : defaultModels,
              },
            )
          }),
        )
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

export * as MachineTemplates from "./machine-templates.js"

import { Machines } from "./machines.js"
import { Database } from "@ren/db/database"
import type { Auth } from "@ren/schema/auth"
import type { Machine } from "@ren/schema/machine"
import { MachineTemplate } from "@ren/schema/machine-template"
import { and, asc, count, eq, inArray, isNotNull, isNull, ne, or, sql } from "drizzle-orm"
import {
  Cause,
  Config,
  Context,
  DateTime,
  Duration,
  Effect,
  ErrorReporter,
  Layer,
  Option,
  Predicate,
  Schedule,
  Schema,
} from "effect"
import { WorkflowEngine } from "effect/workflow"
import { Access } from "./access.js"
import { Actor } from "./actor.js"
import { HandChoices } from "./hand-choices.js"
import { MachineProvider } from "./machine-provider.js"
import { MachineRows } from "./machine-rows.js"
import { Setting } from "./setting.js"
import { Primitive } from "./primitive.js"
import { DurableRunner } from "./durable-runner.js"

export interface Interface extends Primitive.Interface<typeof MachineTemplate.definition> {
  // oxlint-disable-next-line ren/no-comments -- What the update would do to the machines that run the template now. It takes the input of `update` and changes nothing.
  readonly previewUpdate: (
    actor: Actor.Info,
    id: MachineTemplate.ID,
    input: MachineTemplate.UpdateInput,
  ) => Effect.Effect<MachineTemplate.UpdatePreview, Primitive.NotFound | Primitive.Forbidden | Primitive.Invalid>
}

export class Service extends Context.Service<Service, Interface>()("@ren/core/MachineTemplates") {}

const notFound = new Primitive.NotFound({ message: "Machine template not found." })

const table = Database.Schema.machine_template
const machines = Database.Schema.machine
const hands = Database.Schema.session_hand
const chats = Database.Schema.agent_session

const BuildRun = DurableRunner.make("MachineTemplateBuild", {
  payload: { id: MachineTemplate.ID, epoch: Schema.Int },
  idempotencyKey: (payload) => `machine-template-build:${payload.id}:${payload.epoch}`,
})

const sameConfig = Schema.toEquivalence(Schema.Json)

type Running = Pick<Machine.Version, "config" | "system">

// oxlint-disable-next-line ren/no-comments -- What a new config of the template does to each machine at its next wake: the same choice as the lifecycle makes there.
export const previewOf = (
  provider: MachineProvider.Provider,
  running: ReadonlyArray<Running>,
  config: Schema.Json,
): MachineTemplate.UpdatePreview => {
  const steps = running
    .filter((machine) => !sameConfig(machine.config, config))
    .map((machine) =>
      provider.images && machine.system === provider.systemImage
        ? provider.images.stepsBetween(machine.config, config)
        : Option.none(),
    )
  return {
    updated: steps.filter((found) => Option.exists(found, (added) => added.length > 0)).length,
    replaced: steps.filter(Option.isNone).length,
    files: "deleted",
  }
}

// oxlint-disable-next-line ren/no-comments -- Each machine that has files, with the template that it was made from. A machine without a binding has none.
export const running = (transaction: Pick<Database.Transaction, "select">, organizationId: Auth.OrganizationID) =>
  transaction
    .select({
      kind: machines.kind,
      image: machines.image,
      image_template: machines.image_template,
      target: machines.target,
    })
    .from(machines)
    .where(and(eq(machines.organization_id, organizationId), isNotNull(machines.binding)))
    .pipe(Effect.map((rows) => rows.flatMap((row) => MachineRows.madeFrom(row) ?? [])))

const actions = {
  list: Primitive.action(MachineTemplate.definition, "list"),
  get: Primitive.action(MachineTemplate.definition, "get"),
  create: Primitive.action(MachineTemplate.definition, "create"),
  update: Primitive.action(MachineTemplate.definition, "update"),
  archive: Primitive.action(MachineTemplate.definition, "archive"),
  retryBuild: Primitive.action(MachineTemplate.definition, "retryBuild"),
  affectedSpaces: Primitive.action(MachineTemplate.definition, "affectedSpaces"),
}

const toInfo = (row: typeof table.$inferSelect): MachineTemplate.Info => ({
  id: row.id,
  organizationId: row.organization_id,
  name: row.name,
  description: row.description,
  provider: row.provider,
  config: row.config,
  sessionsPerMachine: row.sessions_per_machine,
  sessionsPerEnvironment: row.sessions_per_machine,
  networking: row.networking,
  buildStatus: row.build_status,
  image: row.image,
  buildError: row.build_error,
  createdAt: DateTime.fromDateUnsafe(row.created_at),
  updatedAt: DateTime.fromDateUnsafe(row.updated_at),
  archivedAt: row.archived_at && DateTime.fromDateUnsafe(row.archived_at),
})

// oxlint-disable-next-line ren/no-comments -- The live spaces whose settings name the template, or whose brains or chats still run on it.
const spacesOf = (transaction: Database.Transaction, id: MachineTemplate.ID) =>
  transaction
    .select({ id: Database.Schema.space.id, name: Database.Schema.space.name })
    .from(Database.Schema.space)
    .where(
      and(
        or(
          eq(Database.Schema.space.brain_template_id, id),
          eq(Database.Schema.space.hand_template_id, id),
          sql`exists (select 1 from ${machines} where ${machines.kind} = 'brain' and ${machines.space_id} = ${Database.Schema.space.id} and ${machines.image_template}->>'machineTemplateId' = ${id})`,
          sql`exists (select 1 from ${hands} join ${chats} on ${chats.id} = ${hands.session_id} where ${chats.space_id} = ${Database.Schema.space.id} and ${hands.template_id} = ${id} and ${HandChoices.needsTemplate})`,
        ),
        isNull(Database.Schema.space.archived_at),
      ),
    )
    .orderBy(asc(Database.Schema.space.name))

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const database = yield* Database.Service
    const access = yield* Access.Service
    const registry = yield* Machines.Registry
    const engine = yield* WorkflowEngine.WorkflowEngine

    const isAllowed = (actor: Actor.Info, action: string) =>
      access.isAllowed({ actor, action, resource: Access.organization })

    const inOrganization = (actor: Actor.Info) =>
      and(eq(table.organization_id, actor.organizationId), isNull(table.archived_at))

    const checkConfig = Effect.fnUntraced(function* (provider: MachineProvider.ID, config: unknown) {
      const found = Machines.hand(registry, provider)
      if (Option.isNone(found))
        return yield* new Primitive.Invalid({
          message: `Ren has no machine provider ${provider}.`,
          field: "provider",
        })
      return yield* found.value
        .check(config)
        .pipe(Effect.mapError((error) => new Primitive.Invalid({ message: error.message, field: "config" })))
    })

    const checkNetworking = Effect.fnUntraced(function* (
      provider: MachineProvider.ID,
      networking: MachineTemplate.Networking | undefined,
    ) {
      if (
        networking?.type !== "limited" ||
        Option.exists(Machines.hand(registry, provider), (found) => found.info.canLimitHosts)
      )
        return
      return yield* new Primitive.Invalid({
        message: `${provider} machines cannot keep to a list of hosts; use unrestricted networking.`,
        field: "networking",
      })
    })

    const buildOf = (provider: MachineProvider.ID) =>
      Option.flatMap(Machines.hand(registry, provider), (found) => Option.fromUndefinedOr(found.images))

    // oxlint-disable-next-line ren/no-comments -- A build's end counts only while the template still has the config it built; otherwise Ren forgets the build, and the newest config builds next.
    const finish = Effect.fnUntraced(function* (
      row: typeof table.$inferSelect,
      version: number,
      values: Partial<typeof table.$inferInsert>,
    ) {
      const sameBuild = and(
        eq(table.id, row.id),
        eq(table.build_epoch, row.build_epoch),
        row.build_id ? eq(table.build_id, row.build_id) : isNull(table.build_id),
      )
      const counted = yield* database.db
        .update(table)
        .set({ ...values, build_id: null, build_version: null })
        .where(and(sameBuild, eq(table.config_version, version)))
        .returning({ id: table.id })
        .pipe(Effect.orDie)
      if (counted.length === 0)
        yield* database.db
          .update(table)
          .set({ build_id: null, build_version: null })
          .where(sameBuild)
          .pipe(Effect.orDie)
    })

    const record = Effect.fnUntraced(function* (
      row: typeof table.$inferSelect,
      version: number,
      state: MachineProvider.BuildState,
    ) {
      if (state._tag === "Building") {
        yield* database.db
          .update(table)
          .set({
            build_status: sql`case when ${table.config_version} = ${version} then 'building' else ${table.build_status} end`,
            build_id: state.id,
            build_version: version,
          })
          .where(and(eq(table.id, row.id), eq(table.build_epoch, row.build_epoch), isNull(table.build_id)))
          .pipe(Effect.orDie)
        return
      }
      if (state._tag === "Ready") {
        const system = Option.flatMap(Machines.hand(registry, row.provider), (found) =>
          Option.fromUndefinedOr(found.systemImage),
        )
        if ("system" in state && state.system !== Option.getOrNull(system))
          return yield* finish(row, version, { build_status: "queued" })
        yield* finish(row, version, {
          build_status: "ready",
          image: state.image,
          image_config: row.config,
          image_system: Option.getOrNull(system),
          build_error: null,
        })
        return
      }
      yield* finish(row, version, { build_status: "failed", build_error: state.reason })
      // oxlint-disable-next-line ren/no-comments -- A failed build reaches PostHog with its reason.
      yield* ErrorReporter.report(Cause.fail(new MachineProvider.Failed({ message: state.reason }))).pipe(
        Effect.annotateLogs({ "ren.environment_template.id": row.id, "ren.organization.id": row.organization_id }),
      )
    })

    // oxlint-disable-next-line ren/no-comments -- The durable owner serializes start, status and completion across replicas. Saves keep an in-progress build's id until that build ends.
    const checkBuild = Effect.fnUntraced(function* (row: typeof table.$inferSelect) {
      const builder = buildOf(row.provider)
      if (Option.isNone(builder)) return
      // ast-grep-ignore: no-nullish-comparison, -- version 0 is the first config's.
      if (row.build_id && row.build_version !== null) {
        yield* record(row, row.build_version, yield* builder.value.status(row.build_id))
        return
      }
      const started = yield* builder.value
        .start({ machineTemplateId: row.id, config: row.config })
        .pipe(Effect.catch((error) => Effect.succeed({ _tag: "Failed", reason: error.message } as const)))
      yield* record(row, row.config_version, started)
    })

    // oxlint-disable-next-line ren/no-comments -- The end of a run and the next epoch are one write, so a template that is saved later builds under a key that did not run yet.
    const nextEpoch = (
      build: { readonly id: MachineTemplate.ID; readonly epoch: number },
      values: Partial<typeof table.$inferInsert> = {},
    ) =>
      database.db
        .update(table)
        .set({ ...values, build_epoch: build.epoch + 1 })
        .where(and(eq(table.id, build.id), eq(table.build_epoch, build.epoch)))
        .pipe(Effect.orDie, Effect.asVoid)

    // oxlint-disable-next-line ren/no-comments -- A template whose image was built on another system image than its provider's builds again, as after a save; its machines move to it by a replace at their wake. At start every such template; after that only ready ones, because in a rolling deploy the older Ren can still mark a template ready on its own system image.
    const queueStale = (options: { readonly readyOnly: boolean }) =>
      Effect.forEach(
        registry.providers.filter((provider) => Boolean(provider.images)),
        (provider) => {
          const system = provider.systemImage ?? null
          return database.db
            .update(table)
            .set({ build_status: "queued", config_version: sql`${table.config_version} + 1` })
            .where(
              and(
                eq(table.provider, provider.info.id),
                isNull(table.archived_at),
                isNotNull(table.image),
                options.readyOnly ? eq(table.build_status, "ready") : undefined,
                system ? or(isNull(table.image_system), ne(table.image_system, system)) : isNotNull(table.image_system),
              ),
            )
            .pipe(Effect.orDie)
        },
        { discard: true },
      )
    yield* queueStale({ readyOnly: false })
    const checkEvery = yield* Setting.renamed(
      { name: "MACHINE_TEMPLATE_BUILD_CHECK", old: "ENVIRONMENT_TEMPLATE_BUILD_CHECK" },
      Config.Duration,
    ).pipe(Config.withDefault(Duration.seconds(10)))
    yield* DurableRunner.register(BuildRun, (payload) =>
      DurableRunner.finish(
        `machine-template-build:${payload.id}`,
        Effect.gen(function* () {
          const row = (yield* database.db
            .select()
            .from(table)
            .where(and(eq(table.id, payload.id), eq(table.build_epoch, payload.epoch)))
            .pipe(Effect.orDie)).at(0)
          if (!row) return true
          if (row.archived_at || row.build_status === "ready" || row.build_status === "failed") {
            yield* nextEpoch(payload)
            return true
          }
          yield* checkBuild(row)
          return false
        }).pipe(Effect.repeat({ until: (finished) => finished, schedule: Schedule.spaced(checkEvery) }), Effect.asVoid),
        {
          retryable: Cause.hasFails,
          fail: () =>
            nextEpoch(payload, {
              build_status: "failed",
              build_error: "Ren failed while it built this template. Save the template to build it again.",
              build_id: null,
              build_version: null,
            }),
        },
      ),
    )
    yield* queueStale({ readyOnly: true }).pipe(
      Effect.andThen(
        database.db
          .select({ id: table.id, epoch: table.build_epoch })
          .from(table)
          .where(and(isNull(table.archived_at), inArray(table.build_status, ["queued", "building"]))),
      ),
      Effect.orDie,
      // oxlint-disable-next-line ren/no-comments -- A build whose run ended without a last write goes on at the next round, under the next epoch.
      Effect.flatMap((rows) =>
        Effect.forEach(
          rows,
          (row) =>
            Effect.flatMap(DurableRunner.hasEnded(BuildRun, row), (isLost) =>
              isLost ? nextEpoch(row) : DurableRunner.ensure(BuildRun, row),
            ),
          { discard: true },
        ),
      ),
      Effect.repeat(Schedule.spaced(checkEvery)),
      Effect.provideService(WorkflowEngine.WorkflowEngine, engine),
      Effect.withErrorReporting,
      Effect.forkScoped,
    )

    const findForUpdate = Effect.fnUntraced(function* (
      transaction: Database.Transaction,
      actor: Actor.Info,
      id: MachineTemplate.ID,
    ) {
      const rows = yield* transaction
        .select()
        .from(table)
        .where(and(eq(table.id, id), eq(table.organization_id, actor.organizationId)))
        .for("update")
      return rows.at(0)
    })

    const destroyMachines = Effect.fn("MachineTemplates.destroyMachines")(function* (
      provider: MachineProvider.ID,
      machineTemplateId: MachineTemplate.ID,
    ) {
      const bound = yield* database.db
        .select({ id: machines.id, binding: machines.binding })
        .from(machines)
        .where(and(eq(machines.kind, "hand"), eq(machines.template_id, machineTemplateId), isNotNull(machines.binding)))
        .pipe(Effect.orDie)
      yield* Option.match(Machines.hand(registry, provider), {
        onNone: () => Effect.void,
        onSome: ({ life }) =>
          Effect.forEach(
            bound.flatMap((machine) =>
              Predicate.isNotNull(machine.binding) ? [{ id: machine.id, binding: machine.binding }] : [],
            ),
            (machine) =>
              (life._tag === "Managed" ? life.destroy(machine.binding) : Effect.void).pipe(
                // oxlint-disable-next-line ren/no-comments -- The clean-up can have deleted the row meanwhile, and a brain of another space can have a new one with its ID.
                Effect.andThen(
                  database.db
                    .delete(machines)
                    .where(
                      and(
                        eq(machines.id, machine.id),
                        eq(machines.kind, "hand"),
                        eq(machines.template_id, machineTemplateId),
                      ),
                    )
                    .pipe(Effect.orDie),
                ),
                Effect.catch((error) =>
                  Effect.logWarning(
                    `Could not destroy machine ${machine.id} of machine template ${machineTemplateId}`,
                    error,
                  ),
                ),
              ),
            { concurrency: 4, discard: true },
          ),
      })
    })

    return Service.of({
      list: Effect.fn("MachineTemplates.list")(function* (actor: Actor.Info, input: MachineTemplate.ListInput) {
        const empty = { items: [], page: input.page, pageSize: input.pageSize, total: 0 }
        if (!isAllowed(actor, actions.list)) return empty
        return yield* database.transaction((transaction) =>
          Effect.gen(function* () {
            const where = inOrganization(actor)
            const rows = yield* transaction
              .select()
              .from(table)
              .where(where)
              .orderBy(asc(table.created_at), asc(table.id))
              .limit(input.pageSize)
              .offset((input.page - 1) * input.pageSize)
            const totals = yield* transaction.select({ total: count() }).from(table).where(where)
            return {
              items: rows.map(toInfo),
              page: input.page,
              pageSize: input.pageSize,
              total: totals.at(0)?.total ?? 0,
            }
          }),
        )
      }),
      get: Effect.fn("MachineTemplates.get")(function* (actor: Actor.Info, id: string) {
        if (!Schema.is(MachineTemplate.ID)(id) || !isAllowed(actor, actions.get)) return yield* notFound
        const rows = yield* database.db
          .select()
          .from(table)
          .where(and(inOrganization(actor), eq(table.id, id)))
          .pipe(Effect.orDie)
        const row = rows.at(0)
        if (!row) return yield* notFound
        return toInfo(row)
      }),
      create: Effect.fn("MachineTemplates.create")(function* (actor: Actor.Info, input: MachineTemplate.CreateInput) {
        if (!isAllowed(actor, actions.create))
          return yield* new Primitive.Forbidden({
            message: "Only organization admins can create machine templates.",
          })
        const config = yield* checkConfig(input.provider, input.config)
        yield* checkNetworking(input.provider, input.networking)
        const isBuilt = Option.isSome(buildOf(input.provider))
        const rows = yield* database.db
          .insert(table)
          .values({
            id: MachineTemplate.ID.create(),
            organization_id: actor.organizationId,
            name: input.name,
            description: input.description ?? null,
            provider: input.provider,
            config,
            sessions_per_machine:
              input.sessionsPerMachine ?? input.sessionsPerEnvironment ?? MachineTemplate.defaultSessionsPerMachine,
            networking: input.networking,
            build_status: isBuilt ? "queued" : "ready",
          })
          .returning()
          .pipe(Effect.orDie)
        const row = rows.at(0)
        if (!row) return yield* notFound
        return toInfo(row)
      }),
      update: Effect.fn("MachineTemplates.update")(function* (
        actor: Actor.Info,
        id: MachineTemplate.ID,
        input: MachineTemplate.UpdateInput,
      ) {
        const saved = yield* database.transaction((transaction) =>
          Effect.gen(function* () {
            const found = yield* findForUpdate(transaction, actor, id)
            if (!found || found.archived_at) return yield* notFound
            if (!isAllowed(actor, actions.update))
              return yield* new Primitive.Forbidden({ message: "You cannot edit this machine template." })
            const config = Predicate.isUndefined(input.config)
              ? undefined
              : yield* checkConfig(found.provider, input.config)
            yield* checkNetworking(found.provider, input.networking)
            // oxlint-disable-next-line ren/no-comments -- A changed config queues a build.
            const isRebuilt =
              Option.isSome(buildOf(found.provider)) &&
              Predicate.isNotUndefined(config) &&
              !sameConfig(config, found.config)
            const updated = yield* transaction
              .update(table)
              .set({
                name: input.name,
                description: input.description,
                config,
                sessions_per_machine: input.sessionsPerMachine ?? input.sessionsPerEnvironment,
                networking: input.networking,
                ...(isRebuilt && { build_status: "queued" as const, config_version: found.config_version + 1 }),
                updated_at: sql`now()`,
              })
              .where(eq(table.id, id))
              .returning()
            const row = updated.at(0)
            if (!row) return yield* notFound
            return row
          }),
        )
        return toInfo(saved)
      }),
      previewUpdate: Effect.fn("MachineTemplates.previewUpdate")(function* (
        actor: Actor.Info,
        id: MachineTemplate.ID,
        input: MachineTemplate.UpdateInput,
      ) {
        const found = (yield* database.db
          .select()
          .from(table)
          .where(and(inOrganization(actor), eq(table.id, id)))
          .pipe(Effect.orDie)).at(0)
        if (!found) return yield* notFound
        if (!isAllowed(actor, actions.update))
          return yield* new Primitive.Forbidden({ message: "You cannot edit this environment template." })
        yield* checkNetworking(found.provider, input.networking)
        const unchanged = { updated: 0, replaced: 0, files: "deleted" } satisfies MachineTemplate.UpdatePreview
        if (Predicate.isUndefined(input.config)) return unchanged
        const config = yield* checkConfig(found.provider, input.config)
        if (sameConfig(config, found.config)) return unchanged
        const machinesOf = (yield* running(database.db, actor.organizationId).pipe(Effect.orDie)).filter(
          (template) => template.machineTemplateId === id,
        )
        return Option.match(Machines.hand(registry, found.provider), {
          onNone: () => unchanged,
          onSome: (provider) => previewOf(provider, machinesOf, config),
        })
      }),
      retryBuild: Effect.fn("MachineTemplates.retryBuild")(function* (actor: Actor.Info, id: MachineTemplate.ID) {
        return yield* database.transaction((transaction) =>
          Effect.gen(function* () {
            const found = yield* findForUpdate(transaction, actor, id)
            if (!found || found.archived_at) return yield* notFound
            if (!isAllowed(actor, actions.retryBuild))
              return yield* new Primitive.Forbidden({ message: "You cannot retry this machine’s build." })
            if (found.build_status !== "failed") return toInfo(found)
            const updated = (yield* transaction
              .update(table)
              .set({ build_status: "queued", build_error: null, updated_at: sql`now()` })
              .where(eq(table.id, id))
              .returning()).at(0)
            if (!updated) return yield* notFound
            return toInfo(updated)
          }),
        )
      }),
      affectedSpaces: Effect.fn("MachineTemplates.affectedSpaces")(function* (
        actor: Actor.Info,
        id: MachineTemplate.ID,
      ) {
        return yield* database.transaction((transaction) =>
          Effect.gen(function* () {
            const found = yield* findForUpdate(transaction, actor, id)
            if (!found) return yield* notFound
            if (!isAllowed(actor, actions.affectedSpaces))
              return yield* new Primitive.Forbidden({ message: "You cannot list the spaces of this machine." })
            return { spaces: yield* spacesOf(transaction, id) }
          }),
        )
      }),
      archive: Effect.fn("MachineTemplates.archive")(function* (actor: Actor.Info, id: MachineTemplate.ID) {
        const archived = yield* database.transaction((transaction) =>
          Effect.gen(function* () {
            const found = yield* findForUpdate(transaction, actor, id)
            if (!found) return yield* notFound
            if (found.archived_at) return { info: toInfo(found), isNew: false }
            if (!isAllowed(actor, actions.archive))
              return yield* new Primitive.Forbidden({ message: "You cannot archive this machine template." })
            // oxlint-disable-next-line ren/no-comments -- A space never holds a brain or hand machine that cannot run. A space update reads the template with a share lock, so the two wait for each other.
            const spacesUsing = yield* spacesOf(transaction, id)
            if (spacesUsing.length > 0)
              return yield* new Primitive.Conflict({
                message: `Spaces use this machine template: ${spacesUsing.map((space) => space.name).join(", ")}. Pick another brain or default for them, or shut them down first.`,
              })
            const updated = yield* transaction
              .update(table)
              .set({ archived_at: sql`now()`, updated_at: sql`now()` })
              .where(eq(table.id, id))
              .returning()
            const row = updated.at(0)
            if (!row) return yield* notFound
            return { info: toInfo(row), isNew: true }
          }),
        )
        if (archived.isNew) yield* destroyMachines(archived.info.provider, id)
        return archived.info
      }),
    })
  }),
)

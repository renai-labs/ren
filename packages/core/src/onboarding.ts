export * as Onboarding from "./onboarding.js"

import { Database } from "@ren/db/database"
import type { Auth } from "@ren/schema/auth"
import { Onboarding } from "@ren/schema/onboarding"
import { and, count, eq, isNotNull, isNull, or, sql } from "drizzle-orm"
import { Clock, Context, DateTime, Effect, Layer } from "effect"
import { Access } from "./access.js"
import type { Actor } from "./actor.js"
import { OnboardingPolicy } from "./onboarding/policy.js"
import { Primitive } from "./primitive.js"

export const ID = Onboarding.ID
export const steps = Onboarding.steps
export type StepState = Onboarding.StepState
export type Info = Onboarding.Info
export type Reward = Onboarding.Reward
export const OrganizationStep = Onboarding.OrganizationStep
export type OrganizationStep = Onboarding.OrganizationStep
export const PersonalStep = Onboarding.PersonalStep
export type PersonalStep = Onboarding.PersonalStep
export const Step = Onboarding.Step
export type Step = Onboarding.Step
export const ReportedStep = Onboarding.ReportedStep
export type ReportedStep = Onboarding.ReportedStep
export const RepeatableStep = Onboarding.RepeatableStep
export const appSteps = Onboarding.appSteps

export const actorOf = (actor: Actor.Info) => (actor.agent ? {} : { actor: actor.userId })

export interface Person {
  readonly organizationId: Auth.OrganizationID
  readonly userId: Auth.UserID
}

export interface Interface {
  readonly record: (
    organizationId: Auth.OrganizationID,
    step: OrganizationStep,
    options?: { readonly occurrence?: string; readonly actor?: Auth.UserID },
  ) => Effect.Effect<void>
  readonly recordPersonal: (person: Person, step: PersonalStep) => Effect.Effect<void>
  readonly get: (person: Person) => Effect.Effect<Onboarding.Info>
  readonly dismiss: (
    actor: Actor.Info,
    checklist: Onboarding.ChecklistKind,
  ) => Effect.Effect<Onboarding.Info, Primitive.Forbidden>
}

export class Service extends Context.Service<Service, Interface>()("@ren/core/Onboarding") {}

export interface Grant {
  readonly key: string
  readonly microUsd: number
}

export interface Completion {
  readonly organizationId: Auth.OrganizationID
  readonly step: Onboarding.Step
  readonly grant: Grant | null
}

export interface ListenerInterface {
  readonly completed: (completion: Completion) => Effect.Effect<void>
}

export class Listener extends Context.Reference<ListenerInterface>("@ren/core/Onboarding/Listener", {
  defaultValue: () => ({ completed: () => Effect.void }),
}) {}

export class Rewards extends Context.Reference<Readonly<Partial<Record<Onboarding.Step, Onboarding.Reward>>>>(
  "@ren/core/Onboarding/Rewards",
  { defaultValue: () => ({}) },
) {}

const table = Database.Schema.onboarding

type Row = Pick<typeof table.$inferSelect, "steps" | "rewards" | "dismissed_at">

const ofStep = (key: string, step: string) => key === step || key.startsWith(`${step}:`)

const checklist = (
  literals: ReadonlyArray<Onboarding.Step>,
  rewards: Readonly<Partial<Record<Onboarding.Step, Onboarding.Reward>>>,
  caller: Auth.UserID,
  row: Row | undefined,
): Onboarding.Checklist => ({
  steps: literals.map((step) => {
    const completedAt = row?.steps[step]
    const granted = Object.keys(row?.rewards ?? {}).flatMap((key) => {
      const grant = row?.rewards[key]
      return grant && ofStep(key, step) ? [grant] : []
    })
    return {
      step,
      completedAt: completedAt ? DateTime.fromDateUnsafe(new Date(completedAt)) : null,
      reward: rewards[step] ?? null,
      earnedMicroUsd: granted.reduce((sum, grant) => sum + grant.microUsd, 0),
      earnedByCallerMicroUsd: granted
        .filter((grant) => grant.userId === caller)
        .reduce((sum, grant) => sum + grant.microUsd, 0),
    }
  }),
  dismissedAt: row?.dismissed_at ? DateTime.fromDateUnsafe(row.dismissed_at) : null,
})

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const database = yield* Database.Service
    const access = yield* Access.Service
    const listener = yield* Listener
    const rewards = yield* Rewards

    const owner = (organizationId: Auth.OrganizationID, userId: Auth.UserID | null) =>
      and(eq(table.organization_id, organizationId), userId ? eq(table.user_id, userId) : isNull(table.user_id))

    const record = Effect.fn("Onboarding.record")(
      function* (
        organizationId: Auth.OrganizationID,
        userId: Auth.UserID | null,
        step: Onboarding.Step,
        options: { readonly occurrence: string | null; readonly actor: Auth.UserID | null },
      ) {
        const now = new Date(yield* Clock.currentTimeMillis).toISOString()
        const key = options.occurrence ? `${step}:${options.occurrence}` : step
        return yield* database.transaction((transaction) =>
          Effect.gen(function* () {
            const [recorded] = yield* transaction
              .insert(table)
              .values({
                id: Onboarding.ID.create(),
                organization_id: organizationId,
                user_id: userId,
                steps: { [step]: now, [key]: now },
              })
              .onConflictDoUpdate({
                target: [table.organization_id, table.user_id],
                set: { steps: sql`excluded.steps || ${table.steps}`, updated_at: sql`now()` },
                setWhere: sql`not jsonb_exists(${table.steps}, ${key})`,
              })
              .returning({ steps: table.steps })
            if (!recorded) return null
            const keys = Object.keys(recorded.steps)
            const reward = rewards[step]
            const completions = Effect.gen(function* () {
              yield* transaction
                .insert(table)
                .values({ id: Onboarding.ID.create(), organization_id: organizationId, user_id: null })
                .onConflictDoUpdate({ target: [table.organization_id, table.user_id], set: { updated_at: sql`now()` } })
              const [counted] = yield* transaction
                .select({ total: count() })
                .from(table)
                .where(
                  and(
                    eq(table.organization_id, organizationId),
                    isNotNull(table.user_id),
                    sql`jsonb_exists(${table.steps}, ${step})`,
                  ),
                )
              return counted?.total ?? 0
            })
            const pays = userId
              ? !reward?.upTo || (yield* completions) <= reward.upTo
              : !options.occurrence || keys.filter((each) => each.startsWith(`${step}:`)).length <= (reward?.upTo ?? 1)
            if (!reward || !pays) return { keys, grant: null }
            yield* transaction
              .update(table)
              .set({
                rewards: sql`${table.rewards} || ${JSON.stringify({ [key]: { microUsd: reward.microUsd, userId: options.actor } })}::jsonb`,
              })
              .where(owner(organizationId, userId))
            return {
              keys,
              grant: {
                key: ["onboarding", step, options.occurrence, userId].filter(Boolean).join(":"),
                microUsd: reward.microUsd,
              },
            }
          }),
        )
      },
      Effect.catchCause((cause) =>
        Effect.logWarning("An onboarding step was not recorded", cause).pipe(Effect.as(null)),
      ),
    )

    const get = Effect.fn("Onboarding.get")(function* (person: Person) {
      const rows = yield* database.db
        .select({
          userId: table.user_id,
          steps: table.steps,
          rewards: table.rewards,
          dismissed_at: table.dismissed_at,
        })
        .from(table)
        .where(
          and(
            eq(table.organization_id, person.organizationId),
            or(isNull(table.user_id), eq(table.user_id, person.userId)),
          ),
        )
        .pipe(Effect.orDie)
      return {
        organization: checklist(
          OrganizationStep.literals,
          rewards,
          person.userId,
          rows.find((row) => !row.userId),
        ),
        personal: checklist(
          PersonalStep.literals,
          Object.fromEntries(
            PersonalStep.literals.flatMap((step) => {
              const reward = rewards[step]
              return reward ? [[step, { microUsd: reward.microUsd }]] : []
            }),
          ),
          person.userId,
          rows.find((row) => row.userId === person.userId),
        ),
      } satisfies Onboarding.Info
    })

    const appSteps: ReadonlyArray<string> = Object.values(Onboarding.appSteps)

    const notify = (completion: Completion) =>
      listener
        .completed(completion)
        .pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("An onboarding step was recorded, but its listener failed", cause),
          ),
        )

    const complete = (
      organizationId: Auth.OrganizationID,
      userId: Auth.UserID | null,
      step: Onboarding.Step,
      options: { readonly occurrence: string | null; readonly actor: Auth.UserID | null },
    ): Effect.Effect<void> =>
      Effect.flatMap(record(organizationId, userId, step, options), (recorded) =>
        recorded
          ? Effect.andThen(
              notify({ organizationId, step, grant: recorded.grant }),
              userId &&
                appSteps.includes(step) &&
                recorded.keys.filter((key) => appSteps.includes(key)).length >= Onboarding.appsNeeded
                ? complete(organizationId, userId, Onboarding.steps.personal.appsConnected, {
                    occurrence: null,
                    actor: userId,
                  })
                : Effect.void,
            )
          : Effect.void,
      )

    return Service.of({
      record: (organizationId, step, options) =>
        complete(organizationId, null, step, {
          occurrence: options?.occurrence ?? null,
          actor: options?.actor ?? null,
        }),
      recordPersonal: (person, step) =>
        complete(person.organizationId, person.userId, step, { occurrence: null, actor: person.userId }),
      get,
      dismiss: Effect.fn("Onboarding.dismiss")(function* (actor: Actor.Info, kind: Onboarding.ChecklistKind) {
        if (
          kind === "organization" &&
          !access.isAllowed({
            actor,
            action: OnboardingPolicy.actions.dismissOrganization,
            resource: Access.organization,
          })
        )
          return yield* new Primitive.Forbidden({ message: "Only admins hide the organization’s checklist." })
        yield* database.db
          .insert(table)
          .values({
            id: Onboarding.ID.create(),
            organization_id: actor.organizationId,
            user_id: kind === "personal" ? actor.userId : null,
            dismissed_at: sql`now()`,
          })
          .onConflictDoUpdate({
            target: [table.organization_id, table.user_id],
            set: { dismissed_at: sql`coalesce(${table.dismissed_at}, now())`, updated_at: sql`now()` },
          })
          .pipe(Effect.orDie)
        return yield* get(actor)
      }),
    })
  }),
).pipe(Layer.provide(Access.layer))

export * as InfraMachines from "./machines.js"

import { Database } from "@ren/db/database"
import type { Auth } from "@ren/schema/auth"
import type { Infra } from "@ren/schema/infra"
import type { MachineTemplate } from "@ren/schema/machine-template"
import type { Space } from "@ren/schema/space"
import { and, asc, eq, isNotNull, isNull, sql } from "drizzle-orm"
import { Effect, Equal, Option, Predicate } from "effect"
import { HandChoices } from "../hand-choices.js"
import { Machines } from "../machines.js"
import { MachineTemplates } from "../machine-templates.js"
import { InfraPlan } from "./plan.js"

export interface LiveTemplate {
  readonly id: MachineTemplate.ID
  readonly name: string
  readonly declaration: Infra.MachineDeclaration
  readonly buildStatus: MachineTemplate.BuildStatus
  readonly image: string | null
}

export interface Live {
  readonly templates: ReadonlyArray<LiveTemplate>
  readonly running: ReadonlyArray<{ readonly spaceId: Space.ID; readonly templateId: string }>
  readonly machines: Effect.Success<ReturnType<typeof MachineTemplates.running>>
  readonly invalid: ReadonlyMap<string, string>
}

export interface KeptSpace {
  readonly id: Space.ID
  readonly name: string
  readonly uses: ReadonlyArray<MachineTemplate.ID>
}

export const path = (name: string) => `machines/${name}`

export const canonical = (declaration: Infra.MachineDeclaration) => ({
  ...(Predicate.isString(declaration.description) && { description: declaration.description }),
  provider: declaration.provider,
  config: declaration.config,
  chatsPerMachine: declaration.chatsPerMachine,
  networking: declaration.networking,
})

export const load = Effect.fnUntraced(function* (
  transaction: Database.Transaction,
  organizationId: Auth.OrganizationID,
  registry: Machines.Providers,
  declared: Readonly<Record<string, Infra.MachineDeclaration>>,
) {
  const table = Database.Schema.machine_template
  const brains = Database.Schema.brain
  const machines = Database.Schema.machine
  const hands = Database.Schema.session_hand
  const chats = Database.Schema.agent_session
  const applied = sql<string>`${machines.image_template}->>'machineTemplateId'`
  const rows = yield* transaction
    .select()
    .from(table)
    .where(and(eq(table.organization_id, organizationId), isNull(table.archived_at)))
    .orderBy(asc(table.created_at), asc(table.id))
  const applying = yield* transaction
    .selectDistinct({ spaceId: brains.space_id, templateId: applied })
    .from(brains)
    .innerJoin(machines, eq(machines.id, brains.machine_id))
    .where(and(eq(brains.organization_id, organizationId), isNotNull(applied)))
  const sessions = yield* transaction
    .selectDistinct({ spaceId: chats.space_id, templateId: sql<string>`${hands.template_id}` })
    .from(hands)
    .innerJoin(chats, eq(chats.id, hands.session_id))
    .where(and(eq(chats.organization_id, organizationId), isNotNull(hands.template_id), HandChoices.needsTemplate))
  const invalid = yield* Effect.forEach(Object.entries(declared), ([name, declaration]) =>
    Option.match(Machines.hand(registry, declaration.provider), {
      onNone: () => Effect.succeed([]),
      onSome: (provider) =>
        provider.check(declaration.config).pipe(
          Effect.as([]),
          Effect.catch((error) => Effect.succeed([[name, error.message] as const])),
        ),
    }),
  )
  return {
    templates: rows.map((row) => ({
      id: row.id,
      name: row.name,
      declaration: {
        ...(Predicate.isNotNull(row.description) && { description: row.description }),
        provider: row.provider,
        config: row.config,
        chatsPerMachine: row.sessions_per_machine,
        networking: row.networking,
      },
      buildStatus: row.build_status,
      image: row.image,
    })),
    running: [...applying, ...sessions],
    machines: yield* MachineTemplates.running(transaction, organizationId),
    invalid: new Map(invalid.flat()),
  } satisfies Live
})

export const make = Effect.gen(function* () {
  const templates = yield* MachineTemplates.Service
  const registry = yield* Machines.Registry

  const diff = (
    context: InfraPlan.Context,
    live: Live,
    declared: Readonly<Record<string, Infra.MachineDeclaration>>,
    kept: ReadonlyArray<KeptSpace>,
  ) => {
    const byName = Map.groupBy(live.templates, (template) => template.name)
    const ids = new Map(
      [...byName].flatMap(([name, rows]) => rows.slice(0, 1).map((template) => [name, template.id] as const)),
    )
    const entries = Object.entries(declared).map(([name, declaration]) => ({
      name,
      declaration,
      current: byName.get(name)?.at(0),
      provider: Machines.hand(registry, declaration.provider),
    }))
    const problems = entries.flatMap((entry): Array<{ readonly path: string; readonly message: string }> => {
      const at = path(entry.name)
      const invalid = live.invalid.get(entry.name)
      return [
        ...((byName.get(entry.name)?.length ?? 0) > 1
          ? [
              {
                path: at,
                message: `More than one live machine is named “${entry.name}”. Rename or archive the others in the app.`,
              },
            ]
          : []),
        ...(Option.isNone(entry.provider)
          ? [{ path: at, message: `This deployment has no machine provider “${entry.declaration.provider}”.` }]
          : []),
        ...(entry.declaration.networking.type === "limited" &&
        Option.exists(entry.provider, (provider) => !provider.info.canLimitHosts)
          ? [
              {
                path: at,
                message: `${entry.declaration.provider} machines cannot keep to a list of hosts; use unrestricted networking.`,
              },
            ]
          : []),
        ...(invalid ? [{ path: at, message: invalid }] : []),
        ...(entry.current && entry.current.declaration.provider !== entry.declaration.provider
          ? [
              {
                path: at,
                message: "A machine cannot change its provider. Give the new one another name.",
              },
            ]
          : []),
      ]
    })

    const writes = entries.flatMap((entry): Array<InfraPlan.Step> => {
      const at = path(entry.name)
      const declaration = entry.declaration
      const current = entry.current
      if (!current)
        return [
          InfraPlan.step(
            "create",
            "machine",
            at,
            Effect.gen(function* () {
              const created = yield* templates.create(context.actor, {
                name: entry.name,
                description: declaration.description,
                provider: declaration.provider,
                config: declaration.config,
                sessionsPerMachine: declaration.chatsPerMachine,
                networking: declaration.networking,
              })
              ids.set(entry.name, created.id)
            }),
          ),
        ]
      if (current.declaration.provider !== declaration.provider) return []
      const fields = InfraPlan.changed({
        description: (current.declaration.description ?? null) !== (declaration.description ?? null),
        config: !Equal.equals(current.declaration.config, declaration.config),
        chatsPerMachine: current.declaration.chatsPerMachine !== declaration.chatsPerMachine,
        networking: !Equal.equals(current.declaration.networking, declaration.networking),
      })
      if (fields.length === 0) return []
      const preview = fields.includes("config")
        ? Option.map(entry.provider, (provider) =>
            MachineTemplates.previewOf(
              provider,
              live.machines.filter((template) => template.machineTemplateId === current.id),
              declaration.config,
            ),
          )
        : Option.none()
      const consequences = Option.match(preview, {
        onNone: (): Array<Infra.Consequence> => [],
        onSome: (found): Array<Infra.Consequence> => [
          ...(found.updated > 0 ? [{ type: "machinesUpdated" as const, machines: found.updated }] : []),
          ...(found.replaced > 0
            ? [{ type: "machinesReplaced" as const, machines: found.replaced, files: found.files }]
            : []),
        ],
      })
      return [
        InfraPlan.step(
          "update",
          "machine",
          at,
          templates.update(context.actor, current.id, {
            ...(fields.includes("description") && { description: declaration.description ?? null }),
            ...(fields.includes("config") && { config: declaration.config }),
            ...(fields.includes("chatsPerMachine") && {
              sessionsPerMachine: declaration.chatsPerMachine,
            }),
            ...(fields.includes("networking") && { networking: declaration.networking }),
          }),
          { fields, consequences },
        ),
      ]
    })

    const archived = live.templates.filter((template) => !(template.name in declared))
    const archives = archived.map((template) =>
      InfraPlan.step("archive", "machine", path(template.name), templates.archive(context.actor, template.id)),
    )
    const keptById = new Map(kept.map((space) => [space.id, space]))
    const inUse = [
      ...archived.flatMap((template) =>
        kept
          .filter((space) => space.uses.includes(template.id))
          .map((space) => ({
            path: path(template.name),
            message: `Space “${space.name}” uses this machine, and the folder does not manage it. Pick another brain or hand for it in the app first.`,
          })),
      ),
      ...archived.flatMap((template) =>
        live.running
          .filter((running) => running.templateId === template.id)
          .flatMap((running) => keptById.get(running.spaceId) ?? [])
          .map((space) => ({
            path: path(template.name),
            message: `Space “${space.name}” still runs brains or chats on this machine. Shut the space down in the app, then plan again.`,
          })),
      ),
    ]

    return {
      steps: writes.toSorted(InfraPlan.byPath),
      removals: archives.toSorted(InfraPlan.byPath),
      problems: [...problems, ...inUse],
      templateId: (name: string) => {
        const id = ids.get(name)
        return id ? Effect.succeed(id) : Effect.die(new Error(`Machine ${name} has no id`))
      },
      unready: (name: string) => {
        const entry = entries.find((each) => each.name === name)
        if (!entry) return
        const current = entry.current
        if (!current)
          return Option.exists(entry.provider, (provider) => Boolean(provider.images))
            ? `Machine “${name}” has no image until its first build is ready. Apply it without this change first, then apply again when it is built.`
            : undefined
        if (current.image || current.buildStatus === "ready") return
        return current.buildStatus === "failed"
          ? `Machine “${name}” has no image: its build failed. Fix the machine, then apply this change when it is built.`
          : `Machine “${name}” has no image until its build is ready. Apply again when it is built.`
      },
    }
  }

  const pull = (live: Live): Record<string, Infra.MachineDeclaration> =>
    Object.fromEntries(
      [...Map.groupBy(live.templates, (template) => template.name)].flatMap(([name, rows]) =>
        rows.slice(0, 1).map((template) => [name, template.declaration] as const),
      ),
    )

  return { diff, pull }
})

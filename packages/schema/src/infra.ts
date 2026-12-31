export * as Infra from "./infra.js"

import { Effect, Schema, Struct } from "effect"
import { Agent } from "./agent.js"
import { Auth } from "./auth.js"
import { App } from "./app.js"
import { AppProfile } from "./app-profile.js"
import { Brain } from "./brain.js"
import { Channel } from "./channel.js"
import { MachineProvider } from "./machine-provider.js"
import { MachineTemplate } from "./machine-template.js"
import { Factory } from "./factory.js"
import { FactoryCheck } from "./factory-check.js"
import { Memory } from "./memory.js"
import { OrganizationSettings } from "./organization-settings.js"
import { Primitive } from "./primitive.js"
import { Schedule } from "./schedule.js"
import { Settings } from "./settings.js"
import { Space } from "./space.js"
import { SpaceSettings } from "./space-settings.js"
import { Webhook } from "./webhook.js"

const runners = { schedules: "Schedule", webhooks: "Webhook", channels: "Channel" } as const

const RenamedFrom = Schema.optionalKey(
  Schema.Array(Primitive.Slug).annotate({
    description: "Earlier names. Apply renames the live row that has one of them, so its history stays.",
  }),
)

export interface Uses extends Schema.Schema.Type<typeof Uses> {}
export const Uses = Schema.Struct({
  apps: Schema.optionalKey(Schema.Array(Primitive.Slug).check(Schema.isUnique())),
  agents: Schema.Array(Agent.Name).pipe(Schema.withDecodingDefaultTypeKey(Effect.succeed([]))),
}).annotate({ identifier: "Infra.Uses" })

export interface FactoryEdgeDeclaration extends Schema.Schema.Type<typeof FactoryEdgeDeclaration> {}
export const FactoryEdgeDeclaration = Schema.Struct({
  agent: Agent.Name,
  max: Factory.Edge.fields.max,
  else: Schema.optionalKey(Agent.Name),
  start: Factory.Edge.fields.start,
}).annotate({ identifier: "Infra.FactoryEdgeDeclaration" })

export interface FactoryDeclaration extends Schema.Schema.Type<typeof FactoryDeclaration> {}
export const FactoryDeclaration = Schema.Struct({
  maxHandoffs: Factory.Info.fields.maxHandoffs,
  agents: Schema.Array(
    Schema.Struct({
      agent: Agent.Name,
      maxRuns: Factory.Entry.fields.maxRuns,
      finish: Factory.Entry.fields.finish,
      to: Schema.optionalKey(Schema.Array(FactoryEdgeDeclaration)),
    }),
  ).check(
    Schema.isMaxLength(Factory.maximumAgents, {
      message: `A factory has at most ${Factory.maximumAgents} agents.`,
    }),
  ),
}).annotate({
  identifier: "Infra.FactoryDeclaration",
  description: "The space’s factory, with agent names. Without it, the factory has no agents.",
})

const PulledMemory = Memory.Files.pipe(Schema.withDecodingDefaultTypeKey(Effect.succeed({})))

const MemoryFiles = Schema.Record(Memory.SafePath, Schema.String)
  .check(
    Schema.makeFilter(
      (files) => Object.keys(files).length === 0 || Memory.root in files || `A memory folder needs ${Memory.root}.`,
    ),
  )
  .pipe(Schema.withDecodingDefaultTypeKey(Effect.succeed({})))

const MachineName = Primitive.Name.annotate({
  description: "The name of a machine that machines.yaml declares.",
})

export const pullAgain = "Run ren upgrade, then ren infra pull into an empty folder, and work from there."

export const renamed = {
  "environments.yaml": "machines.yaml",
  environment: "machine",
  sessionsPerEnvironment: "chatsPerMachine",
} as const

// oxlint-disable-next-line ren/no-comments -- An unknown key is refused anyway. The old key exists only so that its error names the new word.
const renamedKey = (key: keyof typeof renamed) =>
  Schema.optionalKey(
    Schema.Never.annotate({
      message: `This is now ${renamed[key]}. ${pullAgain}`,
      description: `The old name of ${renamed[key]}. Ren refuses it.`,
    }),
  )

export interface MachineDeclaration extends Schema.Schema.Type<typeof MachineDeclaration> {}
export const MachineDeclaration = MachineTemplate.CreateInput.mapFields((fields) => ({
  ...Struct.omit(fields, ["name", "sessionsPerMachine", "sessionsPerEnvironment"]),
  description: Schema.optionalKey(Schema.String),
  chatsPerMachine: Schema.Int.check(
    Schema.isBetween(
      { minimum: 1, maximum: MachineTemplate.maximumSessionsPerMachine },
      { message: `Use 1 to ${MachineTemplate.maximumSessionsPerMachine} chats per machine.` },
    ),
  ).pipe(Schema.withDecodingDefaultKey(Effect.succeed(MachineTemplate.defaultSessionsPerMachine))),
  sessionsPerEnvironment: renamedKey("sessionsPerEnvironment"),
})).annotate({ identifier: "Infra.MachineDeclaration" })

export interface SpaceBrain extends Schema.Schema.Type<typeof SpaceBrain> {}
export const SpaceBrain = Schema.Struct({
  provider: Schema.optionalKey(
    MachineProvider.ID.annotate({ description: "Without it, the deployment’s brain provider." }),
  ),
  machine: Schema.optionalKey(
    MachineName.annotate({ description: "A machine of the brain provider. Without it, Ren’s system image." }),
  ),
  environment: renamedKey("environment"),
}).annotate({ identifier: "Infra.SpaceBrain", description: "Space.BrainMachine, with the template by name." })

export const SpaceHand = Schema.Union([
  Schema.Struct({ placement: Schema.Literal("colocated") }),
  Schema.Struct({
    placement: Schema.Literal("remote"),
    machine: MachineName,
    environment: renamedKey("environment"),
  }),
  Schema.Struct({ placement: Schema.Literal("standard") }),
  Schema.Struct({ placement: Schema.Literal("none") }),
]).annotate({ identifier: "Infra.SpaceHand", description: "Space.Hand, with the template by name." })
export type SpaceHand = typeof SpaceHand.Type

const Runtime = {
  brainScope: Schema.optionalKey(Brain.Scope.annotate({ description: "Without it, space." })),
  brain: Schema.optionalKey(SpaceBrain),
  hand: Schema.optionalKey(
    SpaceHand.annotate({ description: "Without it, colocated, or standard for a brain that cannot run tools itself." }),
  ),
}

const Machines = Schema.Record(MachineName, MachineDeclaration).annotate({
  description: "The organization’s machines, by name.",
})

export interface SpaceDeclaration extends Schema.Schema.Type<typeof SpaceDeclaration> {}
export const SpaceDeclaration = Schema.Struct({
  ...Struct.omit(Space.CreateInput.fields, ["slug"]),
  ...Runtime,
  renamedFrom: RenamedFrom,
  description: Schema.optionalKey(Schema.String),
  settings: SpaceSettings.UpdateInput.fields.settings.pipe(
    Schema.withDecodingDefaultTypeKey(Effect.succeed({ permissions: [], references: [] })),
  ),
  agents: Schema.Record(Agent.Name, Schema.Struct({ ...Agent.Declaration.fields, renamedFrom: RenamedFrom })).pipe(
    Schema.withDecodingDefaultTypeKey(Effect.succeed({})),
  ),
  apps: Schema.Record(Primitive.Slug, App.Declaration).pipe(Schema.withDecodingDefaultTypeKey(Effect.succeed({}))),
  schedules: Schema.Record(Primitive.Slug, Schedule.Declaration).pipe(
    Schema.withDecodingDefaultTypeKey(Effect.succeed({})),
  ),
  webhooks: Schema.Record(Primitive.Slug, Webhook.Declaration).pipe(
    Schema.withDecodingDefaultTypeKey(Effect.succeed({})),
  ),
  channels: Schema.Record(Primitive.Slug, Channel.Declaration).pipe(
    Schema.withDecodingDefaultTypeKey(Effect.succeed({})),
  ),
  memory: MemoryFiles,
  factory: Schema.optionalKey(
    FactoryDeclaration.check(Schema.makeFilter((factory) => FactoryCheck.issues(factory.agents, "agent"))),
  ),
  uses: Uses.pipe(Schema.withDecodingDefaultTypeKey(Effect.succeed({ agents: [] }))),
}).annotate({ identifier: "Infra.SpaceDeclaration" })

export const declarationIssues = (
  declarations: Readonly<Record<string, SpaceDeclaration>>,
  machines: typeof Machines.Type,
  org?: OrganizationSettings.UpdateInput,
) => {
  const spaces = Object.entries(declarations)
  const owners = {
    agents: Map.groupBy(
      spaces.flatMap(([space, declaration]) => Object.keys(declaration.agents).map((name) => ({ space, name }))),
      (owned) => owned.name,
    ),
    apps: Map.groupBy(
      spaces.flatMap(([space, declaration]) =>
        Object.entries(declaration.apps).map(([name, app]) => ({ space, name, app })),
      ),
      (owned) => owned.name,
    ),
  }
  const apps = [...owners.apps.values()].flatMap((owned) => owned.slice(0, 1))
  const subagents = new Set(
    spaces.flatMap(([, declaration]) =>
      Object.entries(declaration.agents).flatMap(([name, owned]) => (owned.isSubagent ? [name] : [])),
    ),
  )
  return [
    ...App.dependencyIssues(new Map(apps.map((owned) => [owned.name, owned.app])))
      .filter((issue) => issue.kind !== "missing")
      .map((issue) => ({ path: ["spaces"], issue: App.describeIssue(issue) })),
    ...(["agents", "apps"] as const).flatMap((kind) =>
      [...owners[kind]].flatMap(([name, owned]) =>
        owned.slice(1).map((duplicate) => ({
          path: ["spaces", duplicate.space, kind, name],
          issue: `${kind === "agents" ? "Agent" : "App"} "${name}" is defined in ${owned.map((entry) => entry.space).join(" and ")}.`,
        })),
      ),
    ),
    ...spaces.flatMap(([space, declaration]) =>
      [
        { path: ["spaces", space, "settings", "timezone"], settings: declaration.settings },
        ...Object.entries(declaration.agents).map(([name, owned]) => ({
          path: ["spaces", space, "agents", name, "settings", "timezone"],
          settings: owned.settings,
        })),
      ]
        .filter((declared) => declared.settings.timezone)
        .map((declared) => ({
          path: declared.path,
          issue: "Timezone is an organization setting. Set it in org.yaml.",
        })),
    ),
    ...[...owners.agents.values()]
      .flat()
      .filter((owned) => Agent.reserved.has(owned.name))
      .map((owned) => ({
        path: ["spaces", owned.space, "agents", owned.name],
        issue: `The name ${owned.name} is reserved.`,
      })),
    ...spaces.flatMap(([space, declaration]) =>
      declaration.uses.agents.flatMap((name, index) => {
        const path = ["spaces", space, "uses", "agents", index]
        if (name in declaration.agents)
          return [{ path, issue: `Space "${space}" owns agent "${name}", so it does not list it in uses.` }]
        if (!owners.agents.has(name))
          return [{ path, issue: `Space "${space}" uses agent "${name}", which no space defines.` }]
        return []
      }),
    ),
    ...spaces.flatMap(([space, declaration]) =>
      [
        ...(declaration.brain?.machine ? [{ part: "brain", name: declaration.brain.machine }] : []),
        ...(declaration.hand?.placement === "remote" ? [{ part: "hand", name: declaration.hand.machine }] : []),
      ].flatMap((named) =>
        named.name in machines
          ? []
          : [
              {
                path: ["spaces", space, named.part, "machine"],
                issue: `The ${named.part} of space "${space}" names machine "${named.name}", which the folder does not declare.`,
              },
            ],
      ),
    ),
    ...[
      ...spaces.map(([space, declaration]) => ({
        noun: "Space",
        path: ["spaces", space],
        name: space,
        renamedFrom: declaration.renamedFrom,
        defined: (earlier: string) => earlier in declarations,
      })),
      ...spaces.flatMap(([space, declaration]) =>
        Object.entries(declaration.agents).map(([name, owned]) => ({
          noun: "Agent",
          path: ["spaces", space, "agents", name],
          name,
          renamedFrom: owned.renamedFrom,
          defined: (earlier: string) => owners.agents.has(earlier),
        })),
      ),
    ].flatMap((renamed) =>
      (renamed.renamedFrom ?? []).filter(renamed.defined).map((earlier) => ({
        path: [...renamed.path, "renamedFrom"],
        issue: `${renamed.noun} "${renamed.name}" is renamed from "${earlier}", which the folder still defines.`,
      })),
    ),
    ...(["skills", "mcps"] as const).flatMap((kind) =>
      [
        ...Map.groupBy(
          apps.flatMap((owned) =>
            Object.keys(owned.app[kind]).map((name) => ({ space: owned.space, name: owned.name, resource: name })),
          ),
          (entry) => entry.resource,
        ),
      ].flatMap(([name, defined]) =>
        defined.slice(1).map((duplicate) => ({
          path: ["spaces", duplicate.space, "apps", duplicate.name, kind, name],
          issue: `${kind === "skills" ? "Skill" : "MCP"} "${name}" is defined in apps ${defined.map((entry) => entry.name).join(" and ")}. Move it into an app that both depend on.`,
        })),
      ),
    ),
    ...spaces.flatMap(([space, declaration]) =>
      Object.entries(declaration.agents)
        .filter(([, owned]) => owned.isSubagent)
        .flatMap(([name, owned]) =>
          [
            {
              failed: !owned.description?.trim(),
              path: ["spaces", space, "agents", name, "description"],
              issue: "A subagent needs a description, so other agents know when to use it.",
            },
            {
              failed: owned.settings.references.length > 0,
              path: ["spaces", space, "agents", name, "settings", "references"],
              issue: "A subagent cannot have references.",
            },
          ]
            .filter((check) => check.failed)
            .map((check) => ({ path: check.path, issue: check.issue })),
        ),
    ),
    ...[
      ...(org ? [{ path: ["org", "settings"], settings: org.settings }] : []),
      ...spaces.flatMap(([space, declaration]) => [
        { path: ["spaces", space, "settings"], settings: declaration.settings },
        ...Object.entries(declaration.agents).map(([name, owned]) => ({
          path: ["spaces", space, "agents", name, "settings"],
          settings: owned.settings,
        })),
      ]),
    ].flatMap((owner) => {
      const aliases = owner.settings.references.map((reference) => reference.alias)
      return aliases.flatMap((alias, index) =>
        aliases.indexOf(alias) === index
          ? []
          : [
              {
                path: [...owner.path, "references", index, "alias"],
                issue: `Two references use the alias ${alias}.`,
              },
            ],
      )
    }),
    ...spaces.flatMap(([space, declaration]) => {
      const agents = new Set([...Object.keys(declaration.agents), ...declaration.uses.agents])
      return [
        ...Object.entries(declaration.schedules).map(([name, schedule]) => ({
          kind: "schedules" as const,
          name,
          agent: schedule.agent,
        })),
        ...Object.entries(declaration.webhooks).map(([name, webhook]) => ({
          kind: "webhooks" as const,
          name,
          agent: webhook.agent,
        })),
        ...Object.entries(declaration.channels).map(([name, channel]) => ({
          kind: "channels" as const,
          name,
          agent: channel.agent,
        })),
      ].flatMap((runner) => {
        const path = ["spaces", space, runner.kind, runner.name, "agent"]
        if (!runner.agent) return []
        if (!agents.has(runner.agent))
          return [
            {
              path,
              issue: `${runners[runner.kind]} "${runner.name}" in space "${space}" runs on agent "${runner.agent}", which is not in the space.`,
            },
          ]
        return subagents.has(runner.agent)
          ? [
              {
                path,
                issue: `Agent "${runner.agent}" is a subagent, so it cannot run a ${runners[runner.kind].toLowerCase()}. Pick another agent.`,
              },
            ]
          : []
      })
    }),
    ...spaces.flatMap(([space, declaration]) => {
      const agents = new Set(["ren", ...Object.keys(declaration.agents), ...declaration.uses.agents])
      return (declaration.factory?.agents ?? []).flatMap((entry, index) => {
        const path = ["spaces", space, "factory", "agents", index, "agent"]
        if (!agents.has(entry.agent))
          return [
            {
              path,
              issue: `The factory of space "${space}" names agent "${entry.agent}", which is not in the space.`,
            },
          ]
        return subagents.has(entry.agent)
          ? [
              {
                path,
                issue: `Agent "${entry.agent}" is a subagent, so it cannot be in the factory. Pick another agent.`,
              },
            ]
          : []
      })
    }),
  ]
}

export interface Spec extends Schema.Schema.Type<typeof Spec> {}
export const Spec = Schema.Struct({
  org: OrganizationSettings.UpdateInput,
  memory: MemoryFiles,
  machines: Machines.pipe(Schema.withDecodingDefaultTypeKey(Effect.succeed({}))),
  spaces: Schema.Record(Primitive.Slug, SpaceDeclaration),
})
  .check(Schema.makeFilter((spec) => declarationIssues(spec.spaces, spec.machines, spec.org)))
  .annotate({ identifier: "Infra.Spec" })

export interface BoundHand extends Schema.Schema.Type<typeof BoundHand> {}
export const BoundHand = Schema.Struct({ device: Primitive.Name, owner: Auth.Email }).annotate({
  identifier: "Infra.BoundHand",
  description: "The `hand` of a space in deploy.yaml. It wins over the `hand` in space.yaml.",
})

export interface SpaceBindings extends Schema.Schema.Type<typeof SpaceBindings> {}
export const SpaceBindings = Schema.Struct({
  channels: Schema.Record(Primitive.Slug, Channel.Target).pipe(Schema.withDecodingDefaultTypeKey(Effect.succeed({}))),
  profiles: Schema.Record(Primitive.Slug, Schema.Array(AppProfile.Slug))
    .pipe(Schema.withDecodingDefaultTypeKey(Effect.succeed({})))
    .annotate({ description: "For each app, the slugs of its shared profiles that list this space." }),
  hand: Schema.optionalKey(BoundHand),
}).annotate({ identifier: "Infra.SpaceBindings" })

export interface ProfileDeclaration extends Schema.Schema.Type<typeof ProfileDeclaration> {}
export const ProfileDeclaration = Schema.Struct({
  name: Primitive.Name,
  allSpaces: Schema.optionalKey(
    Schema.Boolean.annotate({ description: "Share it with every space. Without it, the spaces that list it." }),
  ),
}).annotate({ identifier: "Infra.ProfileDeclaration", description: "A shared profile of an app." })

const Profiles = Schema.Record(Primitive.Slug, Schema.Record(AppProfile.Slug, ProfileDeclaration)).annotate({
  description:
    "For each app, its shared profiles by slug. Apply creates and changes them; it leaves a live profile that is not here as it is.",
})

export interface Bindings extends Schema.Schema.Type<typeof Bindings> {}
export const Bindings = Schema.Struct({
  organization: Schema.NonEmptyString.annotate({ description: "The slug of the organization." }),
  profiles: Profiles.pipe(Schema.withDecodingDefaultTypeKey(Effect.succeed({}))),
  spaces: Schema.Record(Primitive.Slug, SpaceBindings).pipe(Schema.withDecodingDefaultTypeKey(Effect.succeed({}))),
}).annotate({ identifier: "Infra.Bindings" })

export const bindingIssues = (spec: Spec, bindings: Bindings) => {
  const bound = Object.entries(bindings.spaces)
  return [
    ...bound
      .filter(([slug]) => !(slug in spec.spaces))
      .map(([slug]) => ({ path: ["spaces", slug], issue: `The folder declares no space "${slug}".` })),
    ...bound.flatMap(([slug, space]) => {
      const declaration = spec.spaces[slug]
      if (!declaration) return []
      return Object.entries(space.channels).flatMap(([name, target]) => {
        const path = ["spaces", slug, "channels", name]
        const declared = declaration.channels[name]
        if (!declared) return [{ path, issue: `spaces/${slug}/channels.yaml declares no channel "${name}".` }]
        const title = Channel.titles[declared.kind]
        return declared.kind === target.kind
          ? []
          : [{ path, issue: `Channel "${name}" is a ${title} channel, so bind it to a ${title} place.` }]
      })
    }),
    ...bound.flatMap(([slug, space]) =>
      Object.entries(space.profiles).flatMap(([app, slugs]) =>
        slugs.flatMap((profile, index) =>
          bindings.profiles[app]?.[profile]?.allSpaces
            ? [
                {
                  path: ["spaces", slug, "profiles", app, String(index)],
                  issue: `Profile ${profile} of ${app} is shared with every space. Remove it from this list.`,
                },
              ]
            : [],
        ),
      ),
    ),
    ...Object.entries(spec.spaces).flatMap(([slug, declaration]) =>
      Object.entries(declaration.channels)
        .filter(([name]) => !(name in (bindings.spaces[slug]?.channels ?? {})))
        .map(([name, declared]) => ({
          path: ["spaces", slug, "channels", name],
          issue: `Bind channel "${name}" to a ${Channel.titles[declared.kind]} place.`,
        })),
    ),
  ]
}

export const Kind = Schema.Literals([
  "organization",
  "machine",
  "space",
  "agent",
  "membership",
  "app",
  "schedule",
  "webhook",
  "channel",
  "profile",
  "memory",
]).annotate({
  identifier: "Infra.Kind",
})
export type Kind = typeof Kind.Type

export interface Value extends Schema.Schema.Type<typeof Value> {}
export const Value = Schema.Struct({
  field: Schema.String.annotate({ description: "The field, with dots for nested fields: settings.instructions." }),
  ren: Schema.optionalKey(Schema.String.annotate({ description: "The value in Ren. Without it, Ren has none." })),
  folder: Schema.optionalKey(
    Schema.String.annotate({ description: "The value in the folder. Without it, the folder has none." }),
  ),
}).annotate({ identifier: "Infra.Value", description: "A field that differs between Ren and the folder, as text." })

// oxlint-disable-next-line ren/no-comments -- A CLI that does not know a member fails to read the whole plan, so each member is here before Ren sends it.
export const Consequence = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("brainSwitches"),
    from: Schema.String,
    to: Schema.String,
    chats: Schema.Int,
    working: Schema.Int,
    withFiles: Schema.optionalKey(Schema.Int).annotate({
      description: "Chats with files on the brain’s machine. While there is one, apply does not start the switch.",
    }),
    archivedWithFiles: Schema.optionalKey(Schema.Int).annotate({
      description: "How many of the chats in `withFiles` are archived. `chats` does not count them.",
    }),
  }),
  Schema.Struct({ type: Schema.Literal("filesMove"), chats: Schema.Int, to: Schema.String }),
  Schema.Struct({
    type: Schema.Literal("machinesReplaced"),
    machines: Schema.Int,
    files: Schema.Literals(["deleted", "moved"]),
  }),
  Schema.Struct({ type: Schema.Literal("machinesUpdated"), machines: Schema.Int }),
]).annotate({
  identifier: "Infra.Consequence",
  description: "What apply does to chats and files, beyond the setting itself.",
})
export type Consequence = typeof Consequence.Type

export interface Change extends Schema.Schema.Type<typeof Change> {}
export const Change = Schema.Struct({
  action: Schema.Literals(["create", "update", "archive"]).annotate({
    description: "What apply does to make Ren match the folder.",
  }),
  status: Schema.optionalKey(
    Schema.Literals(["conflict", "changed", "new"]).annotate({
      description:
        "Without it, apply runs the change. conflict: changed in the folder and in Ren since the lock; apply runs it only with force. changed: changed in Ren only. new: in Ren and not in the lock. Apply skips changed and new, and pull writes them.",
    }),
  ),
  kind: Kind,
  path: Schema.String.annotate({
    description:
      "Where the folder declares it: org, machines/<name>, spaces/<slug>, spaces/<slug>/agents/<name>, spaces/<slug>/uses/agents/<name>, spaces/<slug>/apps/<slug>, spaces/<slug>/schedules/<slug>, spaces/<slug>/webhooks/<slug>, spaces/<slug>/channels/<slug>, memory/<file>, spaces/<slug>/memory/<file>, deploy.yaml/profiles/<app>/<profile> or deploy.yaml/spaces/<slug>/profiles/<app>/<profile>.",
  }),
  from: Schema.optionalKey(Schema.String.annotate({ description: "The path before a rename or a move." })),
  fields: Schema.Array(Schema.String).annotate({ description: "The fields that an update changes." }),
  values: Schema.optionalKey(Schema.Array(Value)),
  consequences: Schema.optionalKey(Schema.Array(Consequence)),
}).annotate({ identifier: "Infra.Change" })

export const losesFiles = (changes: ReadonlyArray<Pick<Change, "consequences">>) =>
  changes.some((change) =>
    change.consequences?.some((each) => each.type === "machinesReplaced" && each.files === "deleted"),
  )

export interface Problem extends Schema.Schema.Type<typeof Problem> {}
export const Problem = Schema.Struct({ path: Schema.String, message: Schema.String }).annotate({
  identifier: "Infra.Problem",
})

export interface Lock extends Schema.Schema.Type<typeof Lock> {}
export const Lock = Schema.Struct({
  organization: Bindings.fields.organization,
  resources: Schema.Record(Schema.String, Schema.String).annotate({
    description: "For each resource path, the version that the folder last saw.",
  }),
}).annotate({
  identifier: "Infra.Lock",
  description: "The ren.lock file. Pull and apply write it; plan, apply and pull read it.",
})

export interface PlanInput extends Schema.Schema.Type<typeof PlanInput> {}
export const PlanInput = Schema.Struct({
  spec: Spec,
  bindings: Bindings,
  lock: Schema.optional(Lock.annotate({ description: "Without it, the folder has not pulled yet." })),
}).annotate({ identifier: "Infra.PlanInput" })

export interface Plan extends Schema.Schema.Type<typeof Plan> {}
export const Plan = Schema.Struct({
  changes: Schema.Array(Change),
  problems: Schema.Array(Problem).annotate({ description: "A plan with problems cannot be applied." }),
  digest: Schema.String.annotate({ description: "Apply refuses the plan when the digest has changed." }),
  lock: Lock.annotate({ description: "The lock with the version of each resource that the folder and Ren agree on." }),
}).annotate({ identifier: "Infra.Plan" })

export interface ApplyInput extends Schema.Schema.Type<typeof ApplyInput> {}
export const ApplyInput = Schema.Struct({
  ...PlanInput.fields,
  digest: Schema.String,
  force: Schema.optional(Schema.Boolean.annotate({ description: "Apply the folder over each conflict." })),
}).annotate({
  identifier: "Infra.ApplyInput",
})

export interface Applied extends Schema.Schema.Type<typeof Applied> {}
export const Applied = Schema.Struct({ changes: Schema.Array(Change), lock: Lock }).annotate({
  identifier: "Infra.Applied",
})

export interface PullInput extends Schema.Schema.Type<typeof PullInput> {}
export const PullInput = Schema.Struct({
  spec: Schema.optional(Spec.annotate({ description: "Without it, the folder is empty." })),
  bindings: Schema.optional(Bindings),
  lock: Schema.optional(Lock),
}).annotate({ identifier: "Infra.PullInput" })

export interface PulledApp extends Schema.Schema.Type<typeof PulledApp> {}
export const PulledApp = Schema.Struct({
  ...Struct.pick(App.Info.fields, ["name", "description", "requiredCredentials", "mcps", "webhooks", "dependsOn"]),
  skills: App.Skills,
  icon: Schema.optionalKey(Schema.String),
  environment: App.Definition.fields.environment,
}).annotate({ identifier: "Infra.PulledApp", description: "An App.Declaration, as the live app has it." })

export interface PulledSchedule extends Schema.Schema.Type<typeof PulledSchedule> {}
export const PulledSchedule = Schema.Struct({
  ...Schedule.Declaration.fields,
  cron: Schema.String,
  timeZone: Schema.String,
}).annotate({ identifier: "Infra.PulledSchedule", description: "A Schedule.Declaration, as the live schedule has it." })

export interface PulledSpace extends Schema.Schema.Type<typeof PulledSpace> {}
export const PulledSpace = Schema.Struct({
  ...Struct.omit(Space.CreateInput.fields, ["slug"]),
  ...Runtime,
  settings: Settings.Info,
  factory: Schema.optionalKey(FactoryDeclaration),
  agents: Schema.Record(Agent.Name, Agent.Declaration),
  apps: Schema.Record(Primitive.Slug, PulledApp),
  schedules: Schema.Record(Primitive.Slug, PulledSchedule),
  webhooks: Schema.Record(Primitive.Slug, Webhook.Declaration),
  channels: Schema.Record(Primitive.Slug, Channel.Declaration),
  memory: PulledMemory,
  uses: Uses,
}).annotate({ identifier: "Infra.PulledSpace" })

export interface PulledBindings extends Schema.Schema.Type<typeof PulledBindings> {}
export const PulledBindings = Schema.Struct({
  channels: SpaceBindings.fields.channels,
  profiles: SpaceBindings.fields.profiles,
  hand: SpaceBindings.fields.hand,
}).annotate({ identifier: "Infra.PulledBindings" })

export interface Pulled extends Schema.Schema.Type<typeof Pulled> {}
export const Pulled = Schema.Struct({
  bindings: Schema.Struct({
    organization: Bindings.fields.organization,
    profiles: Profiles,
    spaces: Schema.Record(Primitive.Slug, PulledBindings),
  }),
  spec: Schema.Struct({
    org: Schema.Struct({ settings: Settings.Info }),
    memory: PulledMemory,
    machines: Machines,
    spaces: Schema.Record(Primitive.Slug, PulledSpace),
  }),
  lock: Lock.annotate({ description: "The lock for the folder once pull writes it." }),
  write: Schema.Array(Schema.String).annotate({ description: "The resources that changed only in Ren: write them." }),
  remove: Schema.Array(Schema.String).annotate({
    description: "The resources that Ren archived and the folder did not change: remove them.",
  }),
  conflicts: Schema.Array(Change).annotate({
    description: "The resources that changed in the folder and in Ren. With any, pull writes nothing.",
  }),
}).annotate({
  identifier: "Infra.Pulled",
  description:
    "The part of the organization that a folder manages today: organization settings and memory, machines, shared spaces with their runtime, agents, apps, schedules, channels and memory, the organization’s shared profiles, and the channel and profile bindings of each space.",
})

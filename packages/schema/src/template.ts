export * as Template from "./template.js"

import { Effect, Schema, Struct } from "effect"
import { Agent } from "./agent.js"
import { AppListing } from "./app-listing.js"
import { Channel } from "./channel.js"
import { Infra } from "./infra.js"
import { Memory } from "./memory.js"
import { Primitive } from "./primitive.js"
import { Task } from "./task.js"

export const appSuffixLength = 6

const githubTriggers = new Set(Object.values(Channel.githubTriggers).map((trigger) => trigger.id))

export interface Fragment extends Schema.Schema.Type<typeof Fragment> {}
export const Fragment = Infra.SpaceDeclaration.mapFields((fields) => ({
  ...Struct.omit(fields, ["renamedFrom", "brainScope", "brain", "hand"]),
  name: Schema.optionalKey(fields.name),
  memory: Schema.Record(Memory.SafePath, Schema.String)
    .annotate({
      description:
        "Files the install adds to the space’s memory, also in a space that has memory. Ren keeps a file that is there. Put them in a folder, such as <template>/memory.md, so they never meet another template’s files.",
    })
    .pipe(Schema.withDecodingDefaultTypeKey(Effect.succeed({}))),
}))
  .check(
    Schema.makeFilter((space) => {
      if (
        space.uses.apps?.includes("github") ||
        Object.hasOwn(space.apps, "github") ||
        Object.values(space.webhooks).some((hook) => "app" in hook && hook.app === "github")
      )
        return "Use the GitHub channel for repository access and events."
      return true
    }),
    Schema.makeFilter((space) => {
      if (space.uses.agents.length) return "A template cannot use agents of other spaces."
      const apps = Object.entries(space.apps)
      if (
        apps.some(
          ([, app]) =>
            Boolean(app.environment) ||
            app.requiredCredentials.length ||
            app.dependsOn.length ||
            Object.keys(app.mcps).length ||
            Object.keys(app.webhooks).length ||
            !Object.keys(app.skills).length ||
            Object.values(app.skills).some((skill) => skill.type !== "content" || skill.requiredCredentials.length),
        )
      )
        return "A template app holds only skills written in the template."
      if (apps.some(([slug]) => slug.length > Primitive.maximumSlugLength - appSuffixLength - 1))
        return `Use ${Primitive.maximumSlugLength - appSuffixLength - 1} characters or fewer for a template app slug.`
      if (apps.some(([slug]) => space.uses.apps?.includes(slug)))
        return "A template app cannot have the slug of a registry app it uses."
      if (Object.values(space.agents).some((agent) => Boolean(agent.renamedFrom)))
        return "A template cannot rename an agent."
      if (space.factory?.agents.some((entry) => !entry.to)) return "Declare the handoff routes for every factory agent."
      if (Object.values(space.schedules).some((schedule) => schedule.enabled))
        return "A template must install schedules paused."
      if (Object.values(space.webhooks).some((hook) => hook.mode !== "listening"))
        return "A template webhook must start in listening mode."
      if (
        Object.values(space.channels).some((channel) =>
          Object.keys(channel.triggers ?? {}).some((event) => channel.kind !== "github" || !githubTriggers.has(event)),
        )
      )
        return "Unsupported channel trigger."
      return Infra.declarationIssues({ template: { ...space, name: space.name ?? "Template" } }, {}).map(
        ({ path, issue }) => ({
          path: path.slice(2),
          issue,
        }),
      )
    }),
  )
  .annotate({ identifier: "Template.Fragment" })

export interface Listing extends Schema.Schema.Type<typeof Listing> {}
export const Listing = Schema.Struct({
  ...Struct.pick(AppListing.Input.fields, ["body", "categories", "examplePrompts"]),
  worksWith: Schema.optionalKey(
    Schema.Record(Primitive.Slug, Primitive.Name).annotate({
      description:
        "Optional apps and channels by slug and display name. Listing them does not request access or install them.",
    }),
  ),
  image: Schema.optionalKey(
    Schema.String.check(Schema.isPattern(/^https:\/\/\S+$/u, { message: "Use an https URL." })).annotate({
      description: "The template’s cover art, shown on its catalog card and its page.",
    }),
  ),
}).annotate({ identifier: "Template.Listing" })

export interface OnboardingTask extends Schema.Schema.Type<typeof OnboardingTask> {}
export const OnboardingTask = Schema.Struct({
  title: Task.Title,
  agent: Agent.Name.annotate({ description: "The template agent that runs the task." }),
  description: Schema.NonEmptyString.annotate({
    description: "What the agent asks the person, the choices it offers, and how it applies the answer.",
  }),
}).annotate({
  identifier: "Template.OnboardingTask",
  description: "A task that the install creates for an agent. The agent runs it in its first chat.",
})

export interface Entry extends Schema.Schema.Type<typeof Entry> {}
export const Entry = Schema.Struct({
  kind: Schema.Literal("space")
    .annotate({ description: "What the template installs. A space template adds resources to a space." })
    .pipe(Schema.withDecodingDefaultTypeKey(Effect.succeed("space"))),
  slug: Primitive.Slug,
  name: Primitive.Name,
  description: Schema.NonEmptyString,
  publisher: Schema.Literal("ren"),
  fragment: Fragment,
  listing: Listing,
  onboarding: Schema.Record(Primitive.Slug, OnboardingTask)
    .annotate({ description: "Onboarding tasks by slug, in the order the agent runs them." })
    .pipe(Schema.withDecodingDefaultTypeKey(Effect.succeed({}))),
})
  .check(
    Schema.makeFilter((entry) =>
      Object.entries(entry.onboarding)
        .filter(([, task]) => !Object.hasOwn(entry.fragment.agents, task.agent))
        .map(([slug, task]) => ({
          path: ["onboarding", slug, "agent"],
          issue: `The template declares no agent "${task.agent}".`,
        })),
    ),
  )
  .annotate({ identifier: "Template.Entry" })

export interface Summary extends Schema.Schema.Type<typeof Summary> {}
export const Summary = Schema.Struct(Struct.omit(Entry.fields, ["fragment"])).annotate({
  identifier: "Template.Summary",
})

export interface UsedApp extends Schema.Schema.Type<typeof UsedApp> {}
export const UsedApp = Schema.Struct({
  slug: Schema.String,
  name: Schema.String,
  icon: Schema.NullOr(Schema.String),
  access: Schema.Literals(["credits", "none", "sign-in"]).annotate({
    description:
      "`credits`: Ren runs it on Ren credits. `none`: it needs no account. `sign-in`: the person connects their own account.",
  }),
}).annotate({ identifier: "Template.UsedApp", description: "A registry app that a template uses." })

export interface Detail extends Schema.Schema.Type<typeof Detail> {}
export const Detail = Schema.Struct({
  ...Summary.fields,
  fragment: Schema.JsonObject,
  apps: Schema.Array(UsedApp).annotate({
    description: "Listed registry apps used by the template or named in worksWith, in order without duplicates.",
  }),
}).annotate({
  identifier: "Template.Detail",
})

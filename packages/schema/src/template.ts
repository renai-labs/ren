export * as Template from "./template.js"

import { Effect, Schema, Struct } from "effect"
import { AppListing } from "./app-listing.js"
import { Infra } from "./infra.js"
import { Primitive } from "./primitive.js"
import { Schedule } from "./schedule.js"

export const appSuffixLength = 6

export interface Fragment extends Schema.Schema.Type<typeof Fragment> {}
export const Fragment = Infra.SpaceDeclaration.mapFields((fields) => ({
  ...Struct.omit(fields, ["renamedFrom", "brainScope", "brain", "hand"]),
  name: Schema.optionalKey(fields.name),
}))
  .check(
    Schema.makeFilter((space) => {
      if (space.uses.agents.length) return "A template cannot use agents of other spaces."
      const apps = Object.entries(space.apps)
      if (
        apps.some(
          ([, app]) =>
            app.environment !== undefined ||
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
      if (Object.values(space.agents).some((agent) => agent.renamedFrom !== undefined))
        return "A template cannot rename an agent."
      if (space.factory?.agents.some((entry) => entry.to === undefined))
        return "Declare the handoff routes for every factory agent."
      if (Object.values(space.schedules).some((schedule) => schedule.enabled))
        return "A template must install schedules paused."
      if (Object.values(space.webhooks).some((hook) => hook.mode !== "listening"))
        return "A template webhook must start in listening mode."
      if (
        Object.values(space.channels).some((channel) =>
          Object.keys(channel.triggers ?? {}).some(
            (event) => channel.kind !== "github" || event !== "pull_request_ready",
          ),
        )
      )
        return "Unsupported channel trigger."
      return Infra.declarationIssues({ template: { ...space, name: space.name ?? "Template" } }, {}).map((issue) => ({
        ...issue,
        path: issue.path.slice(2),
      }))
    }),
  )
  .annotate({ identifier: "Template.Fragment" })

const question = { label: Schema.NonEmptyString }
const target = <K extends string>(kind: K) => Schema.Struct({ kind: Schema.Literal(kind), resource: Primitive.Slug })
const options = <S extends Schema.Constraint>(value: S) =>
  Schema.Record(Primitive.Slug, Schema.Struct({ label: Schema.NonEmptyString, value })).check(Schema.isMinProperties(1))
const Setting = Schema.Union([
  Schema.Struct({
    ...question,
    type: Schema.Literal("choice"),
    target: target("schedule.cron"),
    options: options(Schema.NonEmptyString),
  }),
  Schema.Struct({
    ...question,
    type: Schema.Literal("choice"),
    target: target("channel.triggers"),
    options: options(Schema.Array(Schema.NonEmptyString).check(Schema.isUnique())),
  }),
  Schema.Struct({ ...question, type: Schema.Literal("timezone"), target: target("schedule.timeZone") }),
  Schema.Struct({
    ...question,
    type: Schema.Literal("choice"),
    target: target("agent.preference"),
    default: Primitive.Slug,
    options: options(Schema.NonEmptyString),
  }),
])

export interface Listing extends Schema.Schema.Type<typeof Listing> {}
export const Listing = Schema.Struct({
  ...Struct.pick(AppListing.Input.fields, ["body", "categories", "examplePrompts"]),
  setup: Schema.optionalKey(Schema.Record(Primitive.Slug, Setting)),
}).annotate({ identifier: "Template.Listing" })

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
})
  .check(
    Schema.makeFilter((entry) => {
      const used = new Set<string>()
      return Object.entries(entry.listing.setup ?? {}).flatMap(([key, setting]) => {
        const resource = setting.target.resource
        const kind = setting.target.kind
        const path = ["listing", "setup", key]
        const field = `${kind}/${resource}`
        if (kind !== "agent.preference" && used.has(field))
          return [{ path, issue: "Two questions configure the same field." }]
        used.add(field)
        if (kind === "agent.preference") {
          return Object.hasOwn(entry.fragment.agents, resource) &&
            "default" in setting &&
            Object.hasOwn(setting.options, setting.default)
            ? []
            : [{ path, issue: "A preference needs a declared agent and a listed default option." }]
        }
        if (kind === "channel.triggers" && setting.type === "choice") {
          const channel = entry.fragment.channels[resource]
          if (!channel) return [{ path, issue: "The template does not declare this channel." }]
          const declared = Object.keys(channel.triggers ?? {})
          const values = Object.values(setting.options).map((option) => option.value)
          if (values.some((value) => !Array.isArray(value) || value.some((trigger) => !declared.includes(trigger))))
            return [{ path, issue: "An option requests an undeclared trigger." }]
          return values.filter((value) => Array.isArray(value) && value.length === declared.length).length === 1
            ? []
            : [{ path, issue: "One option must match the declared triggers." }]
        }
        const schedule = entry.fragment.schedules[resource]
        if (!schedule) return [{ path, issue: "The template does not declare this schedule." }]
        if (kind === "schedule.cron" && setting.type === "choice") {
          const values = Object.values(setting.options).map((option) => option.value)
          if (!values.every(Schema.is(Schedule.Cron)))
            return [{ path, issue: "Each option must contain a valid cron expression." }]
          if (values.filter((value) => value === schedule.cron).length !== 1)
            return [{ path, issue: "One option must match the declared schedule." }]
        }
        return []
      })
    }),
  )
  .annotate({ identifier: "Template.Entry" })

export interface Batch extends Schema.Schema.Type<typeof Batch> {}
export const Batch = Schema.Struct({
  templates: Schema.Array(Entry).check(
    Schema.makeFilter(
      (entries) => new Set(entries.map((entry) => entry.slug)).size === entries.length || "Duplicate template slug.",
    ),
  ),
}).annotate({ identifier: "Template.Batch" })

export interface Summary extends Schema.Schema.Type<typeof Summary> {}
export const Summary = Schema.Struct(Struct.omit(Entry.fields, ["fragment"])).annotate({
  identifier: "Template.Summary",
})

export interface Detail extends Schema.Schema.Type<typeof Detail> {}
export const Detail = Schema.Struct({ ...Summary.fields, fragment: Schema.JsonObject }).annotate({
  identifier: "Template.Detail",
})

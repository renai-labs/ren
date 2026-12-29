export * as Selection from "./selection.js"

import { SessionModel } from "@ren/schema/session/model"
import { Schema, Struct } from "effect"
import { ModelChoice } from "./model-choice.js"

export interface Choice extends Schema.Schema.Type<typeof Choice> {}
export const Choice = Schema.Struct({
  model: SessionModel.Ref,
  effort: Schema.Literals(["chosen", "inherited"]).annotate({
    description: "Whether someone chose the model’s effort. An inherited one is read again each time it shows.",
  }),
})

export interface Pick extends Schema.Schema.Type<typeof Pick> {}
export const Pick = Schema.Struct({ agent: Schema.String, choice: Choice })

export interface Target {
  readonly agent: string
  readonly model: SessionModel.Ref
}

// oxlint-disable-next-line ren/no-comments -- What the composer of one chat holds, as OpenCode's does: the pick the server does not run yet, and the model each agent last had there. `awaiting` is the switch a sent message asked for, `ignored` an older one whose confirmation can still arrive, and `switched` the last model this client asked for.
export interface Entry {
  readonly pick?: Pick
  readonly choices: Readonly<Record<string, Choice>>
  readonly awaiting?: Target
  readonly ignored?: Target
  readonly switched?: SessionModel.Ref
}

export const empty: Entry = { choices: {} }

export interface Running {
  readonly agent?: string | undefined
  readonly model?: SessionModel.Ref | undefined
}

export interface Catalog {
  readonly models: ReadonlyArray<SessionModel.Choice>
  readonly agents: ReadonlyArray<{ readonly name: string; readonly model?: SessionModel.Ref | undefined }>
  readonly fallback?: SessionModel.Ref | undefined
  readonly efforts: Readonly<Record<string, string>>
}

export interface Shown {
  readonly agent: string
  readonly model: SessionModel.Ref | undefined
  readonly effort: Choice["effort"]
}

export interface Submission {
  readonly agent?: string
  readonly model?: SessionModel.Ref
}

export interface Selected {
  readonly kind: "agent" | "model"
  readonly running: Running
}

const isModel = (left: SessionModel.Ref, right: SessionModel.Ref | undefined) =>
  Boolean(right) && SessionModel.key(left) === SessionModel.key(right ?? left)

const same = (left: SessionModel.Ref, right: SessionModel.Ref | undefined) =>
  isModel(left, right) && left.variant === right?.variant

const named = (catalog: Catalog, model: SessionModel.Ref) => {
  const found = ModelChoice.find(catalog.models, model)
  return found ? ModelChoice.choose(found, model.variant) : model
}

const runs = (catalog: Catalog, left: SessionModel.Ref, right: SessionModel.Ref | undefined) =>
  Boolean(right) && same(named(catalog, left), named(catalog, right ?? left))

const ownModel = (catalog: Catalog, agent: string) => catalog.agents.find((each) => each.name === agent)?.model

const inherit = (catalog: Catalog, agent: string, model: SessionModel.Ref) => {
  const configured = [ownModel(catalog, agent), catalog.fallback].find((each) => each?.variant && isModel(each, model))
  const variant = catalog.efforts[SessionModel.key(model)] ?? configured?.variant
  return named(catalog, { ...Struct.pick(model, ["id", "providerID"]), ...(variant && { variant }) })
}

const resolved = (catalog: Catalog, agent: string, choice: Choice) =>
  choice.effort === "chosen" ? choice.model : inherit(catalog, agent, choice.model)

const isListed = (catalog: Catalog, model: SessionModel.Ref | undefined) =>
  Boolean(ModelChoice.find(catalog.models, model))

const defaultOf = (catalog: Catalog, agent: string) =>
  [ownModel(catalog, agent), catalog.fallback].find((each) => isListed(catalog, each)) ??
  catalog.models.at(0) ??
  catalog.fallback

const isOffered = (catalog: Catalog, pick: Pick) =>
  catalog.agents.length === 0 || catalog.agents.some((agent) => agent.name === pick.agent)

const offered = (catalog: Catalog, entry: Entry) =>
  entry.pick && isOffered(catalog, entry.pick) ? entry.pick : undefined

export const shown = (catalog: Catalog, entry: Entry, running: Running | undefined): Shown => {
  const pick = offered(catalog, entry)
  if (pick) return { agent: pick.agent, model: resolved(catalog, pick.agent, pick.choice), effort: pick.choice.effort }
  const agent = running?.agent ?? catalog.agents.at(0)?.name ?? "ren"
  if (running?.model) return { agent, model: named(catalog, running.model), effort: "chosen" }
  const model = defaultOf(catalog, agent)
  return { agent, model: model && inherit(catalog, agent, model), effort: "inherited" }
}

const release = (entry: Entry): Entry => Struct.omit(entry, ["pick", "awaiting", "ignored"])

// oxlint-disable-next-line ren/no-comments -- An open chat keeps the effort it shows, whatever is saved for the model later; a new chat goes on inheriting until someone chooses one, and remembers each model picked for an agent.
const commit = (
  catalog: Catalog,
  entry: Entry,
  running: Running | undefined,
  next: { readonly pick: Pick; readonly remembers: boolean },
): Entry => {
  const agent = next.pick.agent
  const model = resolved(catalog, agent, next.pick.choice)
  if (!running)
    return {
      ...entry,
      pick: next.pick,
      ...(next.remembers && {
        choices: {
          ...entry.choices,
          [agent]: { model: Struct.pick(model, ["id", "providerID"]), effort: "inherited" },
        },
      }),
    }
  const isRunning =
    running.agent === agent &&
    runs(catalog, model, running.model) &&
    (!entry.switched || runs(catalog, entry.switched, model))
  if (isRunning) return release(entry)
  const ignored = entry.awaiting ?? entry.ignored
  return {
    ...release(entry),
    pick: { agent, choice: { model, effort: "chosen" } },
    ...(ignored && { ignored }),
  }
}

export const pickAgent = (catalog: Catalog, entry: Entry, running: Running | undefined, agent: string): Entry => {
  const current = shown(catalog, entry, running)
  if (current.agent === agent) return entry
  const choices =
    running && current.model
      ? { ...entry.choices, [current.agent]: { model: current.model, effort: "chosen" as const } }
      : entry.choices
  const model = defaultOf(catalog, agent) ?? current.model
  const choice = choices[agent] ?? (model && { model, effort: "inherited" as const })
  if (!choice) return entry
  return commit(catalog, { ...entry, choices }, running, { pick: { agent, choice }, remembers: false })
}

export const pickModel = (
  catalog: Catalog,
  entry: Entry,
  running: Running | undefined,
  model: SessionModel.Ref,
  effort?: string,
): Entry => {
  const current = shown(catalog, entry, running)
  const bare = Struct.pick(model, ["id", "providerID"])
  const kept = current.model && isModel(current.model, model) ? current.model : undefined
  const inherited: Choice = kept ? { model: kept, effort: current.effort } : { model: bare, effort: "inherited" }
  const choice: Choice = effort ? { model: { ...bare, variant: effort }, effort: "chosen" } : inherited
  return commit(catalog, entry, running, { pick: { agent: current.agent, choice }, remembers: true })
}

export const pickEffort = (catalog: Catalog, entry: Entry, running: Running | undefined, effort: string): Entry => {
  const model = shown(catalog, entry, running).model
  return model ? pickModel(catalog, entry, running, model, effort) : entry
}

// oxlint-disable-next-line ren/no-comments -- What a message asks the server to switch to before it is sent. A new agent always names its model, because switching an agent does not move the chat's model.
export const submission = (
  catalog: Catalog,
  entry: Entry,
  running: Running | undefined,
  options: { readonly reverted: boolean },
): Submission => {
  const current = shown(catalog, entry, running)
  if (!running) return { agent: current.agent, ...(current.model && { model: current.model }) }
  const hasPick = Boolean(offered(catalog, entry))
  const wanted = hasPick ? current.model : (entry.switched ?? running.model)
  if (!wanted) return {}
  const model = named(catalog, wanted)
  const agent = hasPick && current.agent !== running.agent ? { agent: current.agent } : {}
  const isRunning = [running.model, entry.switched ?? running.model].every((each) => runs(catalog, model, each))
  return isRunning && !agent.agent && !options.reverted ? {} : { ...agent, model }
}

const isHeld = (pick: Pick, sent: Submission) =>
  (sent.agent ?? pick.agent) === pick.agent &&
  (!sent.model ||
    (pick.choice.effort === "chosen" ? same(sent.model, pick.choice.model) : isModel(sent.model, pick.choice.model)))

export const track = (entry: Entry, sent: Submission): Entry => {
  if (!sent.agent && !sent.model) return entry
  const next: Entry = { ...entry, ...(sent.model && { switched: sent.model }) }
  if (!entry.pick || !isHeld(entry.pick, sent)) return next
  const ignored = entry.awaiting ?? entry.ignored
  return {
    ...next,
    awaiting: { agent: sent.agent ?? entry.pick.agent, model: sent.model ?? entry.pick.choice.model },
    ...(ignored && { ignored }),
  }
}

const reached = (target: Target, running: Running) =>
  target.agent === running.agent && same(target.model, running.model)

const reachedHalf = (target: Target, event: Selected) =>
  event.kind === "agent" ? target.agent === event.running.agent : same(target.model, event.running.model)

// oxlint-disable-next-line ren/no-comments -- The server changed the chat's agent or model. One half of this client's own switch, or the late confirmation of an older one, leaves the pick; the whole switch, or anyone else's, ends it, and the composer follows the server.
export const reconcile = (entry: Entry, event: Selected): Entry => {
  const current = event.kind === "model" && entry.switched ? Struct.omit(entry, ["switched"]) : entry
  if (!current.pick) return current
  const target = current.awaiting
  if (target && reached(target, event.running)) return release(current)
  const expected = [target, current.ignored].some((each) => each && reachedHalf(each, event))
  return expected ? current : release(current)
}

export const hydrated = (entry: Entry, running: Running): Entry =>
  entry.pick && reached({ agent: entry.pick.agent, model: entry.pick.choice.model }, running) ? release(entry) : entry

export const accepted = (entry: Entry, held: Pick | undefined, running: Running): Entry =>
  held && entry.pick === held && entry.awaiting && reached(entry.awaiting, running) ? release(entry) : entry

export const cancelled = (entry: Entry, held: Pick | undefined): Entry =>
  held && entry.pick === held && entry.awaiting
    ? { ...Struct.omit(entry, ["awaiting"]), ignored: entry.awaiting }
    : entry

export const promote = (catalog: Catalog, entry: Entry): Entry => {
  const current = shown(catalog, entry, undefined)
  return {
    choices: entry.choices,
    ...(current.model && { pick: { agent: current.agent, choice: { model: current.model, effort: "chosen" } } }),
  }
}

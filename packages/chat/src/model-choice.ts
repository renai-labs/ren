export * as ModelChoice from "./model-choice.js"

import { SessionModel } from "@ren/schema/session/model"

type Choice = SessionModel.Choice

// oxlint-disable-next-line ren/no-comments -- D5: a provider's name comes from the brain's list (`providerName`), never from a table here.
export const providerName = (providerID: string, models: ReadonlyArray<Pick<Choice, "providerID" | "providerName">>) =>
  models.find((model) => model.providerID === providerID && model.providerName)?.providerName ??
  providerID.charAt(0).toUpperCase() + providerID.slice(1)

// oxlint-disable-next-line ren/no-comments -- The provider that makes a model: for one of Ren's models, the provider its id starts with.
export const vendorOf = (model: Pick<Choice, "providerID" | "id">) =>
  model.providerID === "ren" ? (model.id.split("/").at(0) ?? model.providerID) : model.providerID

const effortOrder = ["none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra"]

const effortRank = (id: string) => {
  const index = effortOrder.indexOf(id)
  return index === -1 ? effortOrder.length : index
}

export const effortLabel = (id: string) => (id === "xhigh" ? "Extra high" : id.charAt(0).toUpperCase() + id.slice(1))

export const efforts = (model: Choice) =>
  model.variants.map((each) => each.id).toSorted((a, b) => effortRank(a) - effortRank(b))

// oxlint-disable-next-line ren/no-comments -- Providers N6: the effort a model starts at: the one asked for, else the vendor's default, else medium, else the lowest.
export const defaultEffort = (model: Choice, variant: string | undefined) => {
  const options = efforts(model)
  return [variant, model.defaultEffort, "medium"].find((each) => each && options.includes(each)) ?? options.at(0)
}

export const choose = (model: Choice, variant: string | undefined): SessionModel.Ref => {
  const chosen = defaultEffort(model, variant)
  return { id: model.id, providerID: model.providerID, ...(chosen && { variant: chosen }) }
}

export const find = (models: ReadonlyArray<Choice>, value: SessionModel.Ref | null | undefined) =>
  value ? models.find((model) => SessionModel.key(model) === SessionModel.key(value)) : undefined

// oxlint-disable-next-line ren/no-comments -- The first of `picks` the list has, at its effort; else the first listed model.
export const pick = (
  models: ReadonlyArray<Choice>,
  picks: ReadonlyArray<SessionModel.Ref | null | undefined>,
): SessionModel.Ref | undefined => {
  const found = picks.find((each) => find(models, each))
  const model = find(models, found) ?? models.at(0)
  return model && choose(model, found?.variant)
}

// oxlint-disable-next-line ren/no-comments -- Providers F5: the model a chat's composer shows: the person's pick, else the chat's own model, else the fallback, else the first listed. A chat whose model left the list keeps it until the person picks another; its turns stop with `model_unavailable`.
export const forChat = (
  models: ReadonlyArray<Choice>,
  input: {
    readonly picked: SessionModel.Ref | undefined
    readonly chat: SessionModel.Ref | undefined
    readonly fallback: SessionModel.Ref | null | undefined
  },
): SessionModel.Ref | undefined => {
  if (!input.picked && input.chat && models.length > 0 && !find(models, input.chat)) return input.chat
  return pick(models, [input.picked, input.chat, input.fallback])
}

const dotless = (id: string) => id.replaceAll(".", "-").toLowerCase()

// oxlint-disable-next-line ren/no-comments -- Providers §9.4: Ren's listing of a model another provider serves: the vendor's id under Ren (`ren` + `anthropic/claude-opus-5.5` for Anthropic's `claude-opus-5-5`, `openai/gpt-oss-20b` for Groq's).
export const renCounterpart = (models: ReadonlyArray<Choice>, value: SessionModel.Ref | undefined) => {
  if (!value || value.providerID === "ren") return
  const ids = new Set([value.id, `${value.providerID}/${value.id}`].map(dotless))
  return models.find((model) => model.providerID === "ren" && ids.has(dotless(model.id)))
}

// oxlint-disable-next-line ren/no-comments -- What a model chip shows: the listed model, else a stand-in named by its id and marked as not listed.
export const chip = (models: ReadonlyArray<Choice>, value: SessionModel.Ref | undefined) => {
  if (!value) return
  const listed = find(models, value)
  return {
    model: listed ?? { id: value.id, providerID: value.providerID, name: value.id, variants: [] },
    listed: Boolean(listed),
  }
}

const versionOf = (name: string) => Number.parseFloat(/(\d+(?:\.\d+)?)/u.exec(name)?.at(1) ?? "0")

const newest = (models: ReadonlyArray<Choice>, pattern: RegExp) =>
  models
    .filter((model) => pattern.test(model.name))
    .reduce<Choice | undefined>(
      (best, model) => (!best || versionOf(model.name) > versionOf(best.name) ? model : best),
      undefined,
    )

export interface Featured {
  readonly label: string
  readonly hint: string
  readonly effort: string
  readonly model: Choice
}

export const featured = (models: ReadonlyArray<Choice>): ReadonlyArray<Featured> =>
  [
    {
      label: "Recommended",
      hint: "Best balance of speed and quality",
      effort: "medium",
      model: newest(models, /gpt.*sol/iu) ?? newest(models, /sonnet/iu),
    },
    {
      label: "Smartest",
      hint: "Most capable for hard problems",
      effort: "xhigh",
      model: newest(models, /opus/iu) ?? newest(models, /gpt.*astra/iu),
    },
    {
      label: "Fastest",
      hint: "Quick answers for simple work",
      effort: "low",
      model: newest(models, /haiku/iu) ?? newest(models, /gpt.*luna/iu),
    },
  ].flatMap((each) => (each.model ? [{ ...each, model: each.model }] : []))

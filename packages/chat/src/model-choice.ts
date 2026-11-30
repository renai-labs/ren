export * as ModelChoice from "./model-choice.js"

import { SessionModel } from "@ren/schema/session/model"

type Choice = SessionModel.Choice

export const providerName = (providerID: string, models: ReadonlyArray<Pick<Choice, "providerID" | "providerName">>) =>
  models.find((model) => model.providerID === providerID && model.providerName)?.providerName ??
  providerID.charAt(0).toUpperCase() + providerID.slice(1)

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

export const pick = (
  models: ReadonlyArray<Choice>,
  picks: ReadonlyArray<SessionModel.Ref | null | undefined>,
): SessionModel.Ref | undefined => {
  const found = picks.find((each) => find(models, each))
  const model = find(models, found) ?? models.at(0)
  return model && choose(model, found?.variant)
}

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

export const renCounterpart = (models: ReadonlyArray<Choice>, value: SessionModel.Ref | undefined) => {
  if (!value || value.providerID === "ren") return
  const ids = new Set([value.id, `${value.providerID}/${value.id}`].map(dotless))
  return models.find((model) => model.providerID === "ren" && ids.has(dotless(model.id)))
}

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

import type { RenInferenceConnection } from "@ren/client"
import { Session } from "@ren/schema/session"
import type { SessionModel } from "@ren/schema/session/model"
import { errorMessage } from "./errors.js"
import { RouterContext } from "./router-context.js"

export const modelsProbe = Session.ID.make("ses_models")

// oxlint-disable-next-line ren/no-comments -- The server lists models by space and ignores the chat, so every chat of a space shares one cached list.
export function useModels(spaceId?: string) {
  const models = RouterContext.useRead((api) => api.chat.models, { id: modelsProbe, ...(spaceId && { spaceId }) })
  return {
    models: models.data?.models ?? [],
    fallback: models.data?.default,
    loading: models.isPending,
    error: models.isError ? models.refetch : undefined,
  }
}

export const paidByRen = (model: SessionModel.Choice) =>
  !model.free && (model.id.startsWith("ren/") || (model.providerID === "ren" && !model.id.startsWith("seat/")))

export const subscription = (model: SessionModel.Choice) =>
  model.method === "subscription" || model.id.startsWith("seat/")

function options(
  models: readonly SessionModel.Choice[],
  connections: readonly RenInferenceConnection[] | undefined,
  balance = 0,
) {
  const connected = connections?.filter((item) => item.availability === "ready")
  const listed = models.filter((model) => {
    if (!connections || !subscription(model)) return true
    return connected?.some((item) => {
      const prefix = `seat/${item.providerId ?? item.providerName.toLowerCase()}/`
      return model.providerID === (item.providerId ?? item.providerName.toLowerCase()) || model.id.startsWith(prefix)
    })
  })
  const disabled = (model: SessionModel.Choice) => paidByRen(model) && balance <= 0
  const available = listed.filter((item) => !disabled(item))
  return {
    listed,
    disabled,
    available,
    subscribed: connections ? connections.length > 0 : models.some(subscription),
  }
}

export function useModelAccess(models: readonly SessionModel.Choice[]) {
  const paid = models.some(paidByRen)
  const needed = paid || models.some(subscription)
  const subscriptions = RouterContext.useRead((api) => api["ren-inference"].connection.list, undefined, {
    enabled: needed,
    retry: false,
    staleTime: 5_000,
  })
  const billing = RouterContext.useRead((api) => api.billing.get, undefined, {
    enabled: paid,
    retry: false,
    staleTime: 5_000,
  })
  const read = (plans: typeof subscriptions, credits: typeof billing) => {
    const standalone = plans.isError && errorMessage(plans.error) === "The Ren Inference Service is not configured."
    const failed = (needed && plans.isError && !standalone) || (paid && credits.isError)
    const connections = plans.isSuccess ? plans.data : []
    return {
      ...options(models, standalone ? undefined : connections, failed ? undefined : credits.data?.availableMicroUsd),
      failed,
    }
  }
  const current = read(subscriptions, billing)
  const checkPlans = needed && subscriptions.isStale && (!subscriptions.isError || current.failed)
  const checkCredits = paid && billing.isStale
  return {
    ...current,
    loading: subscriptions.isLoading || billing.isLoading,
    refresh: async (model?: SessionModel.Choice) => {
      const creditsNeeded = !model || paidByRen(model)
      if (!creditsNeeded && !subscription(model)) return current
      if (!checkPlans && !(checkCredits && creditsNeeded)) return current
      const [plans, credits] = await Promise.all([
        checkPlans ? subscriptions.refetch({ cancelRefetch: false }) : subscriptions,
        checkCredits && creditsNeeded ? billing.refetch({ cancelRefetch: false }) : billing,
      ])
      return read(plans, credits)
    },
  }
}

export * as TurnProblems from "./turn-problems.js"

import type { SessionError } from "@ren/schema/session/error"
import type { SessionMessage } from "@ren/schema/session/message"
import type { SessionModel } from "@ren/schema/session/model"
import { DateTime } from "effect"

export type Action = "try" | "continue" | "model" | "ren" | "billing" | "providers" | "new" | "stop"

export interface Handlers {
  readonly onTryAgain?: (() => void) | undefined
  readonly onContinue?: (() => void) | undefined
  readonly onChangeModel?: (() => void) | undefined
  // oxlint-disable-next-line ren/no-comments -- Picks Ren's listing of the chat's model (`ModelChoice.renCounterpart`).
  readonly onUseRenModel?: (() => void) | undefined
  readonly onStop?: (() => void) | undefined
}

export interface Problem {
  readonly title: string
  readonly fix: string
  readonly actions: ReadonlyArray<Action>
}

export interface Retrying {
  readonly title: string
  readonly text: string
  readonly at: number
  readonly attempt: number
}

// oxlint-disable-next-line ren/no-comments -- Providers §5.3: a card's name comes from the chat's model list; an id the list does not name is shown capitalized.
const providerLabel = (id: string, names: ReadonlyMap<string, string> | undefined) =>
  names?.get(id) ?? id.charAt(0).toUpperCase() + id.slice(1)

interface Context {
  readonly resetsAt: string | undefined
  readonly timeZone: string | undefined
  readonly provider: string
  readonly model: string
  readonly midTurn: boolean
  readonly admin: boolean
  readonly onRen: boolean
  readonly renCredit: number
  readonly renModel: string | undefined
}

const clock = (timeZone: string | undefined) =>
  new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone })

const weekdayClock = (timeZone: string | undefined) =>
  new Intl.DateTimeFormat("en-GB", { weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone })

const nextReset = (input: Context) =>
  input.resetsAt ? weekdayClock(input.timeZone).format(new Date(input.resetsAt)).replace(",", "") : undefined

// oxlint-disable-next-line ren/no-comments -- The free cap resets at 00:00 UTC, shown in the person's time.
const freeReset = (input: Context) => clock(input.timeZone).format(Date.UTC(2026, 0, 1))

// oxlint-disable-next-line ren/no-comments -- A card that only an admin can act on: the admin goes to Providers, a member asks an admin.
const inProviders = (
  input: Context,
  title: string,
  fix: { readonly admin: string; readonly member: string },
): Problem => ({
  title,
  fix: input.admin ? fix.admin : fix.member,
  actions: input.admin ? ["providers", "model"] : ["model"],
})

// oxlint-disable-next-line ren/no-comments -- Providers §9.4: what a card about the organization's own provider offers: Ren's models while Ren credit is left (by name when Ren has the same model), else credits to an admin.
const renOffer = (input: Context): { readonly text: string; readonly actions: ReadonlyArray<Action> } | undefined => {
  if (input.onRen) return
  if (input.renCredit > 0) {
    const credit = `You have $${(input.renCredit / 1_000_000).toFixed(2)} of Ren credit.`
    return input.renModel
      ? { text: `${credit} Please use Ren / ${input.renModel} to keep going.`, actions: ["ren"] }
      : { text: `${credit} Please pick a Ren model to keep going.`, actions: [] }
  }
  if (input.admin) return { text: "Please add Ren credits to use Ren models instead.", actions: ["billing"] }
  return
}

const offeringRen = (input: Context, problem: Problem): Problem => {
  const offer = renOffer(input)
  if (!offer) return problem
  return {
    title: problem.title,
    fix: `${problem.fix} ${offer.text}`,
    actions: [...problem.actions.filter((action) => action !== "model"), ...offer.actions, "model"],
  }
}

const checkInProviders = (input: Context, title: string, what: "it" | "them", before = ""): Problem => ({
  title,
  fix: `${before}${input.admin ? `Please check ${what} in Providers.` : `Please ask an admin to check ${what} in Providers.`}`,
  actions: input.admin ? ["providers", "model"] : ["model"],
})

const tryAgain = (title: string): Problem => ({
  title,
  fix: "Please try again in a moment.",
  actions: ["try", "model"],
})

// oxlint-disable-next-line ren/no-comments -- Providers §9.4, D2: the error's code alone decides the card. Each names who must act: the organization's Ren credit (1), its provider's limit or credits (2), its provider connection (3), the provider (4), Ren's models (5), Ren itself (6), or the request (7).
const byCode: Readonly<Record<SessionError.Code, (input: Context) => Problem>> = {
  out_of_credits: (input) => {
    const title = input.midTurn ? "Your Ren credits ran out partway through." : "Your Ren credits have run out."
    if (input.admin)
      return input.midTurn
        ? { title, fix: "Please add credits, then hit Continue.", actions: ["continue", "billing", "model"] }
        : { title, fix: "Please add credits to keep using Ren models.", actions: ["billing", "model"] }
    return input.midTurn
      ? { title, fix: "Please ask an admin to add Ren credits, then hit Continue.", actions: ["continue", "model"] }
      : { title, fix: "Please ask an admin to add Ren credits.", actions: ["model"] }
  },
  free_limit: (input) => ({
    title: `Today’s 100 free requests are used. They reset at ${freeReset(input)}.`,
    fix: input.admin ? "Please add Ren credits to use paid Ren models now." : "Please pick another model for now.",
    actions: input.admin ? ["billing", "model"] : ["model"],
  }),
  subscription_limit: (input) => {
    const reset = nextReset(input)
    return offeringRen(
      input,
      checkInProviders(
        input,
        `Your ${input.provider} subscriptions that serve ${input.model} are at their limit.`,
        "them",
        reset ? `The next resets ${reset}. ` : "",
      ),
    )
  },
  provider_credits: (input) =>
    offeringRen(input, checkInProviders(input, `Your ${input.provider} account has run out of credits.`, "it")),
  usage_limit: (input) => {
    const reset = nextReset(input)
    return offeringRen(
      input,
      checkInProviders(
        input,
        `You’ve hit your ${input.provider} usage limit.`,
        "it",
        reset ? `It resets ${reset}. ` : "",
      ),
    )
  },
  plan_excluded: (input) =>
    offeringRen(input, {
      title: `${input.model} isn’t included in your ${input.provider} plan.`,
      fix: "Please pick another model.",
      actions: ["model"],
    }),
  provider_not_connected: (input) =>
    inProviders(input, `${input.provider} isn’t connected or is switched off.`, {
      admin: "Please check it in Providers, or pick another model.",
      member: "Please ask an admin to check it in Providers, or pick another model.",
    }),
  model_off: (input) =>
    inProviders(input, `${input.model} is switched off.`, {
      admin: "Please switch it on in Providers, or pick another model.",
      member: "Please ask an admin to switch it on, or pick another model.",
    }),
  model_unavailable: (input) =>
    inProviders(input, `${input.model} isn’t available anymore.`, {
      admin: `Please check ${input.provider} in Providers, or pick another model.`,
      member: "Please pick another model, or ask an admin.",
    }),
  auth_lost: (input) =>
    inProviders(input, `Your ${input.provider} key was rejected.`, {
      admin: "Please fix it in Providers, or pick another model.",
      member: "Please ask an admin to fix it in Providers, or pick another model.",
    }),
  subscription_signed_out: (input) =>
    inProviders(input, `Your ${input.provider} subscription needs a new sign-in.`, {
      admin: "Please sign in again in Providers, or pick another model.",
      member: "Please ask an admin to sign in again in Providers, or pick another model.",
    }),
  provider_blocked: (input) =>
    inProviders(input, `${input.provider} blocked this organization’s account.`, {
      admin: "Please check it in Providers, or pick another model.",
      member: "Please ask an admin to check it in Providers, or pick another model.",
    }),
  no_access: (input) => ({
    title: `Your ${input.provider} account doesn’t have access to ${input.model}.`,
    fix: "Please pick another model.",
    actions: ["model"],
  }),
  subscription_inactive: (input) => ({
    title: `Your ${input.provider} subscription isn’t active.`,
    fix: "Please renew it, or pick another model.",
    actions: ["model"],
  }),
  provider_down: (input) => offeringRen(input, tryAgain(`${input.provider} is having problems right now.`)),
  rate_limited: (input) => offeringRen(input, tryAgain(`${input.provider} is getting too many requests.`)),
  seat_unavailable: (input) =>
    offeringRen(input, tryAgain(`No ${input.provider} subscription can serve this right now.`)),
  ren_models_down: () => ({
    title: "Ren models aren’t working right now.",
    fix: "We’re on it. Please pick a model from your own providers meanwhile.",
    actions: ["model"],
  }),
  ren_unreachable: () => ({
    title: "Ren can’t reach models right now.",
    fix: "We’re on it. Please try again in a moment.",
    actions: ["try"],
  }),
  context_too_long: (input) => ({
    title: `This chat is too long for ${input.model}.`,
    fix: "Please start a new chat, or pick a model that can handle more.",
    actions: ["new", "model"],
  }),
  content_blocked: (input) => ({
    title: `${input.provider} blocked this message.`,
    fix: "Please reword your message.",
    actions: ["try"],
  }),
  subscription_unsupported: (input) => ({
    title: `${input.provider} subscriptions can’t serve this request.`,
    fix: "Please pick another model.",
    actions: ["model"],
  }),
}

export function of(input: {
  readonly code?: SessionError.Code | undefined
  readonly resetsAt?: string | undefined
  readonly assistants: ReadonlyArray<SessionMessage.Assistant>
  // oxlint-disable-next-line ren/no-comments -- The chat's model, for a turn that failed before any answer.
  readonly model?: SessionModel.Ref | undefined
  readonly modelNames: ReadonlyMap<string, string>
  readonly providerNames?: ReadonlyMap<string, string> | undefined
  readonly admin: boolean
  readonly timeZone?: string | undefined
  // oxlint-disable-next-line ren/no-comments -- The organization's Ren credit left (`Limits.Info.renCredit`), and the name of Ren's listing of the chat's model.
  readonly renCredit?: number | null | undefined
  readonly renModel?: string | undefined
}): Problem {
  const last = input.assistants.at(-1)?.model ?? input.model
  const context: Context = {
    resetsAt: input.resetsAt,
    timeZone: input.timeZone,
    provider: last ? providerLabel(last.providerID, input.providerNames) : "The model provider",
    model: last ? (input.modelNames.get(last.id) ?? last.id) : "This model",
    midTurn: input.assistants.some((message) => message.content.some((content) => content.type === "tool")),
    admin: input.admin,
    onRen: last?.providerID === "ren",
    renCredit: input.renCredit ?? 0,
    renModel: input.renModel,
  }
  return input.code
    ? byCode[input.code](context)
    : { title: "Ren couldn’t finish that reply.", fix: "Please try again.", actions: ["try"] }
}

export function retrying(
  assistants: ReadonlyArray<SessionMessage.Assistant>,
  providerNames?: ReadonlyMap<string, string>,
): Retrying | undefined {
  const last = assistants.at(-1)
  const retry = last?.retry
  if (!last || !retry) return
  // oxlint-disable-next-line ren/no-comments -- Every call reaches its model through Ren's gateway: when the gateway is out of reach, Ren is the one not responding.
  const provider = retry.error.code === "ren_unreachable" ? "Ren" : providerLabel(last.model.providerID, providerNames)
  const busy = retry.error.code === "rate_limited"
  return {
    title: busy ? `${provider} is busy right now.` : `${provider} isn’t responding.`,
    text: retry.error.message,
    at: DateTime.toEpochMillis(retry.at),
    attempt: retry.attempt,
  }
}

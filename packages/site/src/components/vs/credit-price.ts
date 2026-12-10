import { TEAM_TIER_MAX, TEAM_TIERS } from "../pricing/pricing-data.js"
import { PLANS, type Price } from "./review-vs.js"

export interface TaskSize {
  label: string
  credits: number
  minutes: number
}

export interface CreditPrice extends Omit<Price, "perUnit"> {
  creditPrice: number
  minPlan: number
  task: TaskSize
  themNote: string
  note: string
}

// oxlint-disable-next-line ren/no-comments -- The source of a published price: a standard machine (2 vCPU) costs $0.13 an hour on the pricing page.
const MACHINE_HOUR = 0.13

export const themCost = (tasks: number, size: TaskSize, price: { creditPrice: number; minPlan: number }) =>
  Math.max(price.minPlan, tasks * size.credits * price.creditPrice)

export const renMachines = (tasks: number, size: TaskSize) => {
  const spend = ((tasks * size.minutes) / 60) * MACHINE_HOUR
  return TEAM_TIERS.find((tier) => tier >= spend) ?? TEAM_TIER_MAX
}

// oxlint-disable-next-line ren/no-comments -- The source of a published price: a task's model use is counted at what the competitor charges for the whole task, on $200 of plans for each $10,000 of it.
export const renCost = (tasks: number, size: TaskSize, price: { creditPrice: number; minPlan: number }) =>
  PLANS.price * Math.max(1, Math.ceil(themCost(tasks, size, price) / PLANS.value)) + renMachines(tasks, size)

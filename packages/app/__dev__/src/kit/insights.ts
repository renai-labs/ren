import type { InsightsRow } from "@ren/client"

export const insightsRow = (weight: number, key: string | null = null, label: string | null = null): InsightsRow => ({
  key,
  label,
  sessions: 8 * weight,
  calls: 22 * weight,
  errors: 2 * weight,
  tokens: {
    input: 1536 * weight,
    output: 340 * weight,
    reasoning: 122 * weight,
    cacheRead: 60 * weight,
    cacheWrite: 41 * weight,
  },
  cost: {
    ren: 1_650_000 * weight,
    customer: 0,
    unpricedCalls: 0,
    models: 1_400_000 * weight,
    compute: 200_000 * weight,
    tools: 50_000 * weight,
  },
  computeMs: 42000 * weight,
  tasksDone: 3 * weight,
  prsMerged: weight,
  prsLinked: 2 * weight,
})

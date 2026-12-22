import { IconCircleCheck, IconClock, IconMessage, IconWebhook } from "@tabler/icons-react"
import { GitHubMark, LinearMark, SlackMark } from "../icons/brands.js"
import { ChatFilters } from "@ren/client/react"

const originIcons = {
  chat: IconMessage,
  task: IconCircleCheck,
  schedule: IconClock,
  slack: SlackMark,
  linear: LinearMark,
  github: GitHubMark,
  webhook: IconWebhook,
} as const

export const origins = ChatFilters.origins.map((origin) => ({
  value: origin.value,
  label: origin.label,
  icon: originIcons[origin.value],
}))

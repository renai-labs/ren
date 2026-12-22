import {
  IconAdjustmentsHorizontal,
  IconApps,
  IconBook,
  IconBrain,
  IconBuilding,
  IconBuildingFactory2,
  IconCalendar,
  IconChartBar,
  IconChartPie,
  IconCpu,
  IconCreditCard,
  IconCube,
  IconEdit,
  IconFileText,
  IconFolder,
  IconInbox,
  IconKey,
  IconMessagesFilled,
  IconRocket,
  IconServer,
  IconSettings,
  IconShield,
  IconSubtask,
  IconUsers,
  IconWebhook,
  IconWorld,
} from "@tabler/icons-react"
import { IconAgent } from "@ren/ui/heroicons"
import { GitMark } from "../icons/brands.js"
import { docsUrl, founderCallUrl, websiteUrl } from "./links.js"
import { apps, automations, drive, preferences, spaces, tasks } from "./page-layout.js"

const icons = {
  preferences: IconAdjustmentsHorizontal,
  onboarding: IconRocket,
  general: IconBuilding,
  members: IconUsers,
  permissions: IconShield,
  memory: IconBrain,
  providers: IconServer,
  credentials: IconKey,
  channels: IconMessagesFilled,
  machines: IconCpu,
  usage: IconChartBar,
  billing: IconCreditCard,
  inbox: IconInbox,
  overview: IconChartPie,
  tasks: IconSubtask,
  drive: IconFolder,
  automations: IconWebhook,
  agents: IconAgent,
  factory: IconBuildingFactory2,
  instructions: IconFileText,
  apps: IconApps,
  repositories: GitMark,
  compute: IconCpu,
  settings: IconSettings,
}

export const navItems =
  <Id extends string>(layouts: Record<Id, { title: string }>) =>
  <const Link extends object>(id: Id & keyof typeof icons, link: Link) => ({
    id,
    icon: icons[id],
    label: layouts[id].title,
    ...link,
  })

const newChat = { to: "/", label: "New chat", icon: IconEdit } as const
const taskPage = { ...tasks, icon: icons.tasks }
const appPage = { ...apps, icon: icons.apps }
const spacePage = { ...spaces, icon: IconCube }
export const settings = { ...preferences, icon: icons.settings }
export const allSpaces = { ...spacePage, label: "All spaces" } as const
export const iconOnly = "hidden group-data-[collapsible=icon]:block"
export const spaceLink = (spaceId: string) => ({ to: "/spaces/$spaceId", params: { spaceId } }) as const
export const chatLink = (sessionId: string) => ({ to: "/sessions/$sessionId", params: { sessionId } }) as const

export const pages = [
  newChat,
  taskPage,
  { ...automations, icon: icons.automations },
  { ...drive, icon: icons.drive },
  appPage,
  allSpaces,
] as const

const tabPages = new Map<string, { label: string; icon: typeof IconEdit }>(pages.map((page) => [page.to, page]))
tabPages.set("/settings", settings)
tabPages.set("/marketplace", appPage)
export const tabPage = (path: string) => tabPages.get(path.split("/", 2).join("/"))
export const spaceIdOf = (path: string) => /^\/spaces\/([^/]+)/u.exec(path)?.[1]

const docs = { label: "Documentation", icon: IconBook, url: docsUrl }
const call = { label: "Talk to founder", icon: IconCalendar, url: founderCallUrl }
export const helpLinks = [call, docs, { label: "Ren website", icon: IconWorld, url: websiteUrl }]
const commands = [taskPage, spacePage, appPage, settings].map((page) => ({
  to: page.to,
  icon: page.icon,
  label: `Open ${page.label.toLowerCase()}`,
}))
export const searchActions = [newChat, ...commands, docs, call]

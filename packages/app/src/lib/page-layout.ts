export type PageWidth = "settings" | "wide" | "full"
export type PageLayout = { readonly width: PageWidth; readonly header?: "heading" | undefined }

export const isBar = (layout: PageLayout) => layout.width === "full" && layout.header !== "heading"

const form = { width: "settings" } as const
const gallery = { width: "wide" } as const
const workspace = { width: "full" } as const
const directory = { width: "full", header: "heading" } as const

export const tasks = { to: "/tasks", label: "Tasks" } as const
export const spaces = { to: "/spaces", label: "Spaces" } as const
export const automations = { to: "/automations", label: "Automations" } as const
export const preferences = { to: "/settings/preferences", label: "Settings" } as const
export const apps = { to: "/apps", label: "Apps" } as const
export const drive = { to: "/drive", label: "Drive" } as const

export const pageLayouts = {
  agentEditor: gallery,
  webhookEditor: gallery,
  apps: gallery,
  drive: workspace,
  tasks: workspace,
  spaces: workspace,
  automations: workspace,
  channelMappings: directory,
} as const satisfies Readonly<Record<string, PageLayout>>

const settings = (layout: PageLayout, title: string, description: string) => ({ ...layout, title, description })

export const libraryPages = {
  drive: { ...pageLayouts.drive, title: drive.label },
  apps: settings(
    pageLayouts.apps,
    apps.label,
    "Apps give Ren new tools. Add one to a space and every chat there can use it.",
  ),
}

export const settingsPages = {
  machines: settings(gallery, "Machines", "Where your agents run their tools and code."),
  inferenceKeys: settings(
    directory,
    "Inference keys",
    "Call Ren’s models from Claude Code, Codex, scripts and other tools.",
  ),
  onboarding: settings(form, "Onboarding", "Set up your workspace and earn credits."),
  preferences: settings(form, "Preferences", "Your profile, and how Ren looks and works for you."),
  general: settings(form, "General", "Your organization’s name, logo, default model and instructions."),
  members: { ...directory, title: "Members" },
  credentials: settings(directory, "Credentials", "App accounts and secrets you can use."),
  memory: settings(gallery, "Memory", "What every chat in your organization remembers."),
  providers: settings(gallery, "Providers", "Subscriptions your agents run on."),
  channels: settings(gallery, "Channels", "Invoke Ren from where your team already works."),
  billing: settings(gallery, "Billing & plans", "Your plan, credits and invoices."),
  usage: settings(gallery, "Usage", "What your organization spent, by space, member and model."),
  permissions: settings(gallery, "Permissions", "What agents in every space may do, and what they ask first."),
}

const section = (title: string, layout: PageLayout, description?: (space: string) => string) => ({
  title,
  layout,
  description,
})

export const spacePages = {
  inbox: section("Inbox", workspace),
  overview: section("Overview", workspace),
  tasks: section(tasks.label, pageLayouts.tasks),
  drive: section(drive.label, pageLayouts.drive),
  automations: section(automations.label, pageLayouts.automations),
  agents: section("Agents", workspace, (space) => `Agents that work in ${space}.`),
  factory: section("Factory", workspace, (space) => `How tasks move between the agents in ${space}.`),
  instructions: section("Instructions", gallery, (space) => `Guidance every agent follows in ${space}.`),
  memory: section("Memory", gallery, (space) => `What agents remember between chats in ${space}.`),
  permissions: section(
    "Permissions",
    gallery,
    (space) => `Tools agents in ${space} can use, and which ones ask first.`,
  ),
  settings: section(preferences.label, form, (space) => `The name, description and default model of ${space}.`),
  compute: section("Compute", gallery, (space) => `Machines for ${space}’s brain and tools.`),
  usage: section("Usage", gallery, (space) => `What ${space} spent on models, machines and tools.`),
  members: section("Members", directory),
  apps: section(apps.label, pageLayouts.apps, (space) => `Apps every chat in ${space} can use.`),
  repositories: section("Repositories", directory, (space) => `Repositories Ren can read in ${space}.`),
  channels: section(
    settingsPages.channels.title,
    pageLayouts.channelMappings,
    (space) => `Where people mention @Ren to work in ${space}.`,
  ),
  credentials: section("Secrets", directory, (space) => `Secrets every chat in ${space} can use.`),
}

const sections = new Map(Object.entries(spacePages))

export function spacePage(tab: string, name: string) {
  const section = sections.get(tab) ?? spacePages.inbox
  const bar = isBar(section.layout)
  return {
    bar,
    page: { ...section.layout, title: section.title, description: bar ? undefined : section.description?.(name) },
  }
}

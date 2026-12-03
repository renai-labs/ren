export type PageWidth = "settings" | "wide" | "full"
export type PageLayout = { readonly width: PageWidth; readonly header?: "heading" | undefined }

const form = { width: "settings" } as const
const library = { width: "wide" } as const
const workspace = { width: "full" } as const
const directory = { width: "full", header: "heading" } as const

export const pageLayouts = {
  preferences: form,
  general: form,
  settings: form,
  instructions: form,
  permissions: form,
  compute: form,
  agentEditor: form,
  webhookEditor: form,
  apps: library,
  drive: library,
  memory: library,
  providers: library,
  channels: library,
  billing: library,
  usage: library,
  inbox: workspace,
  overview: workspace,
  factory: workspace,
  tasks: workspace,
  spaces: workspace,
  agents: workspace,
  automations: workspace,
  members: directory,
  credentials: directory,
  repositories: directory,
  channelMappings: directory,
  machines: directory,
  inferenceKeys: directory,
} as const satisfies Readonly<Record<string, PageLayout>>

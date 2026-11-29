/** The sidebar's groups, in order. A story's `section` must be one of these. */
export const sections = [
  "Foundations",
  "Primitives",
  "Forms",
  "Overlays",
  "Data display",
  "Chat kit",
  "Files and code",
  "Shell",
  "Pickers",
  "Dialogs and sheets",
  "App components",
  "Chat",
  "Tasks",
  "Spaces",
  "Agents",
  "Automations",
  "Drive",
  "Apps",
  "Settings",
  "Auth and onboarding",
  "System pages",
] as const

export type Section = (typeof sections)[number]

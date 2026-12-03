/**
 * Files the coverage page does not ask a story for, each with the reason. Keep this short: a file belongs here only
 * when it draws nothing of its own.
 */
export const coverageIgnore: Readonly<Record<string, string>> = {
  "packages/app/src/main.tsx": "Starts the React app. It has no separate UI.",
  "packages/app/src/platform/platform.tsx": "Supplies platform context and renders only its children.",
  "packages/ui/src/lib/highlighter.tsx":
    "Converts code tokens to spans for the code views. It has no component export.",
  "packages/app/src/routes/_authed/_shell/settings/_admin.tsx":
    "Checks admin access and either redirects or renders an outlet.",
  "packages/app/src/routes/_authed/_shell/settings/index.tsx": "Redirects to Preferences. It has no screen.",
  "packages/app/src/routes/_authed/_shell/spaces/$spaceId/automations/schedules/$scheduleId/index.tsx":
    "Translates a schedule ID to the editor route or redirects to the list.",
  "packages/app/src/routes/__root.tsx":
    "Renders the head and an outlet; its error and not-found screens have their own stories.",
  "packages/app/src/routes/_authed.tsx":
    "A guard: it redirects or renders an outlet. Its pending screen is the app-boot story.",
}

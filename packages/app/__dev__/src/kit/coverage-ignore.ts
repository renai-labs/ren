/**
 * Files the coverage page does not ask a story for, each with the reason. Keep this short: a file belongs here only
 * when it draws nothing of its own.
 */
export const coverageIgnore: Readonly<Record<string, string>> = {
  "packages/app/src/routes/__root.tsx":
    "Renders the head and an outlet; its error and not-found screens have their own stories.",
  "packages/app/src/routes/_authed.tsx":
    "A guard: it redirects or renders an outlet. Its pending screen is the app-boot story.",
}

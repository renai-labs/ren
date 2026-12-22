import { createFileRoute } from "@tanstack/react-router"
import { Routing } from "../lib/routing.js"
import { AppBoot } from "../components/app-boot.js"
import { ResetPasswordPage } from "../features/auth/reset-password-page.js"

export const Route = createFileRoute("/reset-password")({
  head: () => ({ meta: [{ title: "Choose a new password · Ren" }] }),
  validateSearch: Routing.search({ token: Routing.text, error: Routing.text }),
  pendingComponent: AppBoot,
  component: ResetPasswordPage,
})

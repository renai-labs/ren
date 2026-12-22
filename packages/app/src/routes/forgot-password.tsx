import { createFileRoute } from "@tanstack/react-router"
import { Routing } from "../lib/routing.js"
import { AppBoot } from "../components/app-boot.js"
import { ForgotPasswordPage } from "../features/auth/forgot-password-page.js"

export const Route = createFileRoute("/forgot-password")({
  head: () => ({ meta: [{ title: "Reset your password · Ren" }] }),
  validateSearch: Routing.search({ email: Routing.text }),
  pendingComponent: AppBoot,
  component: ForgotPasswordPage,
})

import { createFileRoute } from "@tanstack/react-router"
import { AppBoot } from "../components/app-boot.js"
import { VerifyEmailPage } from "../features/auth/verify-email-page.js"
import { Routing } from "../lib/routing.js"

export const Route = createFileRoute("/verify-email")({
  head: () => ({ meta: [{ title: "Verify your email · Ren" }] }),
  validateSearch: Routing.search({ email: Routing.text, ...Routing.authFields }),
  pendingComponent: AppBoot,
  component: VerifyEmailPage,
})

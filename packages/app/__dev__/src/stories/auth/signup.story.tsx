import { pending } from "../../kit/mock/fetch.js"
import { control, story } from "../../kit/story.js"
import { email, password, providers, rejected, signedOut } from "./auth-flow.js"

const invitationId = "inv_01M8A7MYPNFBJFSVFP6BQCXJH8"
export default story({
  title: "Sign-up form",
  section: "Auth and onboarding",
  description:
    "The real SignupPage: entering details, choosing a password, validation and submission, including invited accounts.",
  source: ["packages/app/src/features/auth/signup-page.tsx", "packages/app/src/routes/signup.tsx"],
  route: (ctx) => (ctx.on("invited") ? `/signup?invitationId=${invitationId}` : "/signup"),
  controls: {
    state: control.state([
      "empty",
      "details-entered",
      "missing-name",
      "invalid-email",
      "password",
      "short-password",
      "password-visible",
      "creating",
      "address-in-use",
      "disposable-email",
      "undeliverable-domain",
      "server-error",
      "verification-required",
    ]),
    providers,
    invited: control.boolean("Invited to an organization"),
    name: control.text("Name", "Maya Chen"),
    email: control.text("Email address", email),
  },
  api: (ctx) => ({
    ...signedOut(ctx),
    "GET /invitations/:id/preview": {
      state: "pending",
      organization: { id: "org_01M8A7MYPCES7RAD7Z00PF2VBV", name: "Example" },
      inviter: { name: "Priya Raman", email: "priya@example.com" },
    },
    "POST /auth/sign-up/email": ctx.is("state", "creating")
      ? pending
      : ctx.is("state", "verification-required")
        ? { token: null }
        : ctx.is("state", "server-error")
          ? rejected("UNAVAILABLE", 503)
          : rejected(
              ctx.is("state", "disposable-email")
                ? "DISPOSABLE_EMAIL"
                : ctx.is("state", "undeliverable-domain")
                  ? "UNDELIVERABLE_EMAIL_DOMAIN"
                  : "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL",
            ),
  }),
  play: async (ctx, play) => {
    if (ctx.is("state", "empty")) return
    if (!ctx.is("state", "missing-name")) await play.type(ctx.text("name"), "#signup-name")
    await play.type(ctx.is("state", "invalid-email") ? "maya" : ctx.text("email"), "#signup-email")
    if (ctx.is("state", "details-entered")) return
    await play.click("text=Continue")
    if (ctx.is("state", "password", "missing-name", "invalid-email")) return
    await play.type(ctx.is("state", "short-password") ? "short" : password, "#signup-password")
    if (ctx.is("state", "password-visible")) return play.click('[aria-label="Show password"]')
    await play.click("text=Create account")
  },
})

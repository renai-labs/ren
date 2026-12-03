import { account } from "../../kit/account.js"
import { pending } from "../../kit/mock/fetch.js"
import { control, story } from "../../kit/story.js"
import { codeApi, codeStates, driveCode, email, password, rejected } from "./auth-flow.js"

export const forgotPassword = story({
  title: "Forgot password",
  section: "Auth and onboarding",
  description:
    "ForgotPasswordPage requests a reset link and shows the non-disclosing confirmation for the submitted address.",
  source: ["packages/app/src/features/auth/forgot-password-page.tsx", "packages/app/src/routes/forgot-password.tsx"],
  route: (ctx) =>
    ctx.is("state", "empty") ? "/forgot-password" : `/forgot-password?email=${encodeURIComponent(ctx.text("email"))}`,
  controls: {
    state: control.state(["empty", "prefilled", "sending", "sent", "server-error", "rate-limited"]),
    email: control.text("Email address", email),
  },
  api: (ctx) => ({
    ...account.signedOut,
    "POST /auth/request-password-reset": ctx.is("state", "sending")
      ? pending
      : ctx.is("state", "server-error")
        ? rejected("UNAVAILABLE", 503)
        : ctx.is("state", "rate-limited")
          ? rejected("RATE_LIMITED", 429)
          : { status: true },
  }),
  play: async (ctx, play) => {
    if (!ctx.is("state", "empty", "prefilled")) await play.click("text=Send reset instructions")
  },
})

export const resetPassword = story({
  title: "Reset password",
  section: "Auth and onboarding",
  description: "ResetPasswordPage handles invalid links, confirmation mismatches and pending or rejected submissions.",
  source: ["packages/app/src/features/auth/reset-password-page.tsx", "packages/app/src/routes/reset-password.tsx"],
  route: (ctx) =>
    ctx.is("state", "no-token")
      ? "/reset-password"
      : ctx.is("state", "expired-link")
        ? "/reset-password?error=expired"
        : "/reset-password?token=preview",
  controls: {
    state: control.state([
      "empty",
      "filled",
      "visible",
      "short-password",
      "mismatch",
      "saving",
      "token-rejected",
      "server-error",
      "saved",
      "no-token",
      "expired-link",
    ]),
  },
  api: (ctx) => ({
    ...account.signedOut,
    "POST /auth/reset-password": ctx.is("state", "saving")
      ? pending
      : ctx.is("state", "saved")
        ? { status: true }
        : ctx.is("state", "token-rejected")
          ? rejected("INVALID_TOKEN")
          : rejected("UNAVAILABLE", 503),
  }),
  play: async (ctx, play) => {
    if (ctx.is("state", "empty", "expired-link", "no-token")) return
    await play.type(ctx.is("state", "short-password") ? "short" : password, "#new-password")
    await play.type(ctx.is("state", "mismatch") ? "different-example" : password, "#confirm-password")
    if (ctx.is("state", "visible")) return play.click('[aria-label="Show password"]')
    if (!ctx.is("state", "filled")) await play.click("text=Save password")
  },
})

export const verifyEmail = story({
  title: "Verify email",
  section: "Auth and onboarding",
  description: "VerifyEmailPage with the production six-digit input, validation messages and resend countdown.",
  source: ["packages/app/src/features/auth/verify-email-page.tsx", "packages/app/src/routes/verify-email.tsx"],
  route: (ctx) => `/verify-email?email=${encodeURIComponent(ctx.text("email"))}`,
  controls: { state: control.state(codeStates), email: control.text("Email address", email) },
  api: (ctx) => ({
    ...account.signedOut,
    ...codeApi(ctx, "POST /auth/email-otp/verify-email"),
    "POST /auth/email-otp/send-verification-otp": ctx.is("state", "resending")
      ? pending
      : ctx.is("state", "resend-failed")
        ? rejected("RATE_LIMITED", 429)
        : { success: true },
  }),
  play: driveCode,
})

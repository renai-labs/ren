import { pending } from "../../kit/mock/fetch.js"
import { control, story } from "../../kit/story.js"
import { codeApi, codeStates, driveCode, email, password, providers, rejected, signedOut } from "./auth-flow.js"

export default story({
  title: "Login form",
  section: "Auth and onboarding",
  description:
    "LoginPage at /login, including password and one-time-code sign-in. Every submission is local to the preview.",
  source: ["packages/app/src/features/auth/login-page.tsx", "packages/app/src/routes/login.tsx"],
  route: () => "/login",
  controls: {
    state: control.state([
      "empty",
      "email-entered",
      "invalid-email",
      "password",
      "password-visible",
      "signing-in",
      "wrong-password",
      "unverified-email",
      "server-error",
      "sending-code",
      "send-failed",
      ...codeStates,
    ]),
    providers,
    email: control.text("Email address", email),
  },
  api: (ctx) => ({
    ...signedOut(ctx),
    ...codeApi(ctx, "POST /auth/sign-in/email-otp"),
    "POST /auth/sign-in/email": ctx.is("state", "signing-in")
      ? pending
      : ctx.is("state", "unverified-email")
        ? rejected("EMAIL_NOT_VERIFIED", 403)
        : ctx.is("state", "server-error")
          ? rejected("UNAVAILABLE", 503)
          : rejected("INVALID_EMAIL_OR_PASSWORD", 401),
  }),
  play: async (ctx, play) => {
    if (ctx.is("state", "empty")) return
    await play.type(ctx.is("state", "invalid-email") ? "maya" : ctx.text("email"), "#login-email")
    if (ctx.is("state", "email-entered")) return
    if (ctx.is("state", "sending-code", "send-failed", ...codeStates)) {
      await play.click("text=Email me a sign-in code")
      if (ctx.is("state", ...codeStates)) await driveCode(ctx, play)
      return
    }
    await play.click("text=Continue")
    if (ctx.is("state", "invalid-email", "password")) return
    await play.type(password, "#login-password")
    if (ctx.is("state", "password-visible")) return play.click('[aria-label="Show password"]')
    await play.click("text=Sign in")
  },
})

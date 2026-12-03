import { account } from "../../kit/account.js"
import { json, pending } from "../../kit/mock/fetch.js"
import type { Play } from "../../kit/play.js"
import { control, type Ctx } from "../../kit/story.js"
import { advanceStageClock } from "../../stage/clock.js"

export const email = "maya.chen@example.com"
export const password = "workbench-example-only"
export const rejected = (code: string, status = 400) =>
  json({ code, message: "The request could not be completed." }, status)
export const providers = control.feature("Sign-in providers", ["all", "google", "loading", "unavailable"])
export const signedOut = (ctx: Ctx) => ({
  ...account.signedOut,
  "GET /sign-in-providers": ctx.is("providers", "loading")
    ? pending
    : ctx.is("providers", "unavailable")
      ? rejected("UNAVAILABLE", 503)
      : { items: ctx.is("providers", "google") ? ["google"] : ["google", "github", "slack"] },
})

export const codeStates = [
  "code",
  "partial-code",
  "checking-code",
  "wrong-code",
  "expired-code",
  "attempt-limit",
  "resend-available",
  "resending",
  "resend-failed",
  "resent",
] as const
export const codeApi = (ctx: Ctx, verify: string) => {
  let sends = 0
  return {
    [verify]: ctx.is("state", "checking-code")
      ? pending
      : rejected(
          ctx.is("state", "expired-code")
            ? "OTP_EXPIRED"
            : ctx.is("state", "attempt-limit")
              ? "TOO_MANY_ATTEMPTS"
              : "INVALID_OTP",
        ),
    "POST /auth/email-otp/send-verification-otp": () => {
      sends++
      if (ctx.is("state", "sending-code") || (sends > 1 && ctx.is("state", "resending"))) return pending
      if (ctx.is("state", "send-failed") || (sends > 1 && ctx.is("state", "resend-failed")))
        return rejected("RATE_LIMITED", 429)
      return { success: true }
    },
  }
}

export async function driveCode(ctx: Ctx, play: Play) {
  const field = await play.find("[data-input-otp]")
  if (ctx.is("state", "partial-code")) return play.type("123", field)
  if (ctx.is("state", "checking-code", "wrong-code", "expired-code", "attempt-limit")) return play.type("123456", field)
  if (!ctx.is("state", "resend-available", "resending", "resend-failed", "resent")) return
  advanceStageClock(31_000)
  const resend = await play.find("text=Resend code")
  if (!ctx.is("state", "resend-available")) await play.click(resend)
}

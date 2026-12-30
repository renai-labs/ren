export * as AuthError from "./auth-error.js"

const messages = {
  EMAIL_NOT_VERIFIED: "Verify your email to continue.",
  INVALID_OTP: "That code didn’t work. Check it and try again.",
  OTP_EXPIRED: "That code has expired. Request a new one.",
  TOO_MANY_ATTEMPTS: "Too many attempts. Request a new code.",
  INVALID_EMAIL_OR_PASSWORD: "That email and password don’t match. Try again or reset your password.",
  RATE_LIMITED: "Too many attempts. Wait a minute and try again.",
  DISPOSABLE_EMAIL: "Use a permanent email address.",
  UNDELIVERABLE_EMAIL_DOMAIN: "This email domain can’t receive email. Check the address and try again.",
  ALIAS_EMAIL: "An account already exists for this inbox. Sign in instead.",
  ACCOUNT_NOT_LINKED: "You already have an account with this email. Sign in with an emailed code instead.",
  ACCOUNT_BEING_DELETED: "This account is being deleted. Contact support@renai.build.",
}

type Code = keyof typeof messages | "UNKNOWN"

export interface Failure {
  readonly code: Code
  readonly message: string
}

const aliases: Record<string, keyof typeof messages> = {
  USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL: "ALIAS_EMAIL",
}

const unavailable = "Can’t reach Ren right now. Check your connection and try again."

const transportMessages = new Set([
  "Fetch related error. Captured by catchAllError option. See error property for more details.",
  "Failed to fetch",
  "Fetch Error",
])

const isKnown = (code: string): code is keyof typeof messages => Object.hasOwn(messages, code)

export function describe(error: {
  readonly code?: string | undefined
  readonly message?: string | undefined
  readonly status: number
  readonly statusText: string
}): Failure {
  const code = error.status === 429 ? "RATE_LIMITED" : (aliases[error.code ?? ""] ?? error.code ?? "")
  if (isKnown(code)) return { code, message: messages[code] }
  if (error.status >= 500) return { code: "UNKNOWN", message: unavailable }
  const detail = [error.message?.trim() ?? "", error.statusText.trim()].find(
    (text) => text !== "" && !transportMessages.has(text),
  )
  return { code: "UNKNOWN", message: detail ?? unavailable }
}

// oxlint-disable-next-line ren/no-comments -- A provider sign-in that fails returns with its code in the URL. Only a known code gets its own message: anyone can write a link with other text in it.
export const describeRedirect = (code: string) => {
  const known = code.toUpperCase()
  return isKnown(known) ? messages[known] : "Couldn’t sign in. Try again or use another sign-in method."
}

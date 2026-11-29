import type { AuthError } from "@ren/client"
import { Button } from "@ren/ui/button"
import { FieldGroup } from "@ren/ui/field"
import { Input } from "@ren/ui/input"
import {
  AuthField,
  AuthLayout,
  BackButton,
  CodeVerification,
  EmailSummary,
  FormError,
  GoogleButton,
  PasswordInput,
  SocialButton,
} from "../../../../src/components/auth-layout.js"
import { fail, pending } from "../../kit/mock/fetch.js"
import { people, shape, text } from "../../kit/samples.js"
import { control, story, type Ctx } from "../../kit/story.js"

type Failure = AuthError.Failure

const failures: Readonly<Record<string, Failure>> = {
  wrong: { code: "INVALID_OTP", message: "That code didn’t work. Check it and try again." },
  expired: { code: "OTP_EXPIRED", message: "That code has expired. Request a new one." },
}

function PasswordStep(props: { ctx: Ctx }) {
  const ctx = props.ctx
  return (
    <form className="flex flex-col gap-6" onSubmit={(event) => event.preventDefault()}>
      <FieldGroup>
        <EmailSummary email={ctx.text("email")} onChange={() => undefined} />
        <AuthField
          id="password"
          label="Password"
          labelAction={
            <Button type="button" variant="link" className="h-auto p-0 text-muted-foreground">
              Forgot password?
            </Button>
          }
          error={ctx.text("fieldError")}
          hint={ctx.on("hint") ? "At least 8 characters." : undefined}
        >
          {(control) => (
            <PasswordInput {...control} defaultValue="correct horse battery" autoComplete="current-password" />
          )}
        </AuthField>
        <FormError>{ctx.text("formError")}</FormError>
        <Button className="h-10 w-full">Log in</Button>
      </FieldGroup>
      <BackButton onClick={() => undefined}>Use another email</BackButton>
    </form>
  )
}

function EmailStep(props: { ctx: Ctx }) {
  const ctx = props.ctx
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <GoogleButton destination={{}} />
        <SocialButton provider="github" destination={{}} />
        <SocialButton provider="slack" destination={{}} />
      </div>
      <FieldGroup>
        <AuthField
          id="email"
          label="Email"
          error={ctx.text("fieldError")}
          hint={ctx.on("hint") ? "Use your work email." : undefined}
        >
          {(control) => (
            <Input {...control} type="email" defaultValue={ctx.text("email")} className="h-10 bg-card dark:bg-card" />
          )}
        </AuthField>
        <FormError>{ctx.text("formError")}</FormError>
        <Button className="h-10 w-full">Continue</Button>
      </FieldGroup>
    </div>
  )
}

function CodeStep(props: { ctx: Ctx }) {
  const ctx = props.ctx
  return (
    <div className="flex flex-col gap-6">
      <CodeVerification
        email={ctx.text("email")}
        verify={() =>
          ctx.is("code", "verifying")
            ? new Promise<Failure | undefined>(() => undefined)
            : Promise.resolve(failures[ctx.get("code")])
        }
        resend={() => Promise.resolve(undefined)}
      />
      <BackButton onClick={() => undefined} />
    </div>
  )
}

export default story({
  title: "Auth layout and parts",
  section: "Auth and onboarding",
  description:
    "The frame and the parts of every signed-out page (log in, sign up, forgot and reset password, verify email, invitations): AuthLayout (title, description, the form, a footer line and the legal links), GoogleButton and SocialButton (GitHub and Slack only when GET /sign-in-providers offers them), AuthField with its error or hint, PasswordInput with show/hide, EmailSummary, FormError, BackButton and the six-digit CodeVerification.",
  source: ["packages/app/src/components/auth-layout.tsx"],
  dropped:
    "The 'Resend code' link: it appears after a 30 second countdown, longer than a story may wait (the countdown itself shows). Account: these pages are for people who are signed out. Quantity: one form.",
  overlay: true,
  width: 1024,
  height: 760,
  controls: {
    step: control.select(
      "Step",
      [
        { value: "email", label: "Email and social buttons" },
        { value: "password", label: "Password" },
        { value: "code", label: "Six-digit code" },
      ],
      "email",
    ),
    heading: control.select(
      "Heading",
      [
        { value: "default", label: "Welcome to Ren (default)" },
        { value: "custom", label: "A page's own title and description" },
        { value: "no-description", label: "Title only" },
      ],
      "default",
    ),
    legal: control.select(
      "Legal line",
      [
        { value: "browse", label: "Terms and Privacy" },
        { value: "signup", label: "Sign-up agreement" },
        { value: "none", label: "None" },
      ],
      "browse",
    ),
    footer: control.boolean("Footer line (Don’t have an account?)", true),
    hint: control.boolean("Field hint", false),
    providers: control.feature(
      "Sign-in providers",
      [
        { value: "google", label: "Google only (GitHub and Slack not offered)" },
        { value: "all", label: "Google, GitHub and Slack" },
        { value: "loading", label: "Providers still loading" },
        { value: "failed", label: "Providers failed: Google only" },
      ],
      "all",
      { when: { step: ["email"] } },
    ),
    code: control.state(
      [
        { value: "idle", label: "Waiting for the code" },
        { value: "verifying", label: "Verifying (spinner)" },
        { value: "wrong", label: "Wrong code" },
        { value: "expired", label: "Expired code (cleared)" },
      ],
      "idle",
      { label: "Code", when: { step: ["code"] } },
    ),
    state: control.state([
      { value: "idle", label: "Idle" },
      { value: "shown", label: "Password shown", help: "Password step only." },
    ]),
    email: control.text("Email", "qa-main-1126@example.com"),
    fieldError: control.text("Field error", ""),
    formError: control.text("Form error", ""),
    title: control.text("Custom title", "Log in to Ren", { when: { heading: ["custom", "no-description"] } }),
    description: control.text("Custom description", "Use the email your team invited.", {
      when: { heading: ["custom"] },
    }),
  },
  presets: [
    { label: "Wrong password", values: { step: "password", formError: "That email and password don’t match." } },
    { label: "Invalid email", values: { fieldError: "Enter a valid email address.", email: "qa-main-1126@" } },
    { label: "Wrong code", values: { step: "code", code: "wrong" } },
    {
      label: "Long email",
      values: { step: "password", email: people[5].email },
      note: "The email breaks anywhere rather than overflowing the 320px column.",
    },
    { label: "Long errors", values: { fieldError: text.sentences, formError: text.paragraph } },
    { label: "Right-to-left title", values: { heading: "custom", title: shape.rtl, description: shape.mixed } },
  ],
  api: (ctx) => ({
    "GET /sign-in-providers": ctx.is("providers", "loading")
      ? pending
      : ctx.is("providers", "failed")
        ? () => fail(500, "Providers are unavailable.")
        : { items: ctx.is("providers", "google") ? ["google"] : ["google", "github", "slack"] },
  }),
  render: (ctx) => (
    <AuthLayout
      title={ctx.is("heading", "default") ? undefined : ctx.text("title")}
      description={
        ctx.is("heading", "default") ? undefined : ctx.is("heading", "custom") ? ctx.text("description") : null
      }
      legal={ctx.is("legal", "none") ? false : ctx.get<"browse" | "signup">("legal")}
      footer={
        ctx.on("footer") ? (
          <>
            Don’t have an account? <a href="/signup">Sign up</a>
          </>
        ) : undefined
      }
    >
      {ctx.is("step", "password") ? (
        <PasswordStep ctx={ctx} />
      ) : ctx.is("step", "code") ? (
        <CodeStep ctx={ctx} />
      ) : (
        <EmailStep ctx={ctx} />
      )}
    </AuthLayout>
  ),
  play: async (ctx, play) => {
    if (ctx.is("step", "password") && ctx.is("state", "shown")) await play.click('[aria-label="Show password"]')
    if (ctx.is("step", "code") && !ctx.is("code", "idle")) {
      await play.type("123456", "[data-input-otp]")
      await play.wait(200)
    }
  },
})

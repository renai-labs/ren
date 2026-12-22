import { useState, type ReactNode } from "react"
import { AuthError, AuthForm } from "@ren/client"
import { FieldGroup } from "@ren/ui/field"
import { Input } from "@ren/ui/input"
import { IconMail } from "@tabler/icons-react"
import { Link } from "@tanstack/react-router"
import { ActionButton, ActionForm, SubmitButton, TextField, useSubmission } from "../../components/action-form.js"
import {
  AccountStart,
  AuthActions,
  AuthLayout,
  BackButton,
  CodeVerification,
  EmailSummary,
  FormError,
  PasswordInput,
} from "../../components/auth-layout.js"
import { RouterContext } from "../../lib/router-context.js"
import { useAuthInput } from "./use-auth-input.js"
import { type useCompleteAuth, useEmailCode } from "./use-complete-auth.js"

type Binding = ReturnType<typeof useAuthInput>
type Submission = ReturnType<typeof useSubmission<[]>>

export function Form(props: {
  form: Submission
  native?: boolean
  submit?: string
  busy?: string
  code?: { disabled: boolean; onClick: () => void }
  password?: Binding
  confirm?: Binding
  children: ReactNode
}) {
  const { form, submit = "Continue", busy, code, password, confirm } = props
  const pending = form.pending && !code
  const disabled = form.pending || code?.disabled
  const onSubmit = () => {
    if (confirm) form.clear()
    if (password && !password.validate(props.native ? "" : AuthForm.passwordError(password.value)))
      return confirm?.setError("")
    const mismatch = confirm && password?.value !== confirm.value
    if (confirm && !confirm.validate(mismatch ? "Enter the same password in both fields." : "")) return
    form.onSubmit()
  }
  return (
    <ActionForm className="block" noValidate={!props.native} onSubmit={onSubmit}>
      <FieldGroup className="gap-4">
        <FormError>{form.error}</FormError>
        {props.children}
        <AuthActions>
          <SubmitButton className="h-10 w-full" pending={pending} disabled={disabled}>
            {pending ? busy : submit}
          </SubmitButton>
          {code ? (
            <ActionButton {...code} variant="secondary" className="h-10 w-full" pending={form.pending}>
              {form.pending ? null : <IconMail data-icon="inline-start" />}
              Email me a sign-in code
            </ActionButton>
          ) : null}
        </AuthActions>
      </FieldGroup>
    </ActionForm>
  )
}

export function Entry(props: { binding: Binding; focus?: boolean; disabled?: boolean; email?: string }) {
  const { input, field, kind } = props.binding
  const password = input.autoComplete.endsWith("-password")
  const Control = password ? PasswordInput : Input
  const email = props.email
  const forgot =
    kind === "password" ? (
      <Link to="/forgot-password" search={{ email }} className="text-sm text-muted-foreground hover:text-foreground">
        Forgot your password?
      </Link>
    ) : null
  return (
    <TextField {...field} labelAction={forgot}>
      {(control) => (
        <Control
          {...control}
          {...input}
          disabled={props.disabled}
          className={password ? undefined : "h-10 bg-card dark:bg-card"}
          // oxlint-disable-next-line jsx-a11y/no-autofocus -- focus the first field of the active step
          autoFocus={props.focus}
        />
      )}
    </TextField>
  )
}

type AccountProps = ReturnType<typeof useCompleteAuth> & { name?: Binding; organization?: string | undefined }

export function Account({ name, organization, destination, complete, verifyEmail }: AccountProps) {
  const { auth } = RouterContext.useRouterContext()
  const [step, setStep] = useState<"details" | "password" | "code">("details")
  const mode = name ? "signup" : "login"
  const address = useAuthInput("email", `${mode}-email`)
  const password = useAuthInput(name ? "create" : "password", `${mode}-password`)
  const email = address.value
  const code = useEmailCode(email, "sign-in", complete)
  const send = useSubmission(async () => {
    const failure = await code.resend()
    if (failure) return failure.message
    return setStep("code")
  })
  const proceed = (next: "password" | "code") => {
    send.clear()
    const error = AuthForm.emailError(email)
    if (name && !name.validate(AuthForm.nameError(name.value))) return address.setError(error)
    if (send.pending || !address.validate(error)) return
    if (next === "code") send.onSubmit()
    else setStep(next)
  }
  const back = () => setStep("details")
  const form = useSubmission(async () => {
    const credentials = { email, password: password.value }
    const result = await (name
      ? auth.signUp.email({ ...credentials, name: name.value.trim() })
      : auth.signIn.email(credentials))
    if (!result.error) return name && result.data.token === null ? verifyEmail(email) : complete()
    const failure = AuthError.describe(result.error)
    if (name && AuthForm.isEmailRejection(failure.code)) {
      address.setError(failure.message)
      return back()
    }
    if (!name && failure.code === "EMAIL_NOT_VERIFIED") return verifyEmail(email)
    if (name || failure.code !== "INVALID_EMAIL_OR_PASSWORD") return failure.message
    password.setError(failure.message)
    requestAnimationFrame(() => password.input.ref.current?.select())
    return
  })
  if (step === "code")
    return (
      <AuthLayout title="Check your email" description="">
        <CodeVerification {...code} />
        <BackButton onClick={back} />
      </AuthLayout>
    )
  if (step === "password") {
    const title = name ? "Create a password" : "Enter your password"
    const action = name
      ? { submit: "Create account", busy: "Creating account…" }
      : { submit: "Sign in", busy: "Signing in…" }
    const heading = organization ? { title: `Join ${organization}`, description: title } : { title, description: "" }
    const change = () => {
      form.clear()
      password.setError("")
      back()
    }
    return (
      <AuthLayout {...heading} legal={name ? "signup" : "browse"}>
        <Form form={form} {...action} native={!name} password={password}>
          <EmailSummary email={email} onChange={change} />
          <Entry binding={password} email={email} disabled={form.pending} focus />
        </Form>
      </AuthLayout>
    )
  }
  const alternate = name ? {} : { code: { disabled: form.pending, onClick: () => proceed("code") } }
  const details = { ...send, onSubmit: () => proceed("password") }
  return (
    <AccountStart destination={destination} signup={Boolean(name)} organization={organization}>
      <Form form={details} {...alternate}>
        {name ? <Entry binding={name} focus={!address.field.error} /> : null}
        <Entry binding={address} focus={!name || Boolean(address.field.error)} />
      </Form>
    </AccountStart>
  )
}

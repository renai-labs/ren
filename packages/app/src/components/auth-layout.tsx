import { AuthForm, type AuthError } from "@ren/client"
import { useEffect, useId, useState, type ComponentProps, type ReactNode } from "react"
import { actionButton } from "./action-form.js"
import { useLinkProps, useNavigate } from "@tanstack/react-router"
import { cn } from "cn"
import { IconAlertCircle, IconChevronLeft, IconEye, IconEyeOff } from "@tabler/icons-react"
import { Alert, AlertDescription } from "@ren/ui/alert"
import { Avatar, AvatarFallback, AvatarImage } from "@ren/ui/avatar"
import { Button } from "@ren/ui/button"
import { Link } from "@ren/ui/link"
import { Field, FieldDescription, FieldError, FieldLabel } from "@ren/ui/field"
import { Input } from "@ren/ui/input"
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@ren/ui/input-group"
import { InputOTP, InputOTPGroup, InputOTPSeparator, InputOTPSlot } from "@ren/ui/input-otp"
import { Spinner } from "@ren/ui/spinner"
import { GitHubMark, GoogleMark, SlackMark } from "../icons/brands.js"
import { destinationHref, login, type Destination } from "../lib/auth.js"
import { errorMessage } from "../lib/errors.js"
import { initials } from "../lib/format.js"
import { RouterContext } from "../lib/router-context.js"

export function AuthActions(props: { children: ReactNode }) {
  return <div className="flex flex-col gap-2">{props.children}</div>
}

export function AuthLayout(props: {
  title?: ReactNode | undefined
  description?: ReactNode | undefined
  children: ReactNode
  footer?: ReactNode | undefined
  legal?: "browse" | "signup" | false | undefined
}) {
  const title = props.title ?? AuthForm.title
  const { description = AuthForm.description } = props
  return (
    <main className="relative flex min-h-svh flex-col bg-background p-6">
      <div className="flex w-full flex-1 flex-col items-center justify-center py-12">
        <div className="flex w-full max-w-80 flex-col gap-8">
          <div className="flex flex-col gap-(--ui-space-xs)">
            <h1 className="ui-heading font-medium">{title}</h1>
            {description === null || description === "" ? null : (
              <p className="text-base text-pretty wrap-anywhere text-muted-foreground">{description}</p>
            )}
          </div>
          {props.children}
          {props.footer ? (
            <FieldDescription className="text-center leading-5 [&>a]:font-medium [&>a]:text-foreground [&>a]:no-underline [&>a:hover]:underline">
              {props.footer}
            </FieldDescription>
          ) : null}
        </div>
      </div>
      {props.legal === false ? null : (
        <footer className="flex shrink-0 justify-center text-center">
          <FieldDescription className="text-center text-xs [&>a]:no-underline [&>a:hover]:text-foreground">
            {props.legal === "signup" ? AuthForm.signUpAgreement : null}
            <Link href="/terms/" external appearance="plain">
              Terms of Service
            </Link>{" "}
            and{" "}
            <Link href="/privacy/" external appearance="plain">
              Privacy Policy
            </Link>
          </FieldDescription>
        </footer>
      )}
    </main>
  )
}

export function AccountFooter(props: { to: "/login" | "/signup"; destination: Destination; onClick?: () => void }) {
  const link = useLinkProps({ to: props.to, search: props.destination, onClick: props.onClick })
  const signIn = props.to === "/login"
  return (
    <>
      {signIn ? "Already have an account?" : "Don’t have an account?"}{" "}
      <Link {...link} appearance="plain">
        {signIn ? "Sign in" : "Sign up"}
      </Link>
    </>
  )
}

export function AccountStart(props: {
  destination: Destination
  signup?: boolean
  organization?: string | undefined
  children: ReactNode
}) {
  const { destination, signup, organization } = props
  const providers = RouterContext.useRead((api) => api["sign-in"]["sign-in-provider"].list, undefined)
  const footer = <AccountFooter to={signup ? "/login" : "/signup"} destination={destination} />
  const heading = organization && { title: `Join ${organization}`, description: "Create your Ren account" }
  return (
    <AuthLayout {...heading} footer={footer} legal={signup ? "signup" : "browse"}>
      <AuthActions>
        {(providers.data?.items ?? (["google"] as const)).map((provider) => (
          <ProviderButton key={provider} provider={provider} destination={destination} />
        ))}
      </AuthActions>
      {props.children}
    </AuthLayout>
  )
}

export function RecoveryLayout(props: { title: string; destination?: Destination; children: ReactNode }) {
  const navigate = useNavigate()
  const back = () => void navigate(login(props.destination))
  return (
    <AuthLayout title={props.title} description="">
      {props.children}
      <BackButton onClick={back}>Back to sign in</BackButton>
    </AuthLayout>
  )
}

export function AuthAvatar(props: { name: string; icon?: string | undefined; small?: boolean }) {
  return (
    <Avatar className="mx-auto size-14 rounded-xl">
      {props.icon ? <AvatarImage src={props.icon} alt="" /> : null}
      <AvatarFallback className={cn("rounded-xl", !props.small && "text-lg")}>{initials(props.name)}</AvatarFallback>
    </Avatar>
  )
}

export function PasswordInput(props: Omit<ComponentProps<typeof InputGroupInput>, "type">) {
  const [shown, setShown] = useState(false)
  return (
    <InputGroup className="h-10 bg-card dark:bg-card">
      <InputGroupInput {...props} type={shown ? "text" : "password"} />
      <InputGroupAddon align="inline-end">
        <InputGroupButton
          size="icon-xs"
          aria-label={shown ? "Hide password" : "Show password"}
          aria-pressed={shown}
          onClick={() => setShown(!shown)}
        >
          {shown ? <IconEyeOff /> : <IconEye />}
        </InputGroupButton>
      </InputGroupAddon>
    </InputGroup>
  )
}

export function FormError(props: { children: ReactNode }) {
  if (!props.children) return null
  return (
    <Alert variant="destructive">
      <IconAlertCircle />
      <AlertDescription>{props.children}</AlertDescription>
    </Alert>
  )
}

export function EmailSummary(props: { email: string; onChange: () => void }) {
  return (
    <div className="flex items-baseline justify-between gap-3 text-sm">
      <p className="min-w-0 font-medium wrap-anywhere">{props.email}</p>
      {actionButton("Change", props.onChange, {
        variant: "link",
        "aria-label": "Change email",
        className: "h-auto shrink-0 p-0 text-muted-foreground hover:text-foreground",
      })}
      <Input type="email" name="email" autoComplete="username" value={props.email} readOnly hidden />
    </div>
  )
}

export function BackButton(props: { onClick: () => void; children?: ReactNode | undefined }) {
  return (
    <Button type="button" variant="ghost" className="self-center text-muted-foreground" onClick={props.onClick}>
      <IconChevronLeft data-icon="inline-start" />
      {props.children ?? "Go back"}
    </Button>
  )
}

const socialIcons = { google: GoogleMark, github: GitHubMark, slack: SlackMark }
type SocialProps = { destination: Destination; before?: () => Promise<unknown> }

function ProviderButton(props: SocialProps & { provider: keyof typeof socialIcons }) {
  const { auth, platform } = RouterContext.useRouterContext()
  const { provider, destination, before } = props
  const redirect = destination.redirect ?? (provider === "slack" ? "/settings/channels/slack?connect=true" : undefined)
  const callbackURL = platform.appUrl + destinationHref({ ...destination, redirect, join: true })
  const Icon = socialIcons[provider]
  const signIn = async () => {
    if (before) await before()
    platform.markSignedIn?.(true)
    await auth.signIn.social({ provider, callbackURL, newUserCallbackURL: callbackURL })
  }
  return (
    <Button type="button" variant="secondary" className="h-10 w-full" onClick={() => void signIn()}>
      <Icon data-icon="inline-start" className={provider === "google" ? "size-4" : undefined} />
      Continue with {AuthForm.providerTitle(provider)}
    </Button>
  )
}

export function GoogleButton(props: SocialProps) {
  return <ProviderButton {...props} provider="google" />
}

const codeFailure = (cause: unknown): AuthError.Failure => ({ code: "UNKNOWN", message: errorMessage(cause) })

export function CodeVerification(props: {
  email: string
  verify: (code: string) => Promise<AuthError.Failure | undefined>
  resend: () => Promise<AuthError.Failure | undefined>
}) {
  const id = useId()
  const [code, setCode] = useState("")
  const [error, setError] = useState("")
  const [verifying, setVerifying] = useState(false)
  const [remaining, setRemaining] = useState<number | null>(AuthForm.resendSeconds)
  const counting = Boolean(remaining)
  useEffect(() => {
    if (!counting) return
    const end = Date.now() + AuthForm.resendSeconds * 1000
    const timer = setInterval(() => setRemaining(Math.max(0, Math.ceil((end - Date.now()) / 1000))), 250)
    return () => clearInterval(timer)
  }, [counting])
  const submit = async (value: string) => {
    if (verifying || value.length !== AuthForm.codeLength) return
    setVerifying(true)
    setError("")
    const failure = await props.verify(value).catch(codeFailure)
    if (!failure) return
    setVerifying(false)
    setError(failure.message)
    if (failure.code === "TOO_MANY_ATTEMPTS" || failure.code === "OTP_EXPIRED") setCode("")
  }
  const resend = async () => {
    setRemaining(null)
    const failure = await props.resend().catch(codeFailure)
    setRemaining(failure ? 0 : AuthForm.resendSeconds)
    setError(failure?.message ?? "")
    if (!failure) setCode("")
  }
  const invalid = Boolean(error) || undefined
  const retry = { disabled: remaining === null, variant: "link" as const, className: "h-auto p-0" }
  const prompt = counting ? (
    <span className="tabular-nums">Resend in 0:{String(remaining).padStart(2, "0")}</span>
  ) : (
    actionButton("Resend code", () => void resend(), retry)
  )
  return (
    <Field data-invalid={invalid}>
      <FieldLabel htmlFor={id} className="flex-col items-start gap-0 font-normal">
        <span className="text-muted-foreground">Enter the code sent to</span>
        <span className="font-medium wrap-anywhere">{props.email}</span>
      </FieldLabel>
      <InputOTP
        id={id}
        maxLength={AuthForm.codeLength}
        value={code}
        // oxlint-disable-next-line jsx-a11y/no-autofocus -- the step exists to take this code
        autoFocus
        readOnly={verifying}
        aria-invalid={invalid}
        aria-describedby={error ? `${id}-error` : undefined}
        onChange={(value) => {
          setCode(value)
          setError("")
        }}
        onComplete={(value: string) => void submit(value)}
      >
        <Digits start={0} />
        <InputOTPSeparator className="mx-1 sm:mx-2" />
        <Digits start={3} />
      </InputOTP>
      <FieldError id={`${id}-error`}>{error}</FieldError>
      <FieldDescription className="flex flex-wrap items-center gap-x-1">
        {verifying ? <Spinner /> : "Didn’t receive a code?"}
        {verifying ? null : prompt}
      </FieldDescription>
    </Field>
  )
}

function Digits({ start }: { start: number }) {
  return (
    <InputOTPGroup className="*:data-[slot=input-otp-slot]:h-12 *:data-[slot=input-otp-slot]:w-10 *:data-[slot=input-otp-slot]:text-xl sm:*:data-[slot=input-otp-slot]:w-11">
      {[start, start + 1, start + 2].map((index) => (
        <InputOTPSlot key={index} index={index} aria-label={`Code digit ${index + 1}`} />
      ))}
    </InputOTPGroup>
  )
}

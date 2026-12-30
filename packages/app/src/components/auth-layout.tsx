import { AuthForm, type AuthError, type AuthSignInProvider } from "@ren/client"
import { useEffect, useId, useState, type ComponentProps, type ReactNode } from "react"
import { useMutation, useQuery } from "@tanstack/react-query"
import { useLocation } from "@tanstack/react-router"
import { IconAlertCircle, IconBrandAppleFilled, IconChevronLeft, IconEye, IconEyeOff } from "@tabler/icons-react"
import { Alert, AlertDescription } from "@ren/ui/alert"
import { Button } from "@ren/ui/button"
import { Link } from "@ren/ui/link"
import { Field, FieldDescription, FieldError, FieldLabel } from "@ren/ui/field"
import { Input } from "@ren/ui/input"
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@ren/ui/input-group"
import { InputOTP, InputOTPGroup, InputOTPSeparator, InputOTPSlot } from "@ren/ui/input-otp"
import { Spinner } from "@ren/ui/spinner"
import { GitHubMark, GoogleMark, SlackMark } from "../icons/brands.js"
import { destinationHref, type Destination } from "../lib/auth.js"
import { RouterContext } from "../lib/router-context.js"
import { Platform } from "../platform/platform.js"

export function AuthLayout(props: {
  title?: ReactNode | undefined
  description?: ReactNode | undefined
  children: ReactNode
  footer?: ReactNode | undefined
  legal?: "browse" | "signup" | false | undefined
}) {
  return (
    <main className="relative flex min-h-svh flex-col bg-background p-6">
      <div className="flex w-full flex-1 flex-col items-center justify-center py-12">
        <div className="flex w-full max-w-80 flex-col gap-8">
          <div className="flex flex-col">
            <h1 className="text-xl/7 font-medium tracking-tight">{props.title ?? AuthForm.title}</h1>
            {props.description === null || props.description === "" ? null : (
              <p className="text-xl/7 tracking-tight text-muted-foreground">
                {props.description ?? AuthForm.description}
              </p>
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
          <LegalFooter purpose={props.legal ?? "browse"} />
        </footer>
      )}
    </main>
  )
}

function LegalFooter(props: { purpose?: "browse" | "signup" | undefined }) {
  return (
    <FieldDescription className="text-center text-xs [&>a]:no-underline [&>a:hover]:text-foreground">
      {props.purpose === "signup" ? AuthForm.signUpAgreement : null}
      <Link href="/terms/" external appearance="plain">
        Terms of Service
      </Link>{" "}
      and{" "}
      <Link href="/privacy/" external appearance="plain">
        Privacy Policy
      </Link>
    </FieldDescription>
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

export interface AuthControl {
  readonly id: string
  readonly "aria-invalid": true | undefined
  readonly "aria-describedby": string | undefined
}

export function AuthField(props: {
  id: string
  label: ReactNode
  labelAction?: ReactNode | undefined
  error: string
  hint?: string | undefined
  children: (control: AuthControl) => ReactNode
}) {
  const errorId = `${props.id}-error`
  const hintId = `${props.id}-hint`
  const hint = props.error ? undefined : props.hint
  const describedBy = props.error ? errorId : hint && hintId
  const label = <FieldLabel htmlFor={props.id}>{props.label}</FieldLabel>
  return (
    <Field data-invalid={props.error !== "" || undefined}>
      {props.labelAction ? (
        <div className="flex items-center justify-between gap-3">
          {label}
          {props.labelAction}
        </div>
      ) : (
        label
      )}
      {props.children({
        id: props.id,
        "aria-invalid": props.error ? true : undefined,
        "aria-describedby": describedBy,
      })}
      {props.error ? <FieldError id={errorId}>{props.error}</FieldError> : null}
      {hint ? <FieldDescription id={hintId}>{hint}</FieldDescription> : null}
    </Field>
  )
}

export function EmailSummary(props: { email: string; onChange: () => void }) {
  return (
    <div className="flex items-baseline justify-between gap-3 text-sm">
      <p className="min-w-0 font-medium break-all">{props.email}</p>
      <Button
        type="button"
        variant="link"
        aria-label="Change email"
        className="h-auto shrink-0 p-0 text-muted-foreground hover:text-foreground"
        onClick={props.onChange}
      >
        Change
      </Button>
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

const socialIcons = { google: GoogleMark, apple: IconBrandAppleFilled, github: GitHubMark, slack: SlackMark }

export function SocialButtons(props: {
  destination: Destination
  providers?: ReadonlyArray<AuthSignInProvider>
  before?: () => Promise<unknown>
}) {
  const { api, auth } = RouterContext.useRouterContext()
  const platform = Platform.usePlatform()
  const here = useLocation({ select: (location) => location.href })
  const back = new URL(`${platform.appUrl}${here}`)
  const error = back.searchParams.get("error")
  back.searchParams.delete("error")
  back.searchParams.delete("error_description")
  const offered = useQuery(api["sign-in"]["sign-in-provider"].list.queryOptions())
  const start = useMutation({
    mutationFn: async (provider: AuthSignInProvider) => {
      const destination =
        provider === "slack"
          ? { ...props.destination, redirect: props.destination.redirect ?? "/settings/channels/slack?connect=true" }
          : props.destination
      const afterAuth = `${platform.appUrl}${destinationHref({ ...destination, join: true })}`
      await props.before?.()
      const result = await auth.signIn.social({
        provider,
        callbackURL: afterAuth,
        newUserCallbackURL: afterAuth,
        errorCallbackURL: back.href,
      })
      if (result.error) throw new Error(result.error.message)
      platform.markSignedIn?.(true)
    },
  })
  const failed =
    start.isError || (start.isIdle && error && error !== "user_cancelled_authorize" && error !== "access_denied")
  return (
    <>
      {(offered.data?.items ?? (["google"] as const)).map((provider) => {
        if (props.providers && !props.providers.includes(provider)) return null
        const Icon = socialIcons[provider]
        return (
          <Button
            key={provider}
            type="button"
            variant="secondary"
            className="h-10 w-full"
            disabled={start.isPending}
            onClick={() => start.mutate(provider)}
          >
            {start.isPending && start.variables === provider ? (
              <Spinner data-icon="inline-start" />
            ) : (
              <Icon data-icon="inline-start" aria-hidden className="size-4" />
            )}
            Continue with {AuthForm.providerTitle(provider)}
          </Button>
        )
      })}
      {failed ? <FormError>Couldn’t sign in. Try again or use another sign-in method.</FormError> : null}
    </>
  )
}

function useCountdown(seconds: number) {
  const [endsAt, setEndsAt] = useState(() => Date.now() + seconds * 1000)
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (now >= endsAt) return
    const timer = setInterval(() => setNow(Date.now()), 250)
    return () => clearInterval(timer)
  }, [now, endsAt])
  return {
    remaining: Math.max(0, Math.ceil((endsAt - now) / 1000)),
    restart: () => {
      setEndsAt(Date.now() + seconds * 1000)
      setNow(Date.now())
    },
  }
}

export function CodeVerification(props: {
  email: string
  verify: (code: string) => Promise<AuthError.Failure | undefined>
  resend: () => Promise<AuthError.Failure | undefined>
}) {
  const id = useId()
  const [code, setCode] = useState("")
  const [error, setError] = useState("")
  const [verifying, setVerifying] = useState(false)
  const [resending, setResending] = useState(false)
  const countdown = useCountdown(AuthForm.resendSeconds)
  const submit = async (value: string) => {
    if (verifying || value.length !== AuthForm.codeLength) return
    setVerifying(true)
    setError("")
    const failure = await props.verify(value)
    if (!failure) return
    setVerifying(false)
    setError(failure.message)
    if (failure.code === "TOO_MANY_ATTEMPTS" || failure.code === "OTP_EXPIRED") setCode("")
  }
  const resend = async () => {
    setResending(true)
    const failure = await props.resend()
    setResending(false)
    if (failure) {
      setError(failure.message)
      return
    }
    setCode("")
    setError("")
    countdown.restart()
  }
  return (
    <Field data-invalid={error !== "" || undefined}>
      <FieldLabel htmlFor={id} className="flex-col items-start gap-0 font-normal">
        <span className="text-muted-foreground">Enter the code sent to</span>
        <span className="font-medium break-all">{props.email}</span>
      </FieldLabel>
      <InputOTP
        id={id}
        maxLength={AuthForm.codeLength}
        value={code}
        // oxlint-disable-next-line jsx-a11y/no-autofocus -- the step exists to take this code
        autoFocus
        readOnly={verifying}
        aria-invalid={error !== "" || undefined}
        onChange={(next) => {
          setCode(next)
          setError("")
        }}
        onComplete={(value: string) => void submit(value)}
      >
        <InputOTPGroup className="*:data-[slot=input-otp-slot]:h-12 *:data-[slot=input-otp-slot]:w-10 *:data-[slot=input-otp-slot]:text-xl sm:*:data-[slot=input-otp-slot]:w-11">
          {[0, 1, 2].map((index) => (
            <InputOTPSlot key={index} index={index} aria-label={`Code digit ${index + 1}`} />
          ))}
        </InputOTPGroup>
        <InputOTPSeparator className="mx-1 sm:mx-2" />
        <InputOTPGroup className="*:data-[slot=input-otp-slot]:h-12 *:data-[slot=input-otp-slot]:w-10 *:data-[slot=input-otp-slot]:text-xl sm:*:data-[slot=input-otp-slot]:w-11">
          {[3, 4, 5].map((index) => (
            <InputOTPSlot key={index} index={index} aria-label={`Code digit ${index + 1}`} />
          ))}
        </InputOTPGroup>
      </InputOTP>
      {error ? <FieldError>{error}</FieldError> : null}
      <FieldDescription className="flex flex-wrap items-center gap-x-1">
        {verifying ? <Spinner /> : "Didn’t receive a code?"}
        {!verifying && countdown.remaining > 0 ? (
          <span className="tabular-nums">Resend in 0:{String(countdown.remaining).padStart(2, "0")}</span>
        ) : null}
        {!verifying && countdown.remaining <= 0 ? (
          <Button
            type="button"
            variant="link"
            className="h-auto p-0"
            disabled={resending}
            onClick={() => void resend()}
          >
            Resend code
          </Button>
        ) : null}
      </FieldDescription>
    </Field>
  )
}

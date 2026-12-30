import { useState } from "react"
import { AuthForm } from "@ren/client"
import { IconBrandAppleFilled } from "@tabler/icons-react"
import type { Channel } from "@ren/schema/channel"
import { useQuery } from "@tanstack/react-query"
import { Button } from "@ren/ui/button"
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@ren/ui/dialog"
import { Field, FieldDescription, FieldError, FieldLabel } from "@ren/ui/field"
import { Input } from "@ren/ui/input"
import { Spinner } from "@ren/ui/spinner"
import { ChannelMark } from "./channel-mark.js"
import { errorMessage } from "../lib/errors.js"
import { RouterContext } from "../lib/router-context.js"
import { useMe } from "../lib/use-me.js"

export function useIdentityCheck(provider: Channel.Provider) {
  const { api, platform } = RouterContext.useRouterContext()
  const me = useMe()
  const status = useQuery({ ...api["github-account"].get.queryOptions(), enabled: provider === "github" })
  const [asking, setAsking] = useState(false)
  return {
    required: provider === "github" && status.data !== undefined && !status.data.linked && !status.data.recentSignIn,
    asking,
    setAsking,
    returnTo: `${platform.appUrl}/settings/channels/github?org=${encodeURIComponent(me.organization.id)}`,
  }
}

export function ConfirmIdentityDialog(props: {
  open: boolean
  onOpenChange: (open: boolean) => void
  returnTo: string
  onConfirmed: () => void
}) {
  const { api, auth, queryClient } = RouterContext.useRouterContext()
  const me = useMe()
  const methods =
    useQuery({
      ...api["github-account"].get.queryOptions(),
      enabled: props.open,
      select: (found) => found.signInMethods,
    }).data ?? []
  const [password, setPassword] = useState("")
  const [sent, setSent] = useState(false)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState<string>()
  const confirmed = async () => {
    await auth.organization.setActive({ organizationId: me.organization.id })
    // ast-grep-ignore: no-manual-invalidation -- signing in again goes through Better Auth
    await queryClient.invalidateQueries({ queryKey: api["github-account"].get.queryKey() })
    setPassword("")
    setSent(false)
    props.onConfirmed()
  }
  const attempt = (
    work: () => Promise<{ readonly error: { readonly message?: string | undefined } | null }>,
    onSuccess: () => unknown,
  ) => {
    setBusy(true)
    setFailed(undefined)
    void work()
      .then((result) =>
        result.error ? setFailed(result.error.message ?? "That didn’t work. Try again.") : onSuccess(),
      )
      .catch((error: unknown) => setFailed(errorMessage(error)))
      .finally(() => setBusy(false))
  }
  const socials = methods.filter((method) => method !== "password" && method !== "email")
  return (
    <Dialog open={props.open} onOpenChange={(open) => (busy ? undefined : props.onOpenChange(open))}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Confirm it’s you</DialogTitle>
          <DialogDescription>
            Sign in again before you change how you sign in to Ren. You’ll come back to this page.
          </DialogDescription>
        </DialogHeader>
        {socials.map((method) => (
          <Button
            key={method}
            variant="secondary"
            disabled={busy}
            onClick={() =>
              attempt(
                () =>
                  auth.signIn.social({
                    provider: method,
                    callbackURL: props.returnTo,
                    errorCallbackURL: props.returnTo,
                  }),
                () => undefined,
              )
            }
          >
            {method === "apple" ? <IconBrandAppleFilled data-icon="inline-start" aria-hidden /> : null}
            {method === "slack" || method === "github" ? (
              <ChannelMark provider={method} data-icon="inline-start" />
            ) : null}
            Continue with {AuthForm.providerTitle(method)}
          </Button>
        ))}
        {methods.includes("password") ? (
          <form
            className="flex flex-col gap-3"
            onSubmit={(event) => {
              event.preventDefault()
              attempt(() => auth.signIn.email({ email: me.user.email, password }), confirmed)
            }}
          >
            <Field>
              <FieldLabel htmlFor="confirm-password">Password</FieldLabel>
              <Input
                id="confirm-password"
                type="password"
                autoComplete="current-password"
                value={password}
                disabled={busy}
                onChange={(event) => setPassword(event.target.value)}
              />
            </Field>
            <Button type="submit" disabled={busy || password.length === 0}>
              {busy ? <Spinner data-icon="inline-start" /> : null}
              Confirm with password
            </Button>
          </form>
        ) : null}
        {methods.includes("email") ? (
          <EmailCodeForm
            email={me.user.email}
            sent={sent}
            busy={busy}
            onSubmit={(code) => {
              if (sent) return attempt(() => auth.signIn.emailOtp({ email: me.user.email, otp: code }), confirmed)
              setBusy(true)
              setFailed(undefined)
              void auth.emailOtp
                .sendVerificationOtp({ email: me.user.email, type: "sign-in" })
                .then((result) =>
                  result.error ? setFailed(result.error.message ?? "Couldn’t send a code. Try again.") : setSent(true),
                )
                .finally(() => setBusy(false))
            }}
          />
        ) : null}
        {failed ? <FieldError>{failed}</FieldError> : null}
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />} disabled={busy}>
            Cancel
          </DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function EmailCodeForm(props: { email: string; sent: boolean; busy: boolean; onSubmit: (code: string) => void }) {
  const [code, setCode] = useState("")
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault()
        props.onSubmit(code)
      }}
    >
      {props.sent ? (
        <Field>
          <FieldLabel htmlFor="confirm-code">Code</FieldLabel>
          <Input
            id="confirm-code"
            inputMode="numeric"
            autoComplete="one-time-code"
            value={code}
            disabled={props.busy}
            onChange={(event) => setCode(event.target.value)}
          />
          <FieldDescription>We sent a code to {props.email}.</FieldDescription>
        </Field>
      ) : null}
      <Button
        type="submit"
        variant={props.sent ? "default" : "outline"}
        disabled={props.busy || (props.sent && code.length === 0)}
      >
        {props.busy ? <Spinner data-icon="inline-start" /> : null}
        {props.sent ? "Confirm with code" : "Email me a code"}
      </Button>
    </form>
  )
}

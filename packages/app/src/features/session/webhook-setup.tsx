import { useId, useState, useTransition } from "react"
import type { WebhookInfo, WebhookTested } from "@ren/client"
import type { WebhookSetup } from "@ren/chat/webhook-setup"
import { useMutation, useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { IconBrowser, IconCircleCheck, IconCopy, IconWebhook } from "@tabler/icons-react"
import { Button, buttonVariants } from "@ren/ui/button"
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@ren/ui/card"
import { Field, FieldError, FieldLabel } from "@ren/ui/field"
import { Input } from "@ren/ui/input"
import { Spinner } from "@ren/ui/spinner"
import { toast } from "@ren/ui/sonner"
import { RouterContext } from "../../lib/router-context.js"
import { Webhooks } from "../../lib/webhooks.js"

type Prompt = ((text: string) => void) | undefined

function CopySecret(props: { id: string }) {
  const { api } = RouterContext.useRouterContext()
  const reveal = useMutation({ ...api.webhook.revealSigningSecret.mutationOptions(), gcTime: 0 })
  return (
    <Button
      variant="outline"
      size="sm"
      disabled={reveal.isPending}
      onClick={() =>
        reveal.mutate(
          { id: props.id },
          {
            onSuccess: (result) =>
              void navigator.clipboard.writeText(result.secret).then(
                () => toast.success("Signing secret copied"),
                () => toast.error("Allow clipboard access and try again."),
              ),
            onError: () => toast.error("Couldn’t copy the signing secret. Check your access and try again."),
            onSettled: () => reveal.reset(),
          },
        )
      }
    >
      {reveal.isPending ? <Spinner data-icon="inline-start" /> : <IconCopy data-icon="inline-start" />}
      Copy secret
    </Button>
  )
}

function SaveSecret(props: { hook: WebhookInfo }) {
  const { api } = RouterContext.useRouterContext()
  const id = useId()
  const [value, setValue] = useState("")
  const save = useMutation({ ...api.webhook.setSigningSecret.mutationOptions(), gcTime: 0 })
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        if (save.isPending || !value.trim()) return
        save.mutate(
          { id: props.hook.id, secret: value.trim() },
          {
            onSuccess: () => {
              setValue("")
              save.reset()
              toast.success("Signing secret saved")
            },
          },
        )
      }}
    >
      <Field data-invalid={save.isError}>
        <FieldLabel htmlFor={id}>{props.hook.hasSigningSecret ? "New signing secret" : "Signing secret"}</FieldLabel>
        <div className="flex flex-wrap items-center gap-2">
          <Input
            id={id}
            type="password"
            autoComplete="new-password"
            className="min-w-36 flex-1"
            placeholder={`Paste from ${props.hook.preset?.appName ?? "the provider"}`}
            aria-invalid={save.isError}
            disabled={save.isPending}
            value={value}
            onChange={(event) => setValue(event.target.value)}
          />
          <Button type="submit" size="sm" disabled={!value.trim() || save.isPending}>
            {save.isPending ? <Spinner data-icon="inline-start" /> : null}
            {props.hook.hasSigningSecret ? "Replace secret" : "Save secret"}
          </Button>
        </div>
        {save.isError ? <FieldError>Couldn’t save the secret. Check your access and try again.</FieldError> : null}
      </Field>
    </form>
  )
}

const outcome = (result: WebhookTested | undefined) => {
  if (!result) return "No delivery yet. Send the selected event, then verify again."
  if (result.broken) return "The event format didn’t match. Check the webhook settings."
  if (result.outcome === "rejected") return "Signature check failed. Check the secret and send a new event."
  if (result.outcome !== "passed") return "That delivery would not start a chat. Send a fresh matching event."
  return "Delivery verified. Ren can now recognize this event."
}

interface SetupProps {
  hook: WebhookInfo
  onPrompt: Prompt
  refresh: () => Promise<WebhookInfo | undefined>
}

function useDeliveryTest(props: SetupProps) {
  const { api } = RouterContext.useRouterContext()
  const hook = props.hook
  const test = useMutation(api.webhook.test.mutationOptions())
  const [notice, setNotice] = useState("")
  const [checking, startCheck] = useTransition()
  const ready = Webhooks.canGoLive(hook)
  const result = test.data?.items.find((item) => item.requestId === hook.lastRequest?.id)
  const verified = result?.outcome === "passed" && !result.broken
  const verify = () =>
    startCheck(async () => {
      setNotice("")
      test.reset()
      const latest = await props.refresh()
      if (!latest) return setNotice("Couldn’t refresh the webhook. Try again.")
      const last = latest.lastRequest
      if (!last) return setNotice(outcome(undefined))
      const updated = Math.max(Date.parse(latest.updatedAt), Date.parse(latest.preset?.updatedAt ?? latest.createdAt))
      if (Date.parse(last.receivedAt) < updated) return setNotice("Send a new event after changing the webhook.")
      test.mutate({ id: hook.id, requestIds: [last.id] })
    })
  const status = test.isError ? "Couldn’t test the delivery. Try again." : notice
  return { verify, verified, ready, busy: checking || test.isPending, status: status || (result && outcome(result)) }
}

function SetupActions(props: SetupProps) {
  const hook = props.hook
  const test = useDeliveryTest(props)
  return (
    <CardFooter className="flex-wrap justify-between gap-2">
      {test.status ? (
        <output className="flex basis-full items-center gap-1.5 text-sm text-muted-foreground">
          {test.verified ? <IconCircleCheck className="size-4 shrink-0" /> : null}
          {test.status}
        </output>
      ) : null}
      {props.onPrompt && !test.verified ? (
        <Button
          size="sm"
          variant="outline"
          disabled={test.busy}
          onClick={() =>
            props.onPrompt?.(
              `Use @ren-browser to finish setup for webhook ${hook.id}. Reuse this webhook and pause for sign-in or secret entry.`,
            )
          }
        >
          <IconBrowser data-icon="inline-start" />
          Set up with Browser
        </Button>
      ) : null}
      <Button
        size="sm"
        variant={test.verified ? "outline" : "default"}
        disabled={!test.ready || test.busy}
        onClick={test.verify}
      >
        {test.busy ? <Spinner data-icon="inline-start" /> : null}
        {test.verified ? "Verify again" : "Verify connection"}
      </Button>
      {test.verified && props.onPrompt ? (
        <Button
          size="sm"
          onClick={() =>
            props.onPrompt?.(
              `I verified a delivery for webhook ${hook.id}. Check its source and continue setup in Debug.`,
            )
          }
        >
          Continue setup
        </Button>
      ) : null}
    </CardFooter>
  )
}

function SetupFields(props: { hook: WebhookInfo }) {
  const hook = props.hook
  const [editing, setEditing] = useState(false)
  const needsSecret = Webhooks.needsSecret(hook.parser)
  const provider = hook.preset?.secret === "provider"
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          variant="outline"
          onClick={() =>
            void navigator.clipboard.writeText(hook.url).then(
              () => toast.success("URL copied"),
              () => toast.error("Allow clipboard access and try again."),
            )
          }
        >
          <IconCopy data-icon="inline-start" />
          Copy URL
        </Button>
        {needsSecret && hook.hasSigningSecret ? (
          <>
            {provider ? (
              <Button size="sm" variant="outline" onClick={() => setEditing((current) => !current)}>
                {editing ? "Cancel" : "Change secret"}
              </Button>
            ) : (
              <CopySecret id={hook.id} />
            )}
            <span className="text-xs text-muted-foreground">Signing secret set</span>
          </>
        ) : null}
      </div>
      {needsSecret && (!hook.hasSigningSecret || editing) ? <SaveSecret hook={hook} /> : null}
    </>
  )
}

function SetupBody(props: SetupProps) {
  const hook = props.hook
  if (!hook.parser) return <CardContent>The webhook preset is no longer available.</CardContent>
  return (
    <>
      <CardContent className="flex flex-col gap-3">
        <p className="text-pretty whitespace-pre-wrap text-muted-foreground">
          {hook.preset?.setup ?? "Add this URL to the provider’s webhook settings and send a matching event."}
        </p>
        <SetupFields key={hook.updatedAt} hook={hook} />
      </CardContent>
      <SetupActions key={`${hook.updatedAt}:${hook.preset?.updatedAt}`} {...props} />
    </>
  )
}

export function WebhookSetupCard(props: { request: WebhookSetup.Reference; onPrompt: Prompt }) {
  const { api } = RouterContext.useRouterContext()
  const query = useQuery({ ...api.webhook.get.queryOptions({ idOrSlug: props.request.id }), staleTime: 0, gcTime: 0 })
  const hook = query.data
  if (query.isPending) return <output className="text-sm text-muted-foreground">Loading webhook…</output>
  if (
    query.isError ||
    !hook ||
    hook.id !== props.request.id ||
    hook.spaceId !== props.request.spaceId ||
    hook.archivedAt
  )
    return (
      <p className="text-sm text-muted-foreground">
        This webhook is unavailable. Check your space access or ask Ren to reopen setup.
      </p>
    )
  const live = hook.mode === "live"
  return (
    <Card size="sm" className="w-full max-w-lg">
      <CardHeader>
        <CardTitle className="flex min-w-0 items-center gap-2">
          <IconWebhook className="size-4 shrink-0" />
          {hook.name}
        </CardTitle>
        <CardDescription>{live ? "Live" : "Debug · Test deliveries won’t start work"}</CardDescription>
        <CardAction>
          <Link
            to="/spaces/$spaceId/automations/webhooks/$webhookId"
            params={{ spaceId: hook.spaceId, webhookId: hook.id }}
            className={buttonVariants({ variant: "ghost", size: "sm" })}
          >
            Settings
          </Link>
        </CardAction>
      </CardHeader>
      {!live ? (
        <SetupBody
          hook={hook}
          onPrompt={props.onPrompt}
          refresh={async () => {
            const fresh = await query.refetch()
            return fresh.isSuccess ? fresh.data : undefined
          }}
        />
      ) : null}
    </Card>
  )
}

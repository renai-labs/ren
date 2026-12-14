import { useId, useState, useTransition, type ReactNode } from "react"
import type { WebhookInfo, WebhookTested } from "@ren/client"
import type { WebhookSetup } from "@ren/chat/webhook-setup"
import { useMutation, useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { IconCheck, IconChevronDown, IconCopy, IconSettings, IconWebhook } from "@tabler/icons-react"
import { Button, buttonVariants } from "@ren/ui/button"
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@ren/ui/dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@ren/ui/dropdown-menu"
import { Field, FieldError, FieldLabel } from "@ren/ui/field"
import { Input } from "@ren/ui/input"
import { Loading } from "@ren/ui/loading"
import { Spinner } from "@ren/ui/spinner"
import { toast } from "@ren/ui/sonner"
import { AppIcon } from "../../components/app-icon.js"
import { StatusDot } from "../../components/status-dot.js"
import { RouterContext } from "../../lib/router-context.js"
import { Webhooks } from "../../lib/webhooks.js"
import { Platform } from "../../platform/platform.js"

type Prompt = ((text: string) => void) | undefined

function WebhookIcon(props: { preset: WebhookInfo["preset"] }) {
  const { api } = RouterContext.useRouterContext()
  const app = useQuery({
    ...api.app.get.queryOptions({ idOrSlug: props.preset?.appId ?? "" }),
    enabled: Boolean(props.preset),
    select: (info) => info.icon,
  })
  return props.preset ? (
    <AppIcon name={props.preset.appName} icon={app.data} size="lg" />
  ) : (
    <span className="flex size-10 shrink-0 items-center justify-center rounded-lg border bg-background">
      <IconWebhook className="size-5" />
    </span>
  )
}

function Row(props: {
  name: string
  preset: WebhookInfo["preset"]
  status?: string | undefined
  ready?: boolean
  children: ReactNode
}) {
  const app = props.preset?.appName
  const event = app && props.name.startsWith(`${app} `) ? props.name.slice(app.length + 1).trim() : props.name
  return (
    <div className="flex items-center gap-3 p-3">
      <WebhookIcon preset={props.preset} />
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="truncate font-medium">{props.status ? props.name : (app ?? "Webhook")}</span>
        {props.status ? (
          <output className="flex items-center gap-2 text-sm text-muted-foreground">
            <StatusDot status={props.ready ? "connected" : "missing"} />
            {props.status}
          </output>
        ) : (
          <span className="truncate text-sm text-muted-foreground">
            {event.charAt(0).toUpperCase() + event.slice(1)}
          </span>
        )}
      </div>
      {props.children}
    </div>
  )
}

function CopyValue(props: { hook: WebhookInfo; label: "Copy URL" | "Copy secret" }) {
  const { api } = RouterContext.useRouterContext()
  const write = Platform.usePlatform().writeClipboardText
  const reveal = useMutation({ ...api.webhook.revealSigningSecret.mutationOptions(), gcTime: 0 })
  const [copied, setCopied] = useState(false)
  const copy = (value: string) =>
    void write?.(value).then(
      () => {
        setCopied(true)
        window.setTimeout(() => setCopied(false), 1800)
      },
      () => toast.error("Allow clipboard access and try again."),
    )
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      aria-label={copied ? "Copied" : props.label}
      className="min-w-20"
      disabled={!write || reveal.isPending}
      onClick={() => {
        if (props.label === "Copy URL") return copy(props.hook.url)
        reveal.mutate(
          { id: props.hook.id },
          {
            onSuccess: (result) => copy(result.secret),
            onError: () => toast.error("Couldn’t copy the signing secret. Check your access and try again."),
            onSettled: () => reveal.reset(),
          },
        )
      }}
    >
      {copied ? <IconCheck data-icon="inline-start" className="text-chart-2" /> : <IconCopy data-icon="inline-start" />}
      <span aria-live="polite">{copied ? "Copied" : "Copy"}</span>
    </Button>
  )
}

const outcome = (result: WebhookTested | undefined) => {
  if (!result) return "No delivery yet. Send a test event and try again."
  if (result.broken) return "The event format didn’t match. Check the webhook settings."
  if (result.outcome === "rejected") return "Check the signing secret and send a new event."
  if (result.outcome !== "passed") return "That event didn’t match. Send the selected event and try again."
  return ""
}

interface SetupProps {
  hook: WebhookInfo
  onPrompt: Prompt
  refresh: () => Promise<WebhookInfo | undefined>
}

const currentDelivery = (hook: WebhookInfo) => {
  const updated = Math.max(Date.parse(hook.updatedAt), Date.parse(hook.preset?.updatedAt ?? hook.createdAt))
  return hook.lastRequest && Date.parse(hook.lastRequest.receivedAt) >= updated ? hook.lastRequest.id : undefined
}

function useDeliveryTest(props: SetupProps) {
  const { api } = RouterContext.useRouterContext()
  const test = useMutation(api.webhook.test.mutationOptions())
  const [notice, setNotice] = useState("")
  const [checking, startCheck] = useTransition()
  const request = currentDelivery(props.hook)
  const result = test.data?.items.find((item) => item.requestId === request)
  const verified = result?.outcome === "passed" && !result.broken
  const verify = () =>
    startCheck(async () => {
      setNotice("")
      test.reset()
      const latest = await props.refresh()
      if (!latest) return setNotice("Couldn’t refresh the webhook. Try again.")
      const last = currentDelivery(latest)
      if (!last)
        return setNotice(latest.lastRequest ? "Send a new event after changing the webhook." : outcome(undefined))
      test.mutate({ id: latest.id, requestIds: [last] })
    })
  const status = test.isError ? "Couldn’t test the delivery. Try again." : notice
  return { verify, verified, busy: checking || test.isPending, status: status || (result && outcome(result)) }
}

function SetupForm(props: { hook: WebhookInfo; test: ReturnType<typeof useDeliveryTest> }) {
  const hook = props.hook
  const id = useId()
  const { api } = RouterContext.useRouterContext()
  const save = useMutation({ ...api.webhook.setSigningSecret.mutationOptions(), gcTime: 0 })
  const [value, setValue] = useState("")
  const [editing, setEditing] = useState(!Webhooks.canGoLive(hook))
  const busy = props.test.busy || save.isPending
  return (
    <form
      className="flex flex-col gap-5"
      onSubmit={(event) => {
        event.preventDefault()
        if (busy) return
        if (!editing) return props.test.verify()
        if (!value.trim()) return
        save.mutate(
          { id: hook.id, secret: value.trim() },
          {
            onSuccess: () => {
              setValue("")
              setEditing(false)
              save.reset()
            },
          },
        )
      }}
    >
      <div className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2">
          <span className="font-medium">Webhook URL</span>
          <CopyValue hook={hook} label="Copy URL" />
        </div>
        {editing ? (
          <Field data-invalid={save.isError}>
            <FieldLabel htmlFor={id}>Signing secret</FieldLabel>
            <Input
              id={id}
              type="password"
              autoComplete="new-password"
              aria-invalid={save.isError}
              disabled={busy}
              value={value}
              onChange={(event) => setValue(event.target.value)}
            />
            {save.isError ? <FieldError>Couldn’t save the secret. Check your access and try again.</FieldError> : null}
          </Field>
        ) : (
          <SecretRow hook={hook} onEdit={() => setEditing(true)} />
        )}
        {!editing ? (
          <output className="text-pretty text-muted-foreground empty:hidden">{props.test.status}</output>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2">
        <DialogClose render={<Button type="button" variant="outline" disabled={busy} />}>Cancel</DialogClose>
        <Button type="submit" disabled={busy || (editing && !value.trim())}>
          {busy ? <Spinner data-icon="inline-start" /> : null}
          {editing ? "Save secret" : "Verify connection"}
        </Button>
      </div>
    </form>
  )
}

function SecretRow(props: { hook: WebhookInfo; onEdit: () => void }) {
  if (!Webhooks.needsSecret(props.hook.parser)) return null
  return (
    <div className="flex items-center justify-between gap-2">
      <span className="font-medium">Signing secret</span>
      {props.hook.preset?.secret === "provider" ? (
        <Button type="button" variant="outline" size="sm" onClick={props.onEdit}>
          Change secret
        </Button>
      ) : (
        <CopyValue hook={props.hook} label="Copy secret" />
      )}
    </div>
  )
}

function SetupMenu(props: { name: string; automatic: () => void; manual: () => void }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button size="sm" aria-label={`Set up ${props.name}`} />}>
        Set up
        <IconChevronDown data-icon="inline-end" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-auto min-w-48 motion-reduce:animate-none">
        <DropdownMenuGroup>
          <DropdownMenuItem onClick={props.automatic}>
            <IconWebhook />
            Set up automatically
          </DropdownMenuItem>
          <DropdownMenuItem onClick={props.manual}>
            <IconSettings />
            Do it manually
          </DropdownMenuItem>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function Setup(props: SetupProps) {
  const hook = props.hook
  const test = useDeliveryTest(props)
  const [open, setOpen] = useState(false)
  const send = (prompt: string) => {
    setOpen(false)
    props.onPrompt?.(prompt)
  }
  const automatic = () => send(`Set up webhook ${hook.id} automatically. Keep it in Debug.`)
  const next = () => send(`I verified a delivery for webhook ${hook.id}. Check its source and continue setup in Debug.`)
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <Row
        name={hook.name}
        preset={hook.preset}
        ready={test.verified}
        status={test.verified ? "Verified · Not live" : undefined}
      >
        {props.onPrompt && !test.verified ? (
          <SetupMenu name={hook.name} automatic={automatic} manual={() => setOpen(true)} />
        ) : (
          <DialogTrigger
            render={<Button size="sm" aria-label={`${test.verified ? "Review" : "Set up"} ${hook.name}`} />}
          >
            {test.verified ? "Review" : "Set up"}
          </DialogTrigger>
        )}
      </Row>
      <DialogContent className="gap-5 p-5 motion-reduce:animate-none">
        <DialogHeader className="flex-row items-center gap-3 pr-6">
          <WebhookIcon preset={hook.preset} />
          <div className="min-w-0">
            <DialogTitle className="wrap-anywhere">{hook.name}</DialogTitle>
            <DialogDescription>
              {test.verified ? "Delivery verified. The webhook is still in Debug." : "Test events won’t start a chat."}
            </DialogDescription>
          </div>
        </DialogHeader>
        {test.verified ? (
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={test.verify}>
              Verify again
            </Button>
            {props.onPrompt ? <Button onClick={next}>Continue setup</Button> : null}
          </div>
        ) : (
          <SetupForm key={hook.updatedAt} hook={hook} test={test} />
        )}
      </DialogContent>
    </Dialog>
  )
}

function WebhookRow(props: { request: WebhookSetup.Reference; onPrompt: Prompt }) {
  const { api } = RouterContext.useRouterContext()
  const query = useQuery({ ...api.webhook.get.queryOptions({ idOrSlug: props.request.id }), staleTime: 0, gcTime: 0 })
  const hook = query.data
  if (query.isPending)
    return (
      <Loading label="Loading webhook">
        <Row name="Webhook" preset={null} status="Awaiting setup">
          <Button size="sm" disabled>
            Set up
          </Button>
        </Row>
      </Loading>
    )
  if (
    query.isError ||
    !hook ||
    hook.id !== props.request.id ||
    hook.spaceId !== props.request.spaceId ||
    hook.archivedAt
  )
    return <p className="p-3 text-sm text-muted-foreground">Webhook unavailable. Check your space access.</p>
  const live = hook.mode === "live"
  if (live || !hook.parser)
    return (
      <Row name={hook.name} preset={hook.preset} status={live ? "Live" : "Preset unavailable"} ready={live}>
        <Link
          to="/spaces/$spaceId/automations/webhooks/$webhookId"
          params={{ spaceId: hook.spaceId, webhookId: hook.id }}
          className={buttonVariants({ variant: "outline", size: "sm" })}
        >
          View
        </Link>
      </Row>
    )
  return (
    <Setup
      hook={hook}
      onPrompt={props.onPrompt}
      refresh={async () => {
        const fresh = await query.refetch()
        return fresh.isSuccess ? fresh.data : undefined
      }}
    />
  )
}

export function WebhookSetupCard(props: { requests: ReadonlyArray<WebhookSetup.Reference>; onPrompt: Prompt }) {
  return (
    <div className="w-full max-w-lg divide-y rounded-xl border bg-card">
      {props.requests.map((request) => (
        <WebhookRow key={request.id} request={request} onPrompt={props.onPrompt} />
      ))}
    </div>
  )
}

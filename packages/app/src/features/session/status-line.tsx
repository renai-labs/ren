import type { ReactNode } from "react"
import { useMutation, useQuery } from "@tanstack/react-query"
import { IconAlertCircle, IconClock, IconInfoCircle } from "@tabler/icons-react"
import { cn } from "cn"
import { SessionState, type ChatSession } from "@ren/chat"
import { ChatReact } from "@ren/chat/react"
import type { SessionHandInfo } from "@ren/client"
import type { Session } from "@ren/schema/session"
import type { SessionModel } from "@ren/schema/session/model"
import { Alert, AlertDescription, AlertTitle } from "@ren/ui/alert"
import { Button } from "@ren/ui/button"
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@ren/ui/popover"
import { Spinner } from "@ren/ui/spinner"
import { toast } from "@ren/ui/sonner"
import { ModelButton } from "../../components/model-picker.js"
import { errorMessage } from "../../lib/errors.js"
import { RouterContext } from "../../lib/router-context.js"
import { useNow } from "../../lib/use-now.js"

const icons: Record<SessionState.Shown["tone"], ReactNode> = {
  busy: <Spinner />,
  warn: <IconClock />,
  error: <IconAlertCircle />,
  info: <IconInfoCircle />,
}

const colors: Record<SessionState.Shown["tone"], string> = {
  busy: "",
  warn: "*:[svg]:text-chart-3",
  error: "*:[svg]:text-destructive",
  info: "",
}

function Details(props: { reason: string }) {
  return (
    <Popover>
      <PopoverTrigger render={<Button variant="ghost" size="sm" />}>Details</PopoverTrigger>
      <PopoverContent side="top" align="end" className="w-80">
        <PopoverTitle>Startup error</PopoverTitle>
        <p className="max-h-40 overflow-y-auto overscroll-contain font-mono text-xs/5 break-all whitespace-pre-wrap text-muted-foreground">
          {props.reason}
        </p>
      </PopoverContent>
    </Popover>
  )
}

function RetryDevice(props: { root: Session.ID }) {
  const { api, queryClient } = RouterContext.useRouterContext()
  const retry = useMutation({
    ...api.chat.retryHand.mutationOptions(),
    // ast-grep-ignore: no-manual-invalidation -- a chat mutation refreshes nothing by itself, because it would also read the models again; chat.retryHand changes only the state
    onSuccess: () => queryClient.refetchQueries(api.chat.state.queryOptions({ id: props.root })),
  })
  return (
    <Button
      variant="outline"
      size="sm"
      disabled={retry.isPending}
      onClick={() =>
        retry.mutate(
          { id: props.root },
          { onError: (error) => toast.error("Couldn’t retry the device", { description: errorMessage(error) }) },
        )
      }
    >
      Retry
    </Button>
  )
}

function CancelMove(props: { root: Session.ID; moveId: NonNullable<SessionHandInfo["move"]>["id"] }) {
  const { api, queryClient } = RouterContext.useRouterContext()
  const cancel = useMutation({
    ...api.chat.cancelMove.mutationOptions(),
    // ast-grep-ignore: no-manual-invalidation -- a chat mutation refreshes nothing by itself, because it would also read the models again; chat.cancelMove changes only the state. Also after an error: the chat can have moved already
    onSettled: () => queryClient.refetchQueries(api.chat.state.queryOptions({ id: props.root })),
  })
  return (
    <Button
      variant="outline"
      size="sm"
      disabled={cancel.isPending}
      onClick={() =>
        cancel.mutate(
          { id: props.root, moveId: props.moveId },
          { onError: (error) => toast.error("Couldn’t cancel the move", { description: errorMessage(error) }) },
        )
      }
    >
      Cancel move
    </Button>
  )
}

interface Models {
  readonly choices: ReadonlyArray<SessionModel.Choice>
  readonly value: SessionModel.Ref | undefined
  readonly onChanged: (model: SessionModel.Ref) => void
}

function ClaudeActions(props: { root: Session.ID; models: Models | undefined }) {
  const retry = useMutation({ mutationFn: ChatReact.useRetryClaude(props.root) })
  const change = useMutation({ mutationFn: ChatReact.useSwitchModel(props.root) })
  const models = props.models
  return (
    <>
      {models ? (
        <ModelButton
          models={models.choices}
          value={models.value}
          disabled={change.isPending}
          onChange={(model) =>
            change.mutate(model, {
              onSuccess: () => models.onChanged(model),
              onError: (error) => toast.error("Couldn’t change the model", { description: errorMessage(error) }),
            })
          }
        >
          Change model
        </ModelButton>
      ) : null}
      <Button
        variant="outline"
        size="sm"
        disabled={retry.isPending}
        onClick={() =>
          retry.mutate(undefined, {
            onError: (error) => toast.error("Couldn’t retry Claude", { description: errorMessage(error) }),
          })
        }
      >
        Retry
      </Button>
    </>
  )
}

interface Actions {
  readonly models: Models | undefined
  readonly onNew: (() => void) | undefined
  readonly onRetry: () => void
  readonly onRetryNow: () => void
}

function LineActions(props: Actions & { line: NonNullable<ReturnType<typeof SessionState.line>>; root: Session.ID }) {
  const line = props.line
  if (line.state === "cannotStart" && props.onNew)
    return (
      <Button variant="outline" size="sm" onClick={props.onNew}>
        New chat
      </Button>
    )
  if (line.state === "startFailed" || line.state === "stopped")
    return (
      <>
        {line.state === "startFailed" ? <Details reason={line.reason} /> : null}
        <Button variant="outline" size="sm" onClick={props.onRetry}>
          Retry
        </Button>
      </>
    )
  if (line.state === "reconnecting")
    return (
      <Button variant="outline" size="sm" onClick={props.onRetryNow}>
        Try now
      </Button>
    )
  if (line.state === "claudeFailed") return <ClaudeActions root={props.root} models={props.models} />
  return line.state === "handFailed" && line.retryAt ? <RetryDevice root={props.root} /> : null
}

export function StatusLine(
  props: Actions & {
    root: Session.ID
    boot: ChatSession.Boot | undefined
    hand: SessionHandInfo | undefined
    working: boolean
  },
) {
  const now = useNow(1000)
  const line = SessionState.line({
    boot: props.boot,
    hand: props.hand,
    live: ChatReact.useLive(props.root),
    connection: ChatReact.useReconnecting(props.root),
    isWorking: props.working,
    now,
  })
  const { api } = RouterContext.useRouterContext()
  const providers = useQuery({
    ...api.machineProvider.brains.queryOptions(),
    enabled: line?.state === "brainChanging",
  }).data
  if (!line) return null
  const shown = SessionState.describe(line, {
    now,
    titleOf: (provider) => providers?.find((each) => each.id === provider)?.title ?? provider,
  })
  return (
    <Alert
      role={shown.tone === "error" ? "alert" : "status"}
      aria-live={line.state === "reconnecting" ? "off" : undefined}
      className={cn("items-center py-2.5", colors[shown.tone])}
    >
      {icons[shown.tone]}
      <div className="col-start-2 flex flex-wrap items-center gap-x-3 gap-y-2">
        <div className="flex min-w-0 flex-1 basis-56 flex-col">
          <AlertTitle className="font-normal">{shown.text}</AlertTitle>
          {shown.detail ? <AlertDescription className="text-xs">{shown.detail}</AlertDescription> : null}
        </div>
        <div className="flex flex-wrap items-center gap-2 empty:hidden">
          <LineActions
            line={line}
            root={props.root}
            onNew={props.onNew}
            onRetry={props.onRetry}
            onRetryNow={props.onRetryNow}
            models={props.models}
          />
          {props.hand?.move?.canCancel ? <CancelMove root={props.root} moveId={props.hand.move.id} /> : null}
        </div>
      </div>
    </Alert>
  )
}

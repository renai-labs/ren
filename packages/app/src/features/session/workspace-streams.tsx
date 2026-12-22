import { ActionButton, ActionForm, textInput } from "../../components/action-form.js"
import { useState, type ReactNode } from "react"
import { ChatReact } from "@ren/chat/react"
import type { Session } from "@ren/schema/session"
import { IconArrowLeft, IconArrowRight, IconHandFinger, IconRefresh, IconWorld } from "@tabler/icons-react"
import { Workspace, WorkspaceEmpty } from "../../components/workspace-pending.js"
import { InputGroup, InputGroupAddon, InputGroupInput } from "@ren/ui/input-group"
import { Spinner } from "@ren/ui/spinner"
import { Browser } from "../../lib/browser.js"
import { reportFailure } from "../../lib/errors.js"
import { useLiveView } from "../../lib/use-live-view.js"

function LiveView(props: { info: Browser.Info; root: Session.ID; running: boolean; failure: ReactNode }) {
  const stop = ChatReact.useAction(props.root, (opened) => opened.stop(props.root))
  const { frame, src, status, pending, controlled, toggle } = useLiveView(props.info.liveView, {
    running: props.running,
    stop,
  })
  if (status === "failed") return props.failure
  return (
    <div className="relative size-full">
      <iframe
        ref={frame}
        src={src}
        title={props.info.title || "Browser"}
        // oxlint-disable-next-line react/iframe-missing-sandbox -- The ren-browser live view is on another origin, so it cannot reach this page; its client needs its own storage.
        sandbox="allow-scripts allow-same-origin"
        referrerPolicy="origin"
        allow="autoplay; clipboard-read; clipboard-write"
        className="size-full border-0 bg-muted"
      />
      {status === "playing" ? (
        <div className="pointer-events-none absolute inset-x-0 bottom-4 flex justify-center">
          <ActionButton
            variant="outline"
            pending={pending}
            aria-pressed={controlled}
            className="pointer-events-auto rounded-full bg-background shadow-md"
            onClick={toggle}
          >
            {pending ? null : <IconHandFinger data-icon="inline-start" />}
            {controlled ? "Give control back" : "Take control"}
          </ActionButton>
        </div>
      ) : (
        <div className="absolute inset-0 flex items-center justify-center bg-background">
          <Spinner className="text-muted-foreground" />
        </div>
      )}
    </div>
  )
}

const addressOf = (typed: string) =>
  /^[a-z][a-z\d+.-]*:\/\//i.test(typed) || typed.startsWith("about:") ? typed : `https://${typed}`

export function BrowserTab(props: { root: Session.ID; ids: ReadonlyArray<string>; running: boolean }) {
  const browser = Browser.useWatch(props.root, props.ids)
  const info = browser.info
  const connected = info && !info.closed
  const live = connected && !browser.failed
  const [typed, setTyped] = useState<string>()
  const go = (to: Browser.Navigate) => void browser.navigate(to).catch(reportFailure("Couldn’t open the page"))
  const enabled = { back: info?.canGoBack, forward: info?.canGoForward, reload: true }
  const navigation = (history: keyof typeof enabled, label: string, children: ReactNode) =>
    Workspace.action(label, {
      children,
      type: "button",
      size: "icon",
      disabled: !live || !enabled[history],
      onClick: () => go({ history }),
    })
  const empty = info
    ? { title: "Browser closed", children: "Ren closed the browser, or it timed out." }
    : { title: "Browser", children: "The pages Ren opens in ren-browser stream here." }
  const failure = {
    title: "Ren couldn’t show the browser",
    children: "The connection to the browser stopped.",
    onRetry: browser.retry,
  }
  const fallback = (
    <WorkspaceEmpty className="h-full border-0" icon={<IconWorld />} {...(connected ? failure : empty)} />
  )
  return (
    <div className={Workspace.pane}>
      <ActionForm
        className="flex shrink-0 items-center gap-1 px-3 pb-2"
        onSubmit={() => {
          const url = typed?.trim()
          if (!url) return
          setTyped(undefined)
          go({ url: addressOf(url) })
        }}
      >
        {navigation("back", "Back", <IconArrowLeft />)}
        {navigation("forward", "Forward", <IconArrowRight />)}
        {navigation("reload", "Reload", <IconRefresh />)}
        <InputGroup className="flex-1 border-transparent bg-muted/60 shadow-none dark:bg-muted/60">
          <InputGroupAddon>
            <IconWorld />
          </InputGroupAddon>
          <InputGroupInput
            {...textInput("Address", typed ?? info?.url ?? "", setTyped)}
            placeholder="about:blank"
            disabled={!live}
            onBlur={() => setTyped(undefined)}
            onKeyDown={(event) => {
              if (event.key === "Escape") setTyped(undefined)
            }}
          />
        </InputGroup>
      </ActionForm>
      <div className="min-h-0 flex-1">
        {live ? (
          <LiveView key={`${info.id}:${info.liveView}:${browser.attempt}`} {...props} info={info} failure={fallback} />
        ) : (
          fallback
        )}
      </div>
    </div>
  )
}

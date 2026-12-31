import type { ReactNode } from "react"
import type { Preview } from "@ren/schema/preview"
import type { Session } from "@ren/schema/session"
import { IconAlertCircle, IconBan, IconPlayerPause, IconPlayerStopFilled } from "@tabler/icons-react"
import { Button } from "@ren/ui/button"
import { Spinner } from "@ren/ui/spinner"
import { PreviewDisplay } from "./preview-display.js"
import { PreviewLive } from "./preview-live.js"
import { PreviewNotice } from "./preview-notice.js"
import { PreviewState } from "./preview-state.js"
import { usePreviewActions, usePreviews } from "./use-previews.js"

type Quiet = Exclude<Preview.State, "live">

const notices: Readonly<
  Record<Quiet, { readonly icon: ReactNode; readonly title: (name: string) => string; readonly detail: string }>
> = {
  starting: {
    icon: <Spinner />,
    title: (name) => `Starting ${name}`,
    detail: "It opens here as soon as the app answers.",
  },
  reconnecting: {
    icon: <Spinner />,
    title: (name) => `Reconnecting to ${name}…`,
    detail: "Ren is checking the connection, then the device, then the app.",
  },
  sleeping: {
    icon: <IconPlayerPause />,
    title: (name) => `${name} is sleeping`,
    detail: "Its device paused because nobody was using it.",
  },
  offline: {
    icon: <IconBan />,
    title: (name) => `${name} is offline`,
    detail: "Wake its device or reconnect it to the internet. Ren reconnects on its own.",
  },
  failed: {
    icon: <IconAlertCircle className="text-destructive" />,
    title: (name) => `${name} isn’t running`,
    detail: "Ren couldn’t reach the app. Ask Ren to find out why.",
  },
  stopped: {
    icon: <IconPlayerStopFilled />,
    title: (name) => `${name} stopped`,
    detail: "Ren can start the app again.",
  },
}

function NoticeActions(props: { root: Session.ID; preview: Preview.Info }) {
  const preview = props.preview
  const actions = usePreviewActions(props.root)
  const busy = actions.isBusy ? <Spinner data-icon="inline-start" /> : null
  const check = () => actions.checkAgain(preview)
  if (preview.state === "sleeping")
    return (
      <Button size="sm" disabled={actions.isBusy} onClick={check}>
        {busy}
        Resume
      </Button>
    )
  if (preview.state === "offline")
    return (
      <>
        <Button size="sm" disabled={actions.isBusy} onClick={check}>
          {busy}
          Try now
        </Button>
        <Button size="sm" variant="secondary" disabled={actions.isBusy} onClick={() => actions.moveAway(preview)}>
          Use another device
        </Button>
      </>
    )
  if (preview.state === "failed")
    return (
      <>
        <Button size="sm" disabled={actions.isBusy} onClick={() => actions.recover(preview)}>
          {busy}
          Ask Ren to recover
        </Button>
        <Button size="sm" variant="secondary" disabled={actions.isBusy} onClick={check}>
          Try again
        </Button>
      </>
    )
  if (preview.state === "stopped")
    return (
      <Button size="sm" disabled={actions.isBusy} onClick={() => actions.restart(preview)}>
        {busy}
        Restart
      </Button>
    )
  return null
}

export interface PreviewTabProps {
  readonly root: Session.ID
  readonly preview: Preview.Info | undefined
  readonly isActive: boolean
  readonly panelOpen: boolean
  readonly onClose: () => void
}

export function PreviewTab(props: PreviewTabProps) {
  const isLoaded = usePreviews(props.root).isLoaded
  const preview = props.preview
  if (!preview && !isLoaded)
    return (
      <PreviewNotice
        icon={<Spinner />}
        title="Checking the preview"
        detail="Ren is asking whether the app still runs."
      />
    )
  if (!preview)
    return (
      <PreviewNotice
        icon={<IconPlayerStopFilled />}
        title="This preview has ended"
        detail="Ask Ren in the chat to run the app again."
      >
        <Button size="sm" variant="secondary" onClick={props.onClose}>
          Close tab
        </Button>
      </PreviewNotice>
    )
  if (preview.state === "live")
    return <PreviewLive root={props.root} preview={preview} visible={props.isActive && props.panelOpen} />
  const notice = notices[preview.state]
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <output className="flex h-10 shrink-0 items-center gap-2 px-3 text-xs text-muted-foreground">
        <PreviewState state={preview.state} />
        <span className="truncate">{PreviewDisplay.place(preview)}</span>
      </output>
      <div className="min-h-0 flex-1">
        <PreviewNotice icon={notice.icon} title={notice.title(preview.name)} detail={preview.detail ?? notice.detail}>
          <NoticeActions root={props.root} preview={preview} />
        </PreviewNotice>
      </div>
    </div>
  )
}

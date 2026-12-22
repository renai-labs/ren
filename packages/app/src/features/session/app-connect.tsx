import { useState, type ComponentProps } from "react"
import { Apps } from "@ren/client"
import { IconRosetteDiscountCheckFilled } from "@tabler/icons-react"
import { Button } from "@ren/ui/button"
import { Loading } from "@ren/ui/loading"
import { AppIcon } from "../../components/app-icon.js"
import { StatusLine } from "../../components/status-dot.js"
import { ProfileDialog, type ProfileTarget } from "../../components/profile-dialog.js"
import { useSpaceApps } from "./use-space-apps.js"

type Action = ComponentProps<typeof Button> & { status: Apps.Status }

export function ConnectAction({ status, children, ...button }: Action) {
  const action = Apps.statusAction[status]
  if (!action) return children
  return (
    <Button size="sm" {...button}>
      {action}
    </Button>
  )
}

export function AppConnectCard(props: {
  appId: string
  spaceId: string
  onConnected?: ((app: string) => void) | undefined
}) {
  const space = useSpaceApps(props.spaceId, [props.appId])
  const [target, setTarget] = useState<ProfileTarget & { before: Apps.Status }>()
  const from = space.from
  const app = space.pending ? { id: props.appId, name: "App", icon: null, source: "custom" } : space.app(props.appId)
  if (!app || (!space.pending && !from)) return null
  const status = space.pending ? "missing" : space.status(app.id)
  const connect = () => {
    if (from && !space.pending) setTarget({ ...space.target(app.id, from), before: status })
  }
  const card = (
    <div data-chat-part="app-connect" className="flex w-full max-w-lg items-center gap-3 rounded-xl border bg-card p-3">
      <AppIcon name={app.name} icon={app.icon} size="lg" />
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="flex items-center gap-1 ui-text-small ui-leading-tight font-medium">
          <span className="truncate">{app.name}</span>
          {app.source === "registry" ? (
            <IconRosetteDiscountCheckFilled aria-label="Verified" className="size-4 shrink-0 text-link" />
          ) : null}
        </span>
        <StatusLine
          status={status}
          className="flex items-center gap-2 truncate ui-text-mini ui-leading-compact text-muted-foreground"
        />
      </div>
      <ConnectAction status={status} onClick={connect} />
    </div>
  )
  if (space.pending) return <Loading label="Loading app">{card}</Loading>
  if (!target) return card
  const close = () => {
    setTarget(undefined)
    void space.refresh(app.id).then((after) => {
      if (Apps.improved(target.before, after)) props.onConnected?.(app.name)
    })
  }
  return (
    <>
      {card}
      <ProfileDialog {...target} onClose={close} />
    </>
  )
}

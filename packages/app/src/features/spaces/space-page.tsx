import { Suspense } from "react"
import { Breadcrumb } from "../../components/breadcrumb.js"
import { SpaceSectionSkeleton } from "../../components/route-skeleton.js"
import { spacePage } from "../../lib/page-layout.js"
import { Outlet } from "@tanstack/react-router"
import { DriveViews } from "../../components/file-table.js"
import type { SpaceInfo } from "@ren/client"
import { EmptyState } from "../../components/empty-state.js"
import { Page } from "../../components/page.js"
import { JoinSpace } from "./spaces-page.js"
import { isJoined } from "../../lib/use-spaces.js"
import { useSpace } from "./use-space.js"
import { Routing } from "../../lib/routing.js"
import { SpaceFrame } from "./space-frame.js"

const reason = (space: SpaceInfo) => {
  if (space.kind === "private") return "Only its owner can open it."
  if (space.canJoin) return "Join to see its chats, tasks, files and apps."
  if (space.joinRequestId) return "Your request is waiting for a member of this space to answer."
  if (space.canRequestJoin) return "Ask to join to see its chats, tasks, files and apps."
  return "Its chats, tasks, files and apps are visible to its members."
}

function NotJoined({ space }: { space: SpaceInfo }) {
  return (
    <Page title={space.name} description={space.description ?? undefined}>
      <EmptyState
        title={space.kind === "private" ? "This is a private space" : "You’re not in this space"}
        action={<JoinSpace space={space} />}
      >
        {reason(space)}
      </EmptyState>
    </Page>
  )
}

export function SpaceLayout() {
  const space = useSpace()
  const path = Routing.useRenderedPath().split("/")
  if (!isJoined(space)) return <NotJoined space={space} />
  const tab = path.at(3) ?? "inbox"
  const view = path.at(4)
  const outlet = (
    <Suspense fallback={<SpaceSectionSkeleton />}>
      <Outlet />
    </Suspense>
  )
  const detail = ["automations", "agents"].includes(tab) && view !== undefined
  const screen = `space-${tab}${detail ? "-detail" : ""}`
  const crumb = <SpaceFrame.Crumb space={space} />
  if (tab === "tasks" || detail)
    return (
      <SpaceFrame name={screen}>
        <Breadcrumb.Prefix value={crumb}>{outlet}</Breadcrumb.Prefix>
      </SpaceFrame>
    )
  const { bar, page } = spacePage(tab, space.name)
  const drive =
    tab === "drive" ? (
      <DriveViews home={{ kind: "space", spaceId: space.id }} page={view === "artifacts" ? "artifacts" : "files"} />
    ) : undefined
  return (
    <SpaceFrame name={screen} view={view}>
      <Page {...page} back={bar ? crumb : undefined} tabs={drive ?? (bar ? null : undefined)}>
        {outlet}
      </Page>
    </SpaceFrame>
  )
}

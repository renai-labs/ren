import type { SpaceInfo } from "@ren/client"
import { IconArchive, IconPencil, IconPin, IconPinnedOff, IconSettings } from "@tabler/icons-react"
import { isPersonal } from "../lib/use-pinned-spaces.js"
import { RouterContext } from "../lib/router-context.js"
import { feedback } from "../lib/errors.js"
import { RowMenu, type RowMenuItem } from "./row-menu.js"

export type SpaceActions = {
  space: SpaceInfo
  pinned: boolean
  onPin: (pinned: boolean) => void
}

type SidebarActions = { className: string; rename: () => void; settings: () => void }

export function SpaceMenu(props: SpaceActions & { sidebar?: SidebarActions }) {
  const space = props.space
  const sidebar = props.sidebar
  const archive = RouterContext.useAction((api) => api.space.archive)
  const items: RowMenuItem[] = []
  if (!isPersonal(space))
    items.push({
      label: props.pinned ? "Unpin" : "Pin",
      icon: props.pinned ? IconPinnedOff : IconPin,
      onSelect: () => props.onPin(!props.pinned),
    })
  if (sidebar) {
    if (space.canUpdate) items.push({ label: "Rename", icon: IconPencil, onSelect: sidebar.rename })
    items.push({ label: "Settings", icon: IconSettings, onSelect: sidebar.settings })
  }
  if (space.canArchive)
    items.push({
      label: "Archive space",
      icon: IconArchive,
      onSelect: () =>
        archive.mutateAsync({ id: space.id }, feedback(`${space.name} archived`, "Could not archive the space")),
      confirm: {
        title: `Archive “${space.name}”?`,
        description: "Its members lose access. Only the API can bring it back.",
        action: "Archive",
      },
    })
  const placement = sidebar && { side: "right" as const, className: sidebar.className }
  return <RowMenu {...placement} label={`${space.name} actions`} items={items} />
}

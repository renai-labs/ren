import type { SpaceInfo } from "@ren/client"
import { toast } from "@ren/ui/sonner"
import { Preference } from "./preference.js"
import { SidebarPreferences } from "./sidebar-preferences.js"
import { isJoined, useSpaces } from "./use-spaces.js"

const maxPinned = 3

export const isPersonal = (space: SpaceInfo) => space.kind === "private" && isJoined(space)

export function usePinnedSpaces() {
  const { joined, space } = useSpaces()
  const [stored, setPinned] = Preference.useSetting(SidebarPreferences.pinned)
  const available = (id: string) => {
    const item = space(id)
    return item && isJoined(item) && item.kind === "shared"
  }
  const pinned = stored.filter(available).slice(0, maxPinned)
  const top = [...joined.filter(isPersonal).map((space) => space.id), ...pinned]
  const isPinned = (spaceId: string) => top.includes(spaceId)
  const order = <A extends { readonly id: string }>(list: ReadonlyArray<A>) => [
    ...top.flatMap((id) => list.filter((space) => space.id === id)),
    ...list.filter((space) => !isPinned(space.id)),
  ]
  return {
    isPinned,
    order,
    visible: () => order(joined).slice(0, Math.max(maxPinned, top.length)),
    pin: (spaces: readonly SpaceInfo[], options: { on: boolean }) => {
      const ids = new Set(spaces.map((space) => space.id))
      const next = options.on ? [...new Set([...pinned, ...ids])] : pinned.filter((id) => !ids.has(id))
      if (next.length > maxPinned)
        return void toast.error(`You can pin up to ${maxPinned} spaces`, { description: "Unpin one to pin another." })
      setPinned(next)
    },
  }
}

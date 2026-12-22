import { SpaceApps } from "@ren/client/react"
import type { ProfileTarget } from "../../components/profile-dialog.js"
import { useSpaces } from "../../lib/use-spaces.js"
import { RouterContext } from "../../lib/router-context.js"

export function useSpaceApps(spaceId: string | undefined, appIds: ReadonlyArray<string> = []) {
  const { api } = RouterContext.useRouterContext()
  const apps = SpaceApps.useSpace(api, { spaceId, space: useSpaces().space(spaceId), appIds })
  const target = (appId: string, from: NonNullable<ProfileTarget["from"]>): ProfileTarget => {
    const expired = apps.here(appId).find((profile) => profile.items.some((item) => item.status === "reconnect"))
    return { appId, from, profileId: expired?.id }
  }
  return { ...apps, target }
}

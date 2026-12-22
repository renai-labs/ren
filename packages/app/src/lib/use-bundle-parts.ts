import { Apps } from "@ren/client"
import { useApps } from "./use-app.js"
import { useAppProfiles } from "./use-app-profiles.js"
import { useMe } from "./use-me.js"

export function useBundleParts(bundle: Pick<Apps.CatalogApp, "dependsOn">, place: Apps.Target) {
  const me = useMe().user.id
  const apps = useApps(bundle.dependsOn)
  const found = bundle.dependsOn.map(apps.of).filter((app) => app !== undefined)
  const profiles = useAppProfiles(found.map((app) => app.id))
  const parts = found.map((app) => {
    const here = profiles.of(app.id).filter((profile) => Apps.reaches(profile, place, me))
    return { app, here, status: here.length === 0 ? "absent" : Apps.statusOf(app, here) } as const
  })
  return { pending: apps.pending || profiles.pending, parts }
}

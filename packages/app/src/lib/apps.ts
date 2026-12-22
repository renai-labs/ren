import { Apps } from "@ren/client"
import type { AppProfileInfo as AppProfile, CredentialInfo as Credential } from "@ren/client"
import { Slug } from "@ren/util/slug"

export type CatalogApp = Apps.CatalogApp

export const needsAttention = (profiles: ReadonlyArray<AppProfile>) =>
  profiles.some((profile) => Apps.gaps(profile).length > 0)

const spaceNames = (profile: AppProfile, options?: { hidden: boolean }) => {
  if (profile.kind === "private") return ["Personal"]
  if (profile.allSpaces) return ["Every space"]
  const names = profile.spaces.map((space) => space.name)
  if (options?.hidden && profile.hiddenSpaces) names.push(`${profile.hiddenSpaces} more`)
  return names
}

export const reachedSpaces = (profile: AppProfile) => spaceNames(profile, { hidden: true })

export const source = (profile: AppProfile, spaceId: string) => {
  if (profile.kind === "private") return "Personal"
  if (profile.allSpaces) return "Inherited from org"
  if (profile.spaces.some((space) => space.id === spaceId)) return "In this space"
  const from = profile.spaces.at(0)?.name
  if (from) return `From ${from}`
  return profile.hiddenSpaces ? "From another space" : "Not in any space"
}

// oxlint-disable-next-line ren/no-comments -- Managed by Ren is off where a connected own account signs in to the MCP it replaces; a managed MCP that replaces none stays on beside it.
export const replacesManaged = (app: Pick<CatalogApp, "mcps">, profiles: ReadonlyArray<AppProfile>) => {
  const signedIn = new Set(
    profiles.flatMap((profile) =>
      profile.items.flatMap((item) => ("mcp" in item.item && item.status === "ok" ? [item.item.mcp] : [])),
    ),
  )
  const managed = Object.values(app.mcps ?? {}).flatMap((mcp) =>
    mcp.transport.type === "managed" ? [mcp.transport] : [],
  )
  return managed.length > 0 && managed.every((transport) => transport.replaces && signedIn.has(transport.replaces))
}

export const categoryLabel = (slug: string) => slug.charAt(0).toUpperCase() + slug.slice(1).replaceAll("-", " ")

export const canRemoveFromSpace = (profile: AppProfile, spaceId: string) =>
  profile.kind === "shared" &&
  !profile.allSpaces &&
  Apps.listsSpace(profile, spaceId) &&
  profile.canRemove.some((shape) => shape === "joined" || shape === "shared")

export const lastSpaceWarning = (profile: AppProfile) =>
  `No other space uses “${profile.name}”. Ren keeps it in Settings while it has a sign-in, and deletes it if it has none.`

export const slugOf = (name: string) => Slug.of(name, 32)

export const ownerLabel = (
  owner: Credential["owner"],
  spaces: ReadonlyArray<{ id: string; name: string }>,
  userId: string,
) => {
  if (owner.kind === "org") return "Organization"
  if (owner.kind === "space") return spaces.find((space) => space.id === owner.spaceId)?.name ?? "A space"
  if (owner.kind === "profile") return "App profile"
  return owner.userId === userId ? "You" : "Personal"
}

export const canRotate = (credential: Credential) => credential.type === "key" && !credential.account

export const canCopy = (credential: Credential) =>
  (credential.type === "key" || credential.type === "basic" || credential.type === "fields") && !credential.account

const anyHost = "*"

export const hostsLabel = (hosts: ReadonlyArray<string>) => (hosts.includes(anyHost) ? "Any website" : hosts.join(", "))

export const usedIn = (profiles: ReadonlyArray<AppProfile>) => {
  if (profiles.some((profile) => profile.allSpaces)) return "Every space"
  const names = new Set(profiles.flatMap((profile) => spaceNames(profile)))
  return names.size ? [...names].join(", ") : "Not in any space"
}

export const mentionColor = "var(--link)"

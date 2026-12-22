import type { AppProfileAccessInput, AppProfileInfo } from "@ren/client"
import { toast } from "@ren/ui/sonner"
import { reportFailure } from "../lib/errors.js"
import { reachedSpaces } from "../lib/apps.js"
import { RouterContext } from "../lib/router-context.js"

export function useAccountAccess(id: string, failure?: string) {
  const write = RouterContext.useWrite()
  const access = RouterContext.useRouterContext().api["app-profile"].access
  const change = (input: Omit<AppProfileAccessInput, "id">) => {
    const result = write(access, { id, ...input })
    if (failure) void result.catch(reportFailure(failure))
    return result
  }
  const save = async (input: Omit<AppProfileAccessInput, "id">, names: readonly string[]) => {
    const info = await change(input)
    const every = input.allSpaces === false
    if (!names.length && !every) return
    const restore = { ...(input.remove && { add: input.remove }), ...(every && { allSpaces: true }) }
    toastRemoved(info, (every ? ["every space", ...names] : names).join(", "), () => write(access, { id, ...restore }))
  }
  return { save, change, remove: (spaceId: string, name: string) => save({ remove: [spaceId] }, [name]) }
}

export const afterRemoval = (profile: AppProfileInfo) => {
  if (profile.kind === "private" || profile.allSpaces || profile.spaces.length > 0 || profile.hiddenSpaces > 0)
    return "elsewhere"
  return profile.items.some((item) => item.credentialId !== null) || profile.unused.length > 0 ? "kept" : "deleted"
}

function toastRemoved(profile: AppProfileInfo, space: string, onUndo: () => Promise<unknown>) {
  const outcome = afterRemoval(profile)
  const title = `${profile.name} removed from ${space}`
  if (outcome === "deleted") return toast.success(title)
  if (outcome === "kept") return toast.success(title, { description: "Find it in Settings → Credentials." })
  const onClick = () => void onUndo().catch(reportFailure(`Couldn’t add ${profile.name} back to ${space}`))
  return toast.success(title, {
    description: `Still in ${reachedSpaces(profile).join(", ")}.`,
    duration: Infinity,
    action: { label: "Undo", onClick },
  })
}

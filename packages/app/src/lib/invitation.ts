import type { SpaceInviteLinkJoined } from "@ren/client"
import { toast } from "@ren/ui/sonner"
import { resetSession } from "./chat.js"
import type { Runtime } from "./runtime.js"

export interface InvitationFailure {
  readonly kind: "mismatch" | "error" | "workspace-error"
  readonly id: string
  readonly message: string
}

type Workspace = { organizationId: string; redirect: string | undefined }
export type JoinedSpace = Pick<SpaceInviteLinkJoined, "organizationId" | "spaceId">

const failure = (kind: InvitationFailure["kind"], message: string): InvitationFailure => ({
  kind,
  id: crypto.randomUUID(),
  message,
})

export async function openWorkspace(context: Runtime.Context, input: Workspace | JoinedSpace) {
  const switched = await context.auth.organization.setActive({ organizationId: input.organizationId })
  if (switched.error) {
    const message = switched.error.message ?? "Your invitation was accepted, but the workspace could not open."
    toast.error("Couldn’t open workspace", { description: message })
    return failure("workspace-error", message)
  }
  resetSession(context.queryClient)
  const href = "spaceId" in input ? `/spaces/${input.spaceId}` : (input.redirect ?? "/")
  return { kind: "opened" as const, href }
}

export async function joinInvitation(context: Runtime.Context, input: Workspace & { invitationId: string }) {
  const { error } = await context.auth.organization.acceptInvitation({ invitationId: input.invitationId })
  if (!error) {
    toast.success("Joined organization")
    return openWorkspace(context, input)
  }
  if (
    error.code === "YOU_ARE_NOT_THE_RECIPIENT_OF_THE_INVITATION" ||
    error.message === "You are not the recipient of the invitation"
  )
    return failure("mismatch", "")
  // ast-grep-ignore: no-manual-invalidation -- accepting an invitation goes through Better Auth
  await context.queryClient.invalidateQueries({ queryKey: context.api.invitation.preview.queryKey() })
  return failure("error", error.message ?? "The invitation could not be accepted.")
}

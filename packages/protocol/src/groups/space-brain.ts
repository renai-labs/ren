import { Space } from "@ren/schema/space"
import { SpaceChanges } from "@ren/schema/space-changes"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"
import { ConflictError, ForbiddenError, InvalidRequestError, NotFoundError } from "../errors.js"
import { Exposure } from "../exposure.js"
import { Mcp } from "../mcp.js"
import { ActiveOrganization } from "../middleware/active-organization.js"
import { Authentication } from "../middleware/authentication.js"

export const SpaceBrainGroup = HttpApiGroup.make("space-brain")
  .add(
    HttpApiEndpoint.get("space-brain.preview", "/spaces/:id/brain/preview", {
      params: { id: Space.ID },
      success: SpaceChanges.BrainChangePreview,
      error: [NotFoundError, ForbiddenError],
    })
      .annotateMerge(
        OpenApi.annotations({
          identifier: "space-brain.preview",
          summary: "Preview a change of a space’s brain",
          description: "Count the chats of the space by what a change of its brain does to them.",
        }),
      )
      .annotate(Mcp.Hidden, "The app reads it for the dialog."),
  )
  .add(
    HttpApiEndpoint.post("space-brain.change", "/spaces/:id/brain", {
      params: { id: Space.ID },
      payload: SpaceChanges.ChangeBrainInput,
      success: Space.Info,
      error: [NotFoundError, ForbiddenError, ConflictError, InvalidRequestError],
    })
      .annotateMerge(
        OpenApi.annotations({
          identifier: "space-brain.change",
          summary: "Change where a space’s brain runs",
          description:
            "Start to move the space’s chats to a brain of another provider, and return at once. The old brains save their chats and stop, messages wait, and stopped turns continue. `compute.brainChange` tells the step, and `compute.lastBrainChange` the result. A request during a change replaces it.",
        }),
      )
      .annotate(Mcp.Hidden, "A change of the brain stops every chat of the space, so a person or `ren infra` does it."),
  )
  .middleware(ActiveOrganization)
  .middleware(Authentication)
  .annotate(Exposure, "sdk")
  .annotateMerge(OpenApi.annotations({ title: "space-brain" }))

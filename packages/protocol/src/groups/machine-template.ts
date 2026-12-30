import { MachineTemplate } from "@ren/schema/machine-template"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"
import { ForbiddenError, InvalidRequestError, NotFoundError } from "../errors.js"
import { Exposure } from "../exposure.js"
import { Mcp } from "../mcp.js"
import { ActiveOrganization } from "../middleware/active-organization.js"
import { Authentication } from "../middleware/authentication.js"
import { Primitive } from "../primitive.js"

export const MachineTemplateGroup = Primitive.group(MachineTemplate.definition, "sdk", [
  Primitive.list(MachineTemplate.definition),
  Primitive.get(MachineTemplate.definition),
  Primitive.create(MachineTemplate.definition),
  Primitive.update(MachineTemplate.definition),
  Primitive.archive(MachineTemplate.definition),
  Primitive.action(MachineTemplate.definition, "retryBuild"),
  Primitive.action(MachineTemplate.definition, "affectedSpaces"),
])

export const MachineTemplatePreviewGroup = HttpApiGroup.make("machineTemplatePreview")
  .add(
    HttpApiEndpoint.post("machineTemplatePreview.update", "/machine-templates/:id/preview-update", {
      params: { id: MachineTemplate.ID },
      payload: MachineTemplate.UpdateInput,
      success: MachineTemplate.UpdatePreview,
      error: [NotFoundError, ForbiddenError, InvalidRequestError],
    })
      .annotateMerge(
        OpenApi.annotations({
          identifier: "machineTemplatePreview.update",
          summary: "Preview a change of a machine",
          description:
            "Return how many running copies the change updates in place, and how many it replaces with the files on them. It changes nothing.",
        }),
      )
      .annotate(Mcp.Hidden, "The app and `ren infra plan` read it before they save a machine."),
  )
  .middleware(ActiveOrganization)
  .middleware(Authentication)
  .annotate(Exposure, "sdk")
  .annotateMerge(OpenApi.annotations({ title: "machineTemplatePreview" }))

import { MachineProvider } from "@ren/schema/machine-provider"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"
import { Exposure } from "../exposure.js"
import { ActiveOrganization } from "../middleware/active-organization.js"
import { Authentication } from "../middleware/authentication.js"

export const MachineProviderGroup = HttpApiGroup.make("machineProvider")
  .add(
    HttpApiEndpoint.get("machineProvider.list", "/machine-providers", {
      success: MachineProvider.Infos,
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "machineProvider.list",
        summary: "List machine providers",
        description:
          "Return the machine providers this deployment has, each with a JSON Schema of the config that a machine template of that provider takes.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("machineProvider.brains", "/brain-providers", {
      success: MachineProvider.Infos,
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "machineProvider.brains",
        summary: "List brain providers",
        description:
          "Return the providers this deployment runs brains on. A space picks one for its brains, and a template of it for their machine.",
      }),
    ),
  )
  .middleware(ActiveOrganization)
  .middleware(Authentication)
  .annotate(Exposure, "sdk")
  .annotateMerge(OpenApi.annotations({ title: "machineProvider" }))

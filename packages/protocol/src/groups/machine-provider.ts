import { MachineProvider } from "@ren/schema/machine-provider"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"
import { Exposure } from "../exposure.js"
import { ActiveOrganization } from "../middleware/active-organization.js"
import { Authentication } from "../middleware/authentication.js"
import { Primitive } from "../primitive.js"

export const MachineProviderGroup = HttpApiGroup.make("environmentProvider")
  .add(
    Primitive.described(
      HttpApiEndpoint.get("environmentProvider.list", "/environment-providers", {
        success: MachineProvider.Infos,
      }),
      "List environment providers",
      "Return the environment providers this deployment has, each with a JSON Schema of the config that an environment template of that provider takes.",
    ),
  )
  .add(
    Primitive.described(
      HttpApiEndpoint.get("environmentProvider.brains", "/brain-providers", {
        success: MachineProvider.Infos,
      }),
      "List brain providers",
      "Return the providers this deployment runs brains on. A space picks one for its brains, and a template of it for their machine.",
    ),
  )
  .middleware(ActiveOrganization)
  .middleware(Authentication)
  .annotate(Exposure, "sdk")
  .annotateMerge(OpenApi.annotations({ title: "environmentProvider" }))

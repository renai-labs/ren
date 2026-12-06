import { OpenApi } from "effect/http-api"
import { OrganizationSettings } from "@ren/schema/organization-settings"
import { Primitive } from "../primitive.js"

export const OrganizationSettingsGroup = Primitive.group(OrganizationSettings.definition, "sdk", [
  Primitive.get(OrganizationSettings.definition).annotateMerge(
    OpenApi.annotations({
      description:
        "Return the organization's settings: its instructions, model, default models, max steps, permission rules and references, which apply in every space.",
    }),
  ),
  Primitive.update(OrganizationSettings.definition).annotateMerge(
    OpenApi.annotations({
      description:
        "Change the organization's settings, which apply in every space. Only an admin can, and only on their clear ask. Read them first and change only what they asked.",
    }),
  ),
])

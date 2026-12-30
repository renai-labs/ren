import { MachineProvider } from "@ren/schema/machine-provider"
import { MachineTemplate } from "@ren/schema/machine-template"
import { HttpApi, HttpApiEndpoint, HttpApiGroup } from "effect/http-api"
import { ActiveOrganization } from "./middleware/active-organization.js"
import { Authentication } from "./middleware/authentication.js"
import { Primitive } from "./primitive.js"

const template = {
  ...MachineTemplate.definition,
  name: "environment-template",
  plural: "environment-templates",
} as const

// oxlint-disable-next-line ren/no-comments -- The routes that apps and CLIs from before the machine names call. New clients, the API document and the Ren MCP tools have only the new names.
export const OldApi = HttpApi.make("old")
  .add(
    Primitive.group(template, "internal", [
      Primitive.list(template),
      Primitive.get(template),
      Primitive.create(template),
      Primitive.update(template),
      Primitive.archive(template),
      Primitive.action(template, "retryBuild"),
      Primitive.action(template, "affectedSpaces"),
    ]),
  )
  .add(
    HttpApiGroup.make("environmentProvider")
      .add(
        HttpApiEndpoint.get("environmentProvider.list", "/environment-providers", { success: MachineProvider.Infos }),
      )
      .middleware(ActiveOrganization)
      .middleware(Authentication),
  )

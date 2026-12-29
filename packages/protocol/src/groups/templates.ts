import { Primitive } from "@ren/schema/primitive"
import { Template } from "@ren/schema/template"
import { TemplateInstall } from "@ren/schema/template-install"
import { Schema } from "effect"
import { HttpApi, HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"
import { ConflictError, ForbiddenError, InvalidRequestError, NotFoundError } from "../errors.js"
import { Exposure } from "../exposure.js"
import { ActiveOrganization } from "../middleware/active-organization.js"
import { Authentication } from "../middleware/authentication.js"

export const TemplateCatalogGroup = HttpApiGroup.make("template-catalog")
  .add(
    HttpApiEndpoint.get("template-catalog.list", "/template-catalog", {
      success: Schema.Array(Template.Summary),
      error: ConflictError,
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "template-catalog.list",
        summary: "List templates",
        description:
          "Return every template in the catalog, sorted by slug, without its fragment. A template link ends with the template’s slug: /templates/<slug>, on Ren’s site or in the repository that holds the templates.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("template-catalog.get", "/template-catalog/:slug", {
      params: { slug: Primitive.Slug },
      success: Template.Detail,
      error: [NotFoundError, ConflictError],
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "template-catalog.get",
        summary: "Get a template",
        description:
          "Return one template by slug: what it installs (fragment), its listing and its onboarding tasks. Take the slug from the end of a template link, /templates/<slug>.",
      }),
    ),
  )
  .annotate(Exposure, "sdk")
  .annotateMerge(OpenApi.annotations({ title: "template-catalog" }))

export const TemplateInstallGroup = HttpApiGroup.make("template-install")
  .add(
    HttpApiEndpoint.post("template-install.preview", "/template-install/preview", {
      payload: TemplateInstall.Input,
      success: TemplateInstall.Preview,
      error: [NotFoundError, ForbiddenError, ConflictError, InvalidRequestError],
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "template-install.preview",
        summary: "Preview a template install",
        description:
          "Return the changes that installing a template would make in its destination, the problems that stop it, and the digest that apply needs. The destination must be a space that the caller can write: the current chat’s space, another space, or a new one. Show the person every change and problem, and ask them to confirm before you call template-install.apply.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("template-install.apply", "/template-install/apply", {
      payload: TemplateInstall.Apply,
      success: TemplateInstall.Receipt,
      error: [NotFoundError, ForbiddenError, ConflictError, InvalidRequestError],
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "template-install.apply",
        summary: "Apply a template install",
        description:
          "Preview the install again and write its changes, when the digest matches. Call it only after the person confirms the preview. The receipt lists what Ren created. For each channel that the template declares and the install skipped, call channel_install_request_connect so the person can link it. Then ask the person to start the onboarding with the installed agent: in a new chat in that space, they choose that agent next to the model and send “Set me up”. That agent does the onboarding tasks and saves the answers in the space; do not do them in this chat.",
      }),
    ),
  )
  .middleware(ActiveOrganization)
  .middleware(Authentication)
  .annotate(HttpApi.PayloadParseOptions, { onExcessProperty: "error" })
  .annotate(Exposure, "sdk")
  .annotateMerge(OpenApi.annotations({ title: "template-install" }))
